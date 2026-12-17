import test from 'node:test';
import assert from 'node:assert/strict';
import { rosterCapFixture, type RosterCapFixture } from './fixtures/rosterCapTest';
import { buildSurvival, loadSurvival } from '@/services/week/survival';
import { loadLuck, NO_WINS_MESSAGE } from '@/lib/betting/luckData';
import { loadScheduleSwap, NO_SCHEDULE_MESSAGE } from '@/lib/betting/scheduleData';
import { renderSurvival, type SurvivalMatchup } from '../bot/src/matchupView';
import type { NflGamesResponse } from '@/app/api/betting/nfl-games/route';
import type { StarterInput } from '@/services/betting/liveOdds';
import { buildWeeklyOutlook } from '@/services/week/weeklyOutlook';
import { bestLineupsByRoster, buildMatchupMarkets } from '@/services/betting/matchupMarkets';

/**
 * The guillotine half of the roster-cap fixture: a league with no head-to-head opponent.
 *
 * Every view that needs an opponent has to say so instead of inventing one. /luck used to report
 * expected wins against zero actual wins (every roster "unlucky" by its whole expected total), and
 * /matchup said only "no head-to-head opponent". These pin the replacements: a clear refusal for
 * luck, and the distance to the chop for the matchup.
 *
 * Sleeper is stubbed with the fixture, so nothing here touches the network.
 */

const LEAGUE = '1433043624907522048';
const SEASON = '2026';

/** Serves the fixture at Sleeper's public URLs. Anything else is a 404, as Sleeper would answer. */
function serveFixture(fx: RosterCapFixture): () => void {
  const original = globalThis.fetch;
  const routes = new Map<string, unknown>([
    [`/league/${LEAGUE}`, fx.league],
    [`/league/${LEAGUE}/rosters`, fx.rosters],
    [`/league/${LEAGUE}/users`, fx.users],
    ['/state/nfl', (fx as unknown as { nflState: unknown }).nflState],
    [`/user/${fx.myUserId}/leagues/nfl/${SEASON}`, [fx.league]],
  ]);
  for (const [week, rows] of Object.entries(fx.matchups)) routes.set(`/league/${LEAGUE}/matchups/${week}`, rows);
  for (const [week, rows] of Object.entries(fx.projections)) routes.set(`/projections/nfl/regular/${SEASON}/${week}`, rows);
  for (const [week, rows] of Object.entries(fx.stats)) routes.set(`/stats/nfl/regular/${SEASON}/${week}`, rows);

  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    const path = url.pathname.replace(/^\/v1/, '');
    const body = routes.get(path);
    if (body === undefined) {
      return { ok: false, status: 404, json: async () => null } as unknown as Response;
    }
    return { ok: true, status: 200, json: async () => structuredClone(body) } as unknown as Response;
  }) as typeof globalThis.fetch;
  return () => { globalThis.fetch = original; };
}

/**
 * Every NFL team in one game that has not kicked off. Built from the fixture's own teams, so no
 * player can fall through to "unknown" and price as zero because a team code was missing.
 */
function allPreGames(fx: RosterCapFixture): NflGamesResponse {
  return gamesIn(fx, () => 'pre');
}

/** One game per team, each in the state `stateOf` picks, so a test can put half the league mid-game. */
function gamesIn(fx: RosterCapFixture, stateOf: (team: string, i: number) => 'pre' | 'in' | 'post'): NflGamesResponse {
  const teams = new Set<string>(['WSH', 'LV']);
  for (const row of Object.values(fx.players)) if (row.t) teams.add(row.t);
  const games = [...teams].sort().map((team, i) => {
    const state = stateOf(team, i);
    const remainingMinutes = state === 'pre' ? 60 : state === 'post' ? 0 : 25;
    return { id: `g-${team}`, name: team, state, detail: '', period: state === 'in' ? 3 : 0, clock: '10:00', remainingMinutes, teams: [team] };
  });
  return {
    ok: true,
    week: 15,
    games,
    teamToGame: Object.fromEntries(games.map(g => [g.name, g.id])),
    fetchedAt: new Date(0).toISOString(),
  };
}

const alive = (fx: RosterCapFixture, week: string) =>
  fx.matchups[week].filter(m => m.starters.some(p => p && p !== '0')).map(m => m.roster_id).sort();

test('/luck refuses a guillotine league instead of reporting luck against zero wins', async () => {
  const fx = rosterCapFixture();
  const restore = serveFixture(fx);
  try {
    const res = await loadLuck(LEAGUE);
    assert.equal(res.status, 422);
    assert.deepEqual(res.body, { ok: false, error: NO_WINS_MESSAGE });
  } finally {
    restore();
  }
});

