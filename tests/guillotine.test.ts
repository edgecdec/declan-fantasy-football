import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  EDGE_PERSISTENCE, LATER_WEEK_SD_FACTOR, buildGuillotineBody, guillotineColumns, guillotineLadderRow, remainingChopWeeks,
  simulateGuillotine, weekShape, type GuillotineTeamInput,
} from '@/lib/betting/guillotineSim';
import {
  choppedWeekOf, computeGuillotine, finalChopWeek, guillotineFinished, guillotineInputs, guillotineOverMessage, isGuillotineLeague, nextChopWeek,
  settleFinal,
  type GuillotineRaw, type LeagueLite, type MatchupLite, type RosterLite,
} from '@/lib/betting/guillotineData';
import { guillotineCardColumns, guillotineCell, guillotineImageHeight, renderGuillotineImage } from '@/lib/betting/guillotineImage';
import type { GuillotineResponse } from '@/lib/betting/playoffOdds';
import { normalCdf, type StarterInput } from '@/services/betting/liveOdds';
import { calculateProjectedPoints } from '@/services/stats/scoring';
import { leagueAverage, stageCell, stageProven, type PlayoffsOverviewLeague } from '@/lib/betting/userOverviewMath';
import { guillotineSubline, leaguePill } from '@/lib/betting/overviewImage';
import { playoffsTitle, renderPlayoffsText } from '../bot/src/playoffsView';
import { renderPlayoffsOverview } from '../bot/src/overviewView';

/**
 * Guillotine / chopped survival odds for /playoffs: the simulation of the remaining chops, the
 * response built from a real league's snapshot, and the card, text and all-leagues rows that show it.
 *
 * Two fixtures. The "Roster Cap Test" league (guillotine, best ball, IDP, 300-man rosters, synthetic
 * names) is the structural one: two alive, two chopped, one chop left. The other is a real 18-team
 * chopped league at week 13's kickoff, roster ids only, pinning the model against a chop that
 * actually happened.
 */

const FIXTURES = path.join(process.cwd(), 'tests/fixtures');
const load = <T>(name: string): T => JSON.parse(readFileSync(path.join(FIXTURES, name), 'utf8')) as T;

type Snapshot = {
  league: LeagueLite & { roster_positions: string[]; scoring_settings: Record<string, number> };
  rosters: RosterLite[];
  users: { user_id: string; display_name: string }[];
  matchups: Record<string, (MatchupLite & { players: string[] | null })[]>;
  players: Record<string, { p: string; t: string | null }>;
  projections: Record<string, Record<string, Record<string, number>>>;
};
const snap = load<Snapshot>('roster_cap_test_2026w15.json');

const team = (rosterId: number, mean: number, sd: number, full = { mean, sd }): GuillotineTeamInput => ({ rosterId, now: { mean, sd }, full });

test('every chop removes exactly one roster: survival sums to the rosters left, the title to one', () => {
  const teams = [team(1, 150, 25), team(2, 140, 25), team(3, 160, 25), team(4, 130, 25), team(5, 155, 25)];
  const res = simulateGuillotine({ teams, sims: 20_000, seed: 7 });
  for (let k = 0; k < teams.length - 1; k++) {
    const total = res.reduce((s, r) => s + r.survive[k], 0);
    assert.ok(Math.abs(total - (teams.length - 1 - k)) < 1e-9, `chop ${k + 1}: ${total}`);
  }
  assert.ok(Math.abs(res.reduce((s, r) => s + r.win, 0) - 1) < 1e-9);
  for (const r of res) {
    for (let k = 1; k < r.survive.length; k++) assert.ok(r.survive[k] <= r.survive[k - 1], 'surviving later implies surviving earlier');
    assert.equal(r.win, r.survive[r.survive.length - 1], 'winning is surviving the last chop');
  }
  // The strongest roster is the favourite, the weakest the likeliest first chop.
  const by = new Map(res.map(r => [r.rosterId, r]));
  assert.ok(by.get(3)!.win > by.get(4)!.win);
  assert.ok(by.get(4)!.survive[0] < by.get(1)!.survive[0]);
  // Seeded: the same inputs give the same answer.
  assert.deepEqual(simulateGuillotine({ teams, sims: 2000, seed: 3 }), simulateGuillotine({ teams, sims: 2000, seed: 3 }));
});

test('a two-roster final is a straight head-to-head: the simulation matches the normal integral', () => {
  const a = team(1, 120, 20);
  const b = team(2, 110, 15);
  const res = simulateGuillotine({ teams: [a, b], sims: 40_000, seed: 11 });
  const exact = normalCdf((120 - 110) / Math.hypot(20, 15));
  assert.ok(Math.abs(res[0].win - exact) < 0.01, `${res[0].win} vs ${exact}`);
});

test('later weeks shrink each edge toward the field by the measured persistence, and widen the spread', () => {
  const t = team(1, 999, 1, { mean: 170, sd: 30 });
  const field = 160;
  assert.deepEqual(weekShape(t, field, 0), { mean: 999, sd: 1 }, 'this week is the live distribution as it is');
  assert.ok(Math.abs(weekShape(t, field, 1).mean - (160 + 10 * EDGE_PERSISTENCE[1])) < 1e-9);
  assert.ok(Math.abs(weekShape(t, field, 2).mean - (160 + 10 * EDGE_PERSISTENCE[2])) < 1e-9);
  assert.equal(weekShape(t, field, 9).mean, weekShape(t, field, 3).mean, 'three weeks out and beyond share the last weight');
  assert.ok(Math.abs(weekShape(t, field, 1).sd - 30 * LATER_WEEK_SD_FACTOR) < 1e-9);
});

test('weeks and columns: one chop per roster beyond the last, the final one labelled WIN', () => {
  assert.deepEqual(remainingChopWeeks(15, 4), [15, 16, 17]);
  assert.deepEqual(remainingChopWeeks(15, 2), [15]);
  assert.deepEqual(remainingChopWeeks(15, 1), []);
  assert.deepEqual(guillotineColumns([15, 16, 17]).map(c => c.label), ['WK15', 'WK16', 'WIN']);
  assert.deepEqual(guillotineColumns([15]).map(c => c.label), ['WIN']);
});

test('the ladder: alive, last four, last two, winner — averages are slots over teams, reached rungs are facts', () => {
  // Six alive of ten: nothing past "alive" is reached yet.
  const six = guillotineLadderRow(1, 6, { alive: true, survive: [0.9, 0.7, 0.5, 0.3, 0.2], win: 0.2 });
  assert.deepEqual([six.playoffs, six.semis, six.final, six.title], [1, 0.7, 0.3, 0.2]);
  assert.deepEqual(six.sure, { playoffs: true, semis: false, final: false, title: false });
  // Four alive: the last four is reached.
  const four = guillotineLadderRow(1, 4, { alive: true, survive: [0.8, 0.5, 0.3], win: 0.3 });
  assert.deepEqual([four.semis, four.final, four.title], [1, 0.5, 0.3]);
  assert.equal(four.sure?.semis, true);
  // Chopped: zeros, none of them "sure" (the card prints them 0 because the roster is out).
  const out = guillotineLadderRow(9, 4, { alive: false, survive: [0, 0, 0], win: 0 });
  assert.deepEqual([out.playoffs, out.semis, out.final, out.title], [0, 0, 0, 0]);
});

/** Each alive roster's whole roster as starters, projected under the league's own scoring. */
function wholeRosterLineup(rosterId: number): StarterInput[] {
  const m = snap.matchups['15'].find(x => x.roster_id === rosterId);
  return (m?.players ?? []).map(pid => ({
    playerId: pid,
    position: snap.players[pid]?.p ?? null,
    actualPoints: 0,
    projectedPoints: calculateProjectedPoints(snap.projections['15'][pid] ?? {}, snap.league.scoring_settings),
    gameState: 'pre' as const,
    remainingMinutes: 60,
  }));
}