test('/schedules says a guillotine has no schedule, rather than that no weeks are complete', async () => {
  const fx = rosterCapFixture();
  const restore = serveFixture(fx);
  try {
    const res = await loadScheduleSwap(LEAGUE);
    assert.equal(res.status, 422);
    assert.deepEqual(res.body, { ok: false, error: NO_SCHEDULE_MESSAGE });
  } finally {
    restore();
  }
});

test('/matchup in a guillotine week: the margin to the chop, for a live roster', async () => {
  const fx = rosterCapFixture();
  const restore = serveFixture(fx);
  try {
    const liveIds = alive(fx, '15');
    assert.equal(liveIds.length, 2, 'the fixture has two rosters alive in week 15');
    const mine = liveIds[0];

    const s = await loadSurvival(LEAGUE, 15, mine, allPreGames(fx));
    assert.ok(s, 'a guillotine week has a survival picture');
    assert.equal(s.alive, 2);
    assert.deepEqual(s.field.map(r => r.rosterId).sort(), liveIds, 'eliminated rosters are not in the field');
    assert.equal(s.me?.rosterId, mine);
    assert.equal(s.eliminatedWeek, null);
    assert.equal(s.final, false, 'nothing has kicked off');

    // The cut line is the other live roster, and the margin is the difference of projections.
    assert.ok(s.cutLine && s.cutLine.rosterId !== mine);
    assert.ok(s.safeMargin !== null);
    assert.ok(Math.abs(s.safeMargin - (s.me!.projected - s.cutLine.projected)) < 1e-9);

    // Somebody goes: the chances sum to one, and the field is ordered most-at-risk first.
    const total = s.field.reduce((sum, r) => sum + r.outProbability, 0);
    assert.ok(Math.abs(total - 1) < 1e-6, `out chances sum to ${total}`);
    for (let i = 1; i < s.field.length; i++) {
      assert.ok(s.field[i - 1].outProbability >= s.field[i].outProbability);
    }

    // A 280-starter best-ball lineup projects to a real total, not zero and not a blow-up.
    for (const r of s.field) {
      assert.ok(Number.isFinite(r.projected) && r.projected > 500, `roster ${r.rosterId} projects ${r.projected}`);
      assert.equal(r.banked, 0, 'no points before kickoff');
      assert.ok(r.playersRemaining >= 200, `roster ${r.rosterId} has ${r.playersRemaining} to play`);
    }

    // The trailing roster is the favourite to be chopped.
    const lower = s.field.reduce((lo, r) => (r.projected < lo.projected ? r : lo));
    assert.equal(s.field[0].rosterId, lower.rosterId);
  } finally {
    restore();
  }
});

test('/matchup in a guillotine week: an eliminated roster is told when, and still sees the field', async () => {
  const fx = rosterCapFixture();
  const restore = serveFixture(fx);
  try {
    const out = fx.rosters.find(r => r.settings.eliminated);
    assert.ok(out, 'the fixture has an eliminated roster');
    const s = await loadSurvival(LEAGUE, 15, out.roster_id, allPreGames(fx));
    assert.ok(s);
    assert.equal(s.me, null);
    assert.equal(s.eliminatedWeek, out.settings.eliminated);
    assert.equal(s.safeMargin, null);
    assert.equal(s.field.length, 2);
  } finally {
    restore();
  }
});

test('a head-to-head league has no survival picture, so /matchup prices it as a matchup', async () => {
  const fx = structuredClone(rosterCapFixture());
  // Pair the rosters up: the same league, played head to head.
  for (const rows of Object.values(fx.matchups)) for (const m of rows) m.matchup_id = Math.ceil(m.roster_id / 2);
  const restore = serveFixture(fx);
  try {
    assert.equal(await loadSurvival(LEAGUE, 15, 1, allPreGames(fx)), null);
  } finally {
    restore();
  }
});

/**
 * /matchup and the This Week page must give the same chop odds.
 *
 * They are two loaders over the same model (bestLineupsByRoster, sideDistribution,
 * eliminationProbabilities), so the numbers can only drift if one of them changes what it feeds in.
 * Before kickoff, mid-slate and with every game final, for a live seat.
 */
for (const [label, week, stateOf] of [
  ['before kickoff', 15, () => 'pre'],
  ['mid-slate', 15, (_: string, i: number) => (['pre', 'in', 'post'] as const)[i % 3]],
  ['every game final', 14, () => 'post'],
] as const) {
  test(`/matchup survival and This Week agree on the chop odds: ${label}`, async () => {
    const fx = rosterCapFixture();
    const restore = serveFixture(fx);
    try {
      const games = gamesIn(fx, stateOf as (t: string, i: number) => 'pre' | 'in' | 'post');
      const myRosterId = fx.rosters.find(r => r.owner_id === fx.myUserId)!.roster_id;
      const outlook = await buildWeeklyOutlook(fx.myUserId, SEASON, week, { games });
      const page = outlook.eliminations.find(e => e.leagueId === LEAGUE);
      const bot = await loadSurvival(LEAGUE, week, myRosterId, games);
      assert.ok(page && bot, 'both views price the league');
      assert.ok(bot.field.length >= 2);

      assert.equal(page.activeRosters, bot.alive);
      const pageById = new Map(page.field.map(r => [r.rosterId, r]));
      for (const r of bot.field) {
        const p = pageById.get(r.rosterId);
        assert.ok(p, `roster ${r.rosterId} is in both fields`);
        assert.ok(Math.abs(p.projected - r.projected) < 1e-6, `roster ${r.rosterId} projected ${p.projected} vs ${r.projected}`);
        assert.ok(Math.abs(p.banked - r.banked) < 1e-6);
        assert.ok(Math.abs(p.probability - r.outProbability) < 1e-9);
        assert.equal(p.playersRemaining, r.playersRemaining);
      }
      assert.ok(Math.abs(page.probability - (bot.me?.outProbability ?? 0)) < 1e-9);
    } finally {
      restore();
    }
  });
}

/**
 * This Week's chopped row in best ball lists the lineup the projection is for.
 *
 * Before kickoff Sleeper has filled only a handful of a best-ball lineup's slots, so the lineup as
 * set showed 4 starters beside a projection of the 271-player optimum.
 */
test('This Week, best ball: the listed lineup is the optimal lineup being projected', async () => {
  const fx = rosterCapFixture();
  const restore = serveFixture(fx);
  try {
    const games = allPreGames(fx);
    const myRosterId = fx.rosters.find(r => r.owner_id === fx.myUserId)!.roster_id;
    const asSet = fx.matchups['15'].find(m => m.roster_id === myRosterId)!.starters.filter(p => p !== '0');
    assert.ok(asSet.length < 10, 'the fixture is the pre-kickoff case: almost nothing is set yet');

    const outlook = await buildWeeklyOutlook(fx.myUserId, SEASON, 15, { games });
    const shown = outlook.lineupOnly.find(l => l.leagueId === LEAGUE);
    const best = (await bestLineupsByRoster(LEAGUE, 15, games))!.get(myRosterId)!;
    assert.ok(shown);
    assert.deepEqual(shown.starters.map(s => s.playerId), best.map(s => s.playerId));
    assert.ok(shown.starters.length > 250, `${shown.starters.length} starters listed`);
    // Defenders are listed under their fantasy position, as the slots name them.
    const positions = new Set(shown.starters.map(s => s.position));
    for (const p of ['DL', 'LB', 'DB']) assert.ok(positions.has(p), `${p} is listed`);
    for (const p of ['CB', 'DE', 'OLB', 'SS']) assert.ok(!positions.has(p), `${p} is not`);
  } finally {
    restore();
  }
});

test('This Week, best ball: an eliminated roster is still reported as eliminated', async () => {
  const fx = structuredClone(rosterCapFixture());
  // Seat me at a roster that was chopped: its lineup is emptied, but best ball must not refill it.
  const out = fx.rosters.find(r => r.settings.eliminated)!;
  for (const r of fx.rosters) if (r.owner_id === fx.myUserId) r.owner_id = null;
  out.owner_id = fx.myUserId;
  const restore = serveFixture(fx);
  try {
    const outlook = await buildWeeklyOutlook(fx.myUserId, SEASON, 15, { games: allPreGames(fx) });
    const risk = outlook.eliminations.find(e => e.leagueId === LEAGUE);
    assert.ok(risk);
    assert.equal(risk.eliminated, true);
    assert.equal(risk.probability, 0);
    assert.equal(outlook.lineupOnly.find(l => l.leagueId === LEAGUE), undefined, 'no lineup to list');
  } finally {
    restore();
  }
});