function snapshotRaw(): GuillotineRaw {
  return {
    league: snap.league,
    rosters: snap.rosters,
    users: snap.users,
    matchupsByWeek: new Map([13, 14].map(w => [w, snap.matchups[String(w)]])),
  };
}

function snapshotBody(): GuillotineResponse {
  const raw = snapshotRaw();
  return buildGuillotineBody({
    league: { leagueId: snap.league.league_id, name: snap.league.name ?? 'League', season: snap.league.season },
    currentWeek: nextChopWeek(raw.league, raw.rosters),
    bestBall: true,
    rosters: guillotineInputs(raw, wholeRosterLineup),
    sims: 20_000,
    seed: 20260904,
  });
}

test('the Roster Cap Test snapshot: two alive, two chopped, one chop left, and it is week 15', () => {
  assert.equal(isGuillotineLeague(snap.league), true);
  assert.equal(nextChopWeek(snap.league, snap.rosters), 15);
  assert.deepEqual(snap.rosters.map(choppedWeekOf), [null, null, 14, 13]);

  const body = snapshotBody();
  assert.equal(body.phase, 'guillotine');
  assert.equal(body.currentWeek, 15);
  assert.equal(body.lastWeek, 15);
  assert.equal(body.alive, 2);
  assert.equal(body.teamsTotal, 4);
  assert.deepEqual(body.columns.map(c => c.label), ['WIN']);

  // Alive first, then the chopped, latest first; synthetic names, and "Roster n" for unowned rosters.
  assert.deepEqual(body.teams.map(t => [t.name, t.alive]), [['Manager A', true], ['Manager B', true], ['Roster 3', false], ['Roster 4', false]]);
  assert.deepEqual(body.chopped, [{ week: 13, name: 'Roster 4', points: 1048.86 }, { week: 14, name: 'Roster 3', points: 1306.7 }]);

  // Hundreds of starters each: a projection in the thousands, and the two odds sum to one.
  const [a, b] = body.teams;
  assert.ok(a.projected! > 1000 && b.projected! > 1000, `${a.projected} / ${b.projected}`);
  assert.ok(Math.abs(a.win + b.win - 1) < 1e-9);
  assert.ok(a.win > b.win, 'the higher projection is the favourite');
  for (const t of body.teams.filter(x => !x.alive)) {
    assert.deepEqual(t.survive, [0]);
    assert.equal(t.win, 0);
    assert.equal(guillotineCell(t, 0), '0', 'a chopped roster prints a proven zero');
  }

  // The ladder: two alive of four, so alive/last four/last two are all reached; the title is the odds.
  const sums = ['playoffs', 'semis', 'final', 'title'].map(k => body.ladder!.reduce((s, r) => s + (r as unknown as Record<string, number>)[k], 0));
  assert.deepEqual(sums.map(x => Math.round(x * 1e9) / 1e9), [2, 2, 2, 1]);
  const ladderA = body.ladder!.find(r => r.rosterId === a.rosterId)!;
  assert.deepEqual(ladderA.sure, { playoffs: true, semis: true, final: true, title: false });

  // Small on the wire, whatever the roster size: no player lists in the response.
  assert.ok(JSON.stringify(body).length < 4000, `${JSON.stringify(body).length} bytes`);
});

test('a chop that has posted on the rosters but not yet on the league moves the week on', () => {
  const stale = { ...snap.league, settings: { ...snap.league.settings, last_chopped_leg: 13 } };
  assert.equal(nextChopWeek(stale, snap.rosters), 15, 'roster 3 already carries eliminated: 14');
  const early = { ...snap.league, settings: { ...snap.league.settings, last_chopped_leg: 0 } };
  assert.equal(nextChopWeek(early, snap.rosters.map(r => ({ ...r, settings: {} }))), 13, 'start_week before any chop');
});