test('a guillotine with elimination turned off has no chop to survive', async () => {
  const fx = structuredClone(rosterCapFixture());
  fx.league.settings.disable_elimination = 1;
  const restore = serveFixture(fx);
  try {
    const myRosterId = fx.rosters.find(r => r.owner_id === fx.myUserId)!.roster_id;
    assert.equal(await loadSurvival(LEAGUE, 15, myRosterId, allPreGames(fx)), null);
    const outlook = await buildWeeklyOutlook(fx.myUserId, SEASON, 15, { games: allPreGames(fx) });
    assert.equal(outlook.eliminations.find(e => e.leagueId === LEAGUE), undefined, 'no chop odds on This Week either');
  } finally {
    restore();
  }
});

/**
 * Who is alive comes from `settings.eliminated`, not from whether a lineup is set. In best ball
 * Sleeper fills a lineup only as games finish, so a live roster can have every starter slot empty
 * before kickoff; reading that as "eliminated" dropped it from the field and the odds.
 */
test('best ball: a live roster with nothing set yet is still alive everywhere', async () => {
  const fx = structuredClone(rosterCapFixture());
  const myRosterId = fx.rosters.find(r => r.owner_id === fx.myUserId)!.roster_id;
  const mine = fx.matchups['15'].find(m => m.roster_id === myRosterId)!;
  mine.starters = mine.starters.map(() => '0');
  mine.starters_points = mine.starters_points.map(() => 0);
  const restore = serveFixture(fx);
  try {
    const games = allPreGames(fx);
    const s = await loadSurvival(LEAGUE, 15, myRosterId, games);
    assert.ok(s);
    assert.equal(s.alive, 2);
    assert.equal(s.me?.rosterId, myRosterId);
    assert.ok(s.me!.projected > 500);

    const best = await bestLineupsByRoster(LEAGUE, 15, games);
    assert.ok(best?.get(myRosterId)?.length, 'the empty lineup is still priced as the optimum');

    const outlook = await buildWeeklyOutlook(fx.myUserId, SEASON, 15, { games });
    const risk = outlook.eliminations.find(e => e.leagueId === LEAGUE);
    assert.ok(risk);
    assert.equal(risk.eliminated, false);
    assert.equal(risk.activeRosters, 2);
    assert.ok(outlook.lineupOnly.find(l => l.leagueId === LEAGUE)?.starters.length, 'the optimal lineup is listed');
  } finally {
    restore();
  }
});

test('a chopped roster stays out of the field even if its matchup row still lists starters', async () => {
  const fx = structuredClone(rosterCapFixture());
  const out = fx.rosters.find(r => (r.settings.eliminated ?? 0) > 0 && r.settings.eliminated < 15)!;
  const row = fx.matchups['15'].find(m => m.roster_id === out.roster_id)!;
  const someone = fx.matchups['15'].find(m => m.roster_id !== out.roster_id && m.players?.length)!.players![0];
  row.starters = [someone];
  row.starters_points = [0];
  const restore = serveFixture(fx);
  try {
    const s = await loadSurvival(LEAGUE, 15, out.roster_id, allPreGames(fx));
    assert.ok(s);
    assert.equal(s.alive, 2);
    assert.ok(!s.field.some(r => r.rosterId === out.roster_id));
    assert.equal(s.eliminatedWeek, out.settings.eliminated);
    assert.ok(!(await bestLineupsByRoster(LEAGUE, 15, allPreGames(fx)))!.has(out.roster_id));
  } finally {
    restore();
  }
});

test('head-to-head best ball: the slot comparison is the lineup being priced, with no bench advice', async () => {
  const fx = structuredClone(rosterCapFixture());
  // The same league played head to head: rosters 1 and 2 paired.
  for (const rows of Object.values(fx.matchups)) for (const m of rows) m.matchup_id = Math.ceil(m.roster_id / 2);
  const restore = serveFixture(fx);
  try {
    const games = allPreGames(fx);
    const result = await buildMatchupMarkets(LEAGUE, 15, games);
    const market = result?.markets.find(mk => mk.a.rosterId === 1 || mk.b.rosterId === 1);
    assert.ok(market, 'rosters 1 and 2 are priced as a matchup');
    for (const side of [market.a, market.b]) {
      const seated = side.lineup.filter(l => l.playerId);
      assert.equal(seated.length, side.starters.length, 'every priced starter is shown in a slot');
      assert.deepEqual(new Set(seated.map(l => l.playerId)), new Set(side.starters.map(s => s.playerId)));
      assert.equal(side.lineup.length, fx.league.roster_positions.filter(p => p !== 'BN' && p !== 'IR' && p !== 'TAXI').length);
      assert.equal(side.bench, undefined, 'nobody chooses who starts, so there is no bench to suggest from');
      assert.deepEqual(side.assumedPromotions, []);
      assert.deepEqual(side.assumedStreams, []);
    }
  } finally {
    restore();
  }
});

/** A starter with a known distribution: a projection still to play, or points already in. */
const starter = (projected: number, actual = 0, gameState: 'pre' | 'post' = 'pre'): StarterInput => ({
  playerId: `p${projected}-${actual}`,
  position: 'WR',
  projectedPoints: projected,
  actualPoints: actual,
  gameState,
  remainingMinutes: gameState === 'pre' ? 60 : 0,
});

test('buildSurvival: behind the cut line reads as a negative margin and the higher risk', () => {
  const s = buildSurvival({
    myRosterId: 1,
    rosters: [
      { rosterId: 1, name: 'Me', starters: [starter(80), starter(10)] },
      { rosterId: 2, name: 'Other', starters: [starter(100), starter(20)] },
      { rosterId: 3, name: 'Third', starters: [starter(150)] },
    ],
  });
  assert.equal(s.cutLine?.rosterId, 2, 'the cut line is the lowest of the OTHER rosters');
  assert.ok(s.safeMargin !== null && s.safeMargin < 0);
  assert.equal(s.field[0].rosterId, 1, 'I am the most likely to go');
  assert.ok(s.me!.outProbability > 0.5);
});

test('buildSurvival: once every game is final it is decided on banked points', () => {
  const s = buildSurvival({
    myRosterId: 2,
    rosters: [
      { rosterId: 1, name: 'Low', starters: [starter(0, 90, 'post')] },
      { rosterId: 2, name: 'Me', starters: [starter(0, 120, 'post')] },
    ],
  });
  assert.equal(s.final, true);
  assert.equal(s.bankedMargin, 30);
  assert.equal(s.me?.outProbability, 0);
});

test('the /matchup survival embed: margin, risk, the whole field, and Discord limits', () => {
  const field = Array.from({ length: 18 }, (_, i) => ({
    rosterId: i + 1,
    name: `Manager ${String.fromCharCode(65 + i)} with a long team name`,
    isMe: i === 3,
    banked: 40 + i,
    projected: 100 + i * 3,
    playersRemaining: 9,
    outProbability: i === 0 ? 0.6 : 0.4 / 17,
  }));
  const m: SurvivalMatchup = {
    league: { leagueId: LEAGUE, name: 'Test guillotine', season: SEASON },
    week: 15,
    rosterId: 4,
    displayName: 'Manager D',
    headToHead: false,
    survival: {
      alive: 18,
      me: field[3],
      eliminatedWeek: null,
      cutLine: field[0],
      safeMargin: field[3].projected - field[0].projected,
      bankedMargin: field[3].banked - field[0].banked,
      final: false,
      field,
    },
  };
  const embed = renderSurvival(m);
  const text = embed.description ?? '';
  assert.match(text, /Safe by \*\*\+9\.0\*\*/);
  assert.match(text, /chance of the chop/);
  // Every live roster is listed: the reader is watching the one at the bottom.
  for (let i = 1; i <= 18; i++) assert.ok(text.includes(`${i}.`), `row ${i} is listed`);
  assert.ok(text.length < 4096, `description is ${text.length} chars`);
  assert.ok((embed.title ?? '').length <= 256);
  // A code-block table: every row is the same width, so the columns line up.
  const rows = text.split('```')[1].split('\n').filter(r => r.length > 0);
  assert.equal(new Set(rows.map(r => r.length)).size, 1, 'rows are padded to one width');

  const out = renderSurvival({ ...m, survival: { ...m.survival, me: null, eliminatedWeek: 9, safeMargin: null, bankedMargin: null } });
  assert.match(out.description ?? '', /was chopped in week 9/);
  assert.doesNotMatch(out.description ?? '', /Safe by|Below the cut/);
  assert.match(text, /\/chop/, 'points at the full chop picture');

  // Final: decided on banked points, and a dead heat reads as neither a win nor a loss.
  const final = (bankedMargin: number) => renderSurvival({
    ...m,
    survival: { ...m.survival, final: true, bankedMargin },
  }).description ?? '';
  assert.match(final(12.5), /Survived — \*\*\+12\.5\*\*/);
  assert.match(final(-3), /Chopped — \*\*3\.0\*\* short/);
  for (const level of [0, 0.004, -0.004]) {
    const t = final(level);
    assert.match(t, /Level with .* tiebreak decides/, `margin ${level}`);
    assert.doesNotMatch(t, /Survived|Chopped —/);
  }
});