test('one roster left: the guillotine is over, with results as the ladder', () => {
  const raw = snapshotRaw();
  const done: GuillotineRaw = { ...raw, rosters: raw.rosters.map(r => (r.roster_id === 2 ? { ...r, settings: { ...r.settings, eliminated: 15 } } : r)) };
  const { winner, ladder } = guillotineFinished(done);
  assert.equal(winner, 'Manager A');
  assert.equal(guillotineOverMessage(winner), 'The guillotine is done — Manager A is the last one standing.');
  const a = ladder.find(r => r.rosterId === 1)!;
  assert.deepEqual([a.title, a.sure?.title], [1, true]);
  assert.equal(ladder.filter(r => r.title === 0).length, 3);
});

test('a final Sleeper has scored but not marked is settled from the scores', () => {
  const raw = snapshotRaw();
  assert.equal(finalChopWeek(raw.league, raw.rosters), 15, 'four rosters from week 13: chops in 13, 14 and 15');
  // Still week 15 and in season: nothing to settle.
  assert.equal(settleFinal(raw, [{ roster_id: 1, points: 10 }, { roster_id: 2, points: 20 }]), raw.rosters);
  // The season is over and both finalists are unmarked: the top week-15 score wins.
  const over: GuillotineRaw = { ...raw, league: { ...raw.league, status: 'complete' } };
  const settled = settleFinal(over, [{ roster_id: 1, points: 2100 }, { roster_id: 2, points: 2300 }]);
  assert.deepEqual(settled.map(choppedWeekOf), [15, null, 14, 13]);
  assert.equal(guillotineFinished({ ...over, rosters: settled }).winner, 'Manager B');
  // No scores to settle it with, or the week listed with zeros: leave it alone rather than guess.
  assert.equal(settleFinal(over, []), over.rosters);
  assert.equal(settleFinal(over, [{ roster_id: 1, points: 0 }, { roster_id: 2, points: 0 }]), over.rosters);
  const unsettled = guillotineFinished(over);
  assert.equal(unsettled.winner, null);
  assert.deepEqual(unsettled.ladder.filter(r => r.title > 0).map(r => [r.rosterId, r.title, r.sure?.title]), [[1, 0.5, false], [2, 0.5, false]]);
});

/** Sleeper's read API answered from the snapshot, with the league and week-15 scores overridden. */
async function withSleeper<T>(league: Partial<LeagueLite>, week15: MatchupLite[], run: () => Promise<T>): Promise<T> {
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    const tail = url.replace(/^https:\/\/api\.sleeper\.app\/v1\/league\/\d+/, '');
    const body = tail === '' ? { ...snap.league, ...league }
      : tail === '/rosters' ? snap.rosters
        : tail === '/users' ? snap.users
          : tail === '/matchups/15' ? week15
            : tail.startsWith('/matchups/') ? snap.matchups[tail.slice('/matchups/'.length)] : null;
    return body === null ? new Response('not found', { status: 404 }) : new Response(JSON.stringify(body), { status: 200 });
  }) as typeof fetch;
  try {
    return await run();
  } finally {
    globalThis.fetch = real;
  }
}

test('a finished season is reported done, never priced: the winner from the scores, else an even split', async () => {
  const noGames = async () => { throw new Error('a finished guillotine must not load a scoreboard'); };
  const scored = await withSleeper({ status: 'complete' }, [{ roster_id: 1, points: 2100 }, { roster_id: 2, points: 2300 }],
    () => computeGuillotine(snap.league.league_id, noGames));
  assert.equal(scored.status, 409);
  assert.ok(scored.status === 409 && scored.body.finished);
  assert.equal(scored.body.error, 'The guillotine is done — Manager B is the last one standing.');
  const champ = scored.body.finished!.ladder.find(r => r.rosterId === 2)!;
  assert.deepEqual([champ.title, champ.sure?.title], [1, true]);

  // The overview turns a finished body into phase 'final': CHAMP for the winner, DONE for the rest.
  const finalRow = (rosterId: number): PlayoffsOverviewLeague => {
    const me = scored.body.finished!.ladder.find(r => r.rosterId === rosterId)!;
    return {
      leagueId: snap.league.league_id, name: 'Roster Cap Test (delete me)', rosterId, teamCount: 4, playoffTeams: 1, phase: 'final',
      me: { playoffs: me.playoffs, semis: me.semis, final: me.final, title: me.title }, sure: me.sure, avg: leagueAverage(scored.body.finished!.ladder),
    };
  };
  assert.equal(leaguePill(finalRow(2))!.text, 'CHAMP');
  assert.equal(stageCell(finalRow(2), 'title'), '100');
  assert.equal(leaguePill(finalRow(1))!.text, 'DONE');

  const unscored = await withSleeper({ status: 'complete' }, [{ roster_id: 1, points: 0 }, { roster_id: 2, points: 0 }],
    () => computeGuillotine(snap.league.league_id, noGames));
  assert.equal(unscored.status, 409);
  assert.equal(unscored.body.error, 'The guillotine is done.');
});

test('a real chop: week 13 of an 18-team chopped league, from the kickoff projections', () => {
  const real = load<{ week: number; teams: { rosterId: number; mean: number; sd: number; actual: number; choppedWeek: number | null }[] }>(
    'guillotine_chopped_2026w13_kickoff.json');
  const teams = real.teams.map(t => team(t.rosterId, t.mean, t.sd));
  const res = simulateGuillotine({ teams, sims: 40_000, seed: 20260904 });
  const chopNow = new Map(res.map(r => [r.rosterId, 1 - r.survive[0]]));
  const victim = real.teams.find(t => t.choppedWeek === real.week)!;
  // The roster that went was the second favourite to go, at about one in five (backtest: 21%).
  const p = chopNow.get(victim.rosterId)!;
  assert.ok(p > 0.15 && p < 0.3, `P(chopped) ${p}`);
  const rank = 1 + [...chopNow.values()].filter(x => x > p).length;
  assert.equal(rank, 2);
  // The model ranks the actual week better than a coin: the actual lowest score was its 2nd pick of 6.
  const actualLowest = real.teams.reduce((lo, t) => (t.actual < lo.actual ? t : lo));
  assert.equal(actualLowest.rosterId, victim.rosterId);
});

test('the card: a PNG as tall as its rows, capped at five weeks then WIN', async () => {
  const body = snapshotBody();
  const res = renderGuillotineImage(body);
  assert.equal(res.headers.get('content-type'), 'image/png');
  const buf = Buffer.from(await res.arrayBuffer());
  assert.equal(buf.readUInt32BE(16), 760);
  assert.equal(buf.readUInt32BE(20), guillotineImageHeight(body));

  const long = { columns: guillotineColumns(remainingChopWeeks(3, 16)) };
  const cols = guillotineCardColumns(long);
  assert.deepEqual(cols.map(c => c.label), ['WK3', 'WK4', 'WK5', 'WK6', 'WK7', 'WIN']);
  assert.equal(cols[cols.length - 1].index, 14, 'WIN reads the last chop, not the sixth');
});

test('the bot text: survival per chop, then who was chopped', () => {
  const body = snapshotBody();
  assert.equal(playoffsTitle(body), 'Roster Cap Test (delete me) — survival odds, week 15');
  const text = renderPlayoffsText(body);
  const d = text.description ?? '';
  assert.match(d, /alive\s+proj\s+win/);
  assert.match(d, /Manager A\s+\d{4}\s+(>99|<1|\d+)/);
  assert.match(d, /chopped \(0 from here\)/);
  assert.match(d, /wk13 +Roster 4 +1049/, 'a four-digit score prints to the point');
  assert.match(text.footer?.text ?? '', /2 of 4 left · final week 15/);
});

test('the all-leagues row: alive and chopped, with exact 100s only for rungs reached', () => {
  const ladder = snapshotBody().ladder!;
  const row = (rosterId: number, alive: boolean, choppedWeek: number | null): PlayoffsOverviewLeague => {
    const me = ladder.find(r => r.rosterId === rosterId)!;
    return {
      leagueId: snap.league.league_id, name: 'Roster Cap Test (delete me)', rosterId, teamCount: 4, playoffTeams: 2,
      phase: 'guillotine', alive, left: 2, choppedWeek,
      survival: [{ label: 'WIN', p: me.title }],
      me: { playoffs: me.playoffs, semis: me.semis, final: me.final, title: me.title },
      sure: me.sure,
      avg: leagueAverage(ladder),
    };
  };
  const a = row(1, true, null);
  assert.deepEqual(['playoffs', 'semis', 'final'].map(k => stageCell(a, k as 'playoffs')), ['100', '100', '100']);
  assert.equal(stageProven(a, 'title'), null, 'the title is still a simulation');
  assert.deepEqual(leaguePill(a), { text: 'ALIVE', bg: leaguePill(a)!.bg });
  assert.match(guillotineSubline(a), /^2 of 4 left · WIN (>99|\d+)$/);

  const out = row(3, false, 14);
  assert.deepEqual(['playoffs', 'semis', 'final', 'title'].map(k => stageCell(out, k as 'playoffs')), ['0', '0', '0', '0']);
  assert.equal(leaguePill(out)!.text, 'CHOPPED WK14');
  assert.equal(guillotineSubline(out), 'guillotine · 2 of 4 left');

  // Six alive of eighteen: in the field is a fact, the last four is still a simulation.
  const six: PlayoffsOverviewLeague = {
    leagueId: 'x', name: 'Chopped', rosterId: 16, teamCount: 18, playoffTeams: 6, phase: 'guillotine', alive: true, left: 6,
    choppedWeek: null,
    survival: [{ label: 'WK14', p: 0.83 }, { label: 'WK15', p: 0.58 }, { label: 'WK16', p: 0.3 }, { label: 'WIN', p: 0.16 }],
    me: { playoffs: 1, semis: 0.58, final: 0.3, title: 0.16 },
    sure: { playoffs: true, semis: false, final: false, title: false },
    avg: { playoffs: 6 / 18, semis: 4 / 18, final: 2 / 18, title: 1 / 18 },
  };
  assert.equal(stageCell(six, 'playoffs'), '100');
  assert.deepEqual(['semis', 'final', 'title'].map(k => stageProven(six, k as 'semis')), [null, null, null]);
  assert.equal(guillotineSubline(six), '6 of 18 left · WK14 83 · WK15 58 · WIN 16', 'first two weeks, then WIN');
  const sixOut: PlayoffsOverviewLeague = { ...six, alive: false, choppedWeek: 13, me: { playoffs: 0, semis: 0, final: 0, title: 0 },
    sure: { playoffs: false, semis: false, final: false, title: false } };
  assert.deepEqual(['playoffs', 'semis', 'final', 'title'].map(k => stageCell(sixOut, k as 'playoffs')), ['0', '0', '0', '0']);

  // Averages: alive / n, last four / n, last two / n, 1 / n.
  assert.deepEqual(Object.values(leagueAverage(ladder)).map(x => Math.round(x * 1e9) / 1e9), [0.5, 0.5, 0.5, 0.25]);

  const embeds = renderPlayoffsOverview({
    user: { userId: 'u', displayName: 'Manager A' }, season: '2026', leagues: [a, out], skipped: [],
    totals: { me: a.me, avg: a.avg },
  });
  assert.match(embeds[0].description ?? '', /Roster Cap\s+\*\s+100\s+100\s+100/);
  assert.match(embeds[0].description ?? '', /Roster Cap\s+x\s+0\s+0\s+0\s+0/);
});
