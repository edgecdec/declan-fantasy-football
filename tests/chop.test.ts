import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { BUBBLE_MIN_P, buildChopBody, buildPastChopBody, chopBubble, chopState, withMe } from '@/lib/betting/chopOdds';
import type { ChopResponse } from '@/lib/betting/chopTypes';
import { loadChop, loadChopFor } from '@/lib/betting/chopData';
import { chopCell, chopColumns, chopHeadline, chopSummary, isResult, meLine } from '@/lib/betting/chopText';
import { chopImageHeight, chopScoreColumns, renderChopImage } from '@/lib/betting/chopImage';
import type { GuillotineRaw, LeagueLite, MatchupLite, RosterLite } from '@/lib/betting/guillotineData';
import { sideDistribution, type StarterInput } from '@/services/betting/liveOdds';
import { eliminationProbabilities } from '@/services/week/choppedRisk';
import { calculateProjectedPoints } from '@/services/stats/scoring';
import { chopTitle, renderChopText } from '../bot/src/chopView';

/**
 * /chop and the Chop watch block: who gets chopped this week, live.
 *
 * A synthetic six-roster league (two chopped, four alive, three chops left) carries the multi-week
 * checks; the Roster Cap Test snapshot (synthetic names) the real-shaped one, at its final chop.
 */

const ID = '100000000000000001';

const league: LeagueLite = {
  league_id: ID,
  name: 'Chop Test',
  season: '2026',
  status: 'in_season',
  settings: { type: 3, start_week: 11, last_chopped_leg: 12, best_ball: 0 },
};
const roster = (id: number, eliminated: number | null): RosterLite => ({
  roster_id: id, owner_id: `90000000000000000${id}`, players: [], settings: { eliminated },
});
const rosters = [roster(1, null), roster(2, null), roster(3, null), roster(4, null), roster(5, 12), roster(6, 11)];
const users = rosters.map(r => ({ user_id: r.owner_id!, display_name: `Manager ${'ABCDEF'[r.roster_id - 1]}` }));
const raw: GuillotineRaw = {
  league,
  rosters,
  users,
  matchupsByWeek: new Map([
    [11, [1, 2, 3, 4, 5, 6].map(id => ({ roster_id: id, points: id === 6 ? 80 : 100 + id }))],
    [12, [1, 2, 3, 4, 5].map(id => ({ roster_id: id, points: id === 5 ? 90 : 110 + id }))],
  ]),
};

/** Nine starters of `each` projected points, every one in `state` with `banked` points each. */
function lineup(each: number, state: StarterInput['gameState'] = 'pre', banked = 0, minutes = 60): StarterInput[] {
  return Array.from({ length: 9 }, (_, i) => ({
    playerId: `p${each}-${i}`,
    position: 'WR',
    actualPoints: banked,
    projectedPoints: each,
    gameState: state,
    remainingMinutes: state === 'post' ? 0 : minutes,
  }));
}

const info = { leagueId: ID, name: 'Chop Test', season: '2026' };
const lineups = new Map<number, StarterInput[]>([[1, lineup(16)], [2, lineup(15)], [3, lineup(13)], [4, lineup(12.5)]]);
const body = (week?: number, ls = lineups): ChopResponse =>
  buildChopBody({ league: info, raw, currentWeek: 13, week, lastWeek: 15, bestBall: false, lineups: ls, sims: 20_000, seed: 7 });

test('this week: the same integral as /week, most likely chop first, the bubble is the two lowest', () => {
  const b = body();
  assert.equal(b.week, 13);
  assert.equal(b.nextWeek, 14);
  assert.equal(b.state, 'pre');
  assert.equal(b.alive, 4);
  assert.deepEqual(b.teams.map(t => t.rosterId), [4, 3, 2, 1]);
  const total = b.teams.reduce((s, t) => s + t.pChop, 0);
  assert.ok(Math.abs(total - 1) < 1e-9, 'someone is chopped');

  // Exactly the /week number: eliminationProbabilities on the lineups' distributions.
  const expected = eliminationProbabilities([...lineups].map(([rosterId, s]) => {
    const d = sideDistribution(s);
    return { rosterId, banked: d.banked, mean: d.mean, sd: Math.sqrt(d.variance) };
  }));
  for (const t of b.teams) assert.ok(Math.abs(t.pChop - expected.get(t.rosterId)!) < 1e-12);

  assert.deepEqual(b.teams.map(t => t.tag), ['block', 'bubble', null, null]);
  assert.equal(b.bubble?.lowest.name, 'Manager D');
  assert.equal(b.bubble?.next.name, 'Manager C');
  assert.ok(Math.abs(b.bubble!.points - (b.teams[1].projected - b.teams[0].projected)) < 1e-9);
  assert.deepEqual(b.chopped.map(c => [c.week, c.name, c.points]), [[12, 'Manager E', 90], [11, 'Manager F', 80]]);
});

test('the bubble needs a real chance of the chop, not just the second-lowest projection', () => {
  const lopsided = new Map(lineups);
  lopsided.set(4, lineup(6)); // 54 projected against 117+: the chop is nearly certain
  const b = body(undefined, lopsided);
  assert.equal(b.teams[0].tag, 'block');
  assert.ok(b.teams[1].pChop < BUBBLE_MIN_P);
  assert.ok(b.teams.every(t => t.tag !== 'bubble'));
  assert.equal(b.bubble?.next.name, 'Manager C', 'the gap still names who it is to');
});

test('next week and the title: one chop each, and a later week reads the same simulation', () => {
  const b = body();
  const next = b.teams.reduce((s, t) => s + (t.pChopNext ?? 0), 0);
  const win = b.teams.reduce((s, t) => s + (t.win ?? 0), 0);
  assert.ok(Math.abs(next - 1) < 1e-9, `one roster goes next week: ${next}`);
  assert.ok(Math.abs(win - 1) < 1e-9);
  assert.ok(b.teams[0].win! < b.teams[3].win!, 'the lowest projected is the least likely winner');

  const later = body(14);
  assert.equal(later.state, 'upcoming');
  assert.equal(later.bubble, null, 'no bubble before the week is played');
  for (const t of later.teams) {
    const now = b.teams.find(x => x.rosterId === t.rosterId)!;
    assert.ok(Math.abs(t.pChop - now.pChopNext!) < 1e-12, 'week 14 on its own is week 14 as seen from 13');
  }
  assert.deepEqual(chopColumns(b).map(c => c.label), ['CHOP WK13', 'WK14', 'WIN']);
  assert.deepEqual(chopScoreColumns(later), ['projected']);

  // The final chop: no week after it.
  const final = body(15);
  assert.equal(final.nextWeek, null);
  assert.ok(final.teams.every(t => t.pChopNext === null));
});

test('live: points on the board count, players left are the unfinished, and a finished week is decided', () => {
  const live = new Map(lineups);
  live.set(4, lineup(12.5, 'post', 30)); // 270 banked, done
  live.set(1, lineup(16, 'in', 2, 30));
  const b = body(undefined, live);
  assert.equal(b.state, 'live');
  const d = b.teams.find(t => t.rosterId === 4)!;
  assert.equal(d.banked, 270);
  assert.equal(d.playersLeft, 0);
  assert.equal(b.teams.find(t => t.rosterId === 1)!.playersLeft, 9);
  assert.ok(d.pChop < 0.01, 'a huge banked score is safe');

  const done = new Map([...lineups].map(([id, s]) => [id, s.map(x => ({ ...x, gameState: 'post' as const, remainingMinutes: 0, actualPoints: x.projectedPoints }))]));
  const fin = body(undefined, done);
  assert.equal(fin.state, 'final');
  assert.ok(fin.teams[0].pChop > 0.999 && fin.teams[0].rosterId === 4);
  assert.match(chopHeadline(fin), /^Manager D finished 4\.5 pts behind Manager C$/);
  assert.equal(chopState([]), 'pre');
});

test('a past week: final scores, who was chopped, and rosters chopped later still listed', () => {
  const matchups: MatchupLite[] = raw.matchupsByWeek.get(12)!;
  const b = buildPastChopBody({ league: info, raw, currentWeek: 13, week: 12, lastWeek: 15, bestBall: false, matchups });
  assert.ok(isResult(b));
  assert.equal(b.alive, 5, 'everyone not chopped before week 12');
  assert.deepEqual(b.teams.map(t => [t.rosterId, t.tag]).slice(0, 2), [[5, 'chopped'], [1, 'bubble']], 'the closest survivor is the bubble');
  assert.equal(chopCell(b, b.teams[0], 'pChop'), 'OUT');
  assert.equal(chopHeadline(b), 'Manager E chopped with 90.0, 21.0 pts behind Manager A');
  assert.deepEqual(b.chopped.map(c => c.week), [11]);
  assert.deepEqual(chopColumns(b).map(c => c.label), ['CHOPPED']);
});

test('the collapsed /week row: the two most likely chops this week, then who was out in a past week', () => {
  const b = body();
  const pct = (p: number) => `${Math.round(p * 100)}%`;
  assert.deepEqual(chopSummary(b), {
    line: `Manager D ${pct(b.teams[0].pChop)} · Manager C ${pct(b.teams[1].pChop)}`,
    sub: '4 of 6 left · lowest is out',
  });
  const past = buildPastChopBody({ league: info, raw, currentWeek: 13, week: 12, lastWeek: 15, bestBall: false, matchups: raw.matchupsByWeek.get(12)! });
  assert.deepEqual(chopSummary(past), { line: 'Manager E chopped · 90.0', sub: '5 played · lowest was out' });
});

test('the caller: highlighted while alive, spectating once chopped', () => {
  const alive = withMe(body(), raw, 3);
  assert.deepEqual(alive.me, { rosterId: 3, alive: true, choppedWeek: null });
  assert.match(meLine(alive)!, /^You: \d+% to be chopped · 2nd most likely of 4$/);
  const out = withMe(body(), raw, 5);
  assert.equal(out.me?.alive, false);
  assert.equal(meLine(out), 'You were chopped in week 12 · spectating');
  const plain = body();
  assert.equal(withMe(plain, raw, 99), plain, 'not in the league: nothing marked');
});

test('the card and the text: one row per roster, the bubble marked', async () => {
  const b = withMe(body(), raw, 5);
  const img = renderChopImage(b);
  const png = Buffer.from(await img.arrayBuffer());
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
  assert.equal(png.readUInt32BE(16), 760);
  assert.equal(png.readUInt32BE(20), chopImageHeight(b));

  const text = renderChopText(b);
  assert.equal(chopTitle(b), 'Chop Test — chop watch, week 13');
  const d = text.description ?? '';
  assert.match(d, /You were chopped in week 12 · spectating/);
  assert.match(d, /^! Manager D/m);
  assert.match(d, /^~ Manager C/m);
  assert.ok(d.length < 1900);
});

test('the Roster Cap Test snapshot at its final chop: two left, chop plus win is one', () => {
  const snap = JSON.parse(readFileSync(path.join(process.cwd(), 'tests/fixtures/roster_cap_test_2026w15.json'), 'utf8'));
  const snapRaw: GuillotineRaw = {
    league: snap.league, rosters: snap.rosters, users: snap.users,
    matchupsByWeek: new Map([13, 14].map(w => [w, snap.matchups[String(w)]])),
  };
  const whole = (rosterId: number): StarterInput[] =>
    (snap.matchups['15'].find((m: { roster_id: number }) => m.roster_id === rosterId)?.players ?? []).map((pid: string) => ({
      playerId: pid,
      position: snap.players[pid]?.p ?? null,
      actualPoints: 0,
      projectedPoints: calculateProjectedPoints(snap.projections['15'][pid] ?? {}, snap.league.scoring_settings),
      gameState: 'pre' as const,
      remainingMinutes: 60,
    }));
  const b = buildChopBody({
    league: { leagueId: snap.league.league_id, name: snap.league.name, season: snap.league.season },
    raw: snapRaw, currentWeek: 15, lastWeek: 15, bestBall: true,
    lineups: new Map([1, 2].map(id => [id, whole(id)])), sims: 20_000, seed: 7,
  });
  assert.equal(b.alive, 2);
  assert.equal(b.nextWeek, null);
  for (const t of b.teams) assert.ok(Math.abs(t.pChop + t.win! - 1) < 0.01, 'in a final, not being chopped is winning');
  assert.deepEqual(b.teams.map(t => t.tag), ['block', null], 'the 99%-safe finalist is not a bubble');
  assert.ok(b.teams[1].pChop < BUBBLE_MIN_P);
  assert.ok(b.bubble, 'but the gap is still reported');
  assert.equal(meLine(withMe(b, snapRaw, 1)), 'You: <1% to be chopped', 'no rank in a field of two');
  assert.deepEqual(b.chopped.map(c => [c.week, c.name]), [[14, 'Roster 3'], [13, 'Roster 4']]);
  assert.equal(chopBubble([]), null);
});

/** Sleeper's read API answered from the synthetic league. */
async function withSleeper<T>(run: () => Promise<T>): Promise<T> {
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    const tail = url.replace(/^https:\/\/api\.sleeper\.app\/v1\/league\/\d+/, '');
    const week = tail.startsWith('/matchups/') ? Number(tail.slice('/matchups/'.length)) : null;
    const body = tail === '' ? league : tail === '/rosters' ? rosters : tail === '/users' ? users
      : week !== null ? raw.matchupsByWeek.get(week) ?? null : null;
    return body === null ? new Response('not found', { status: 404 }) : new Response(JSON.stringify(body), { status: 200 });
  }) as typeof fetch;
  try {
    return await run();
  } finally {
    globalThis.fetch = real;
  }
}

test('the loader: bad input refused up front, a past week loaded from Sleeper with the caller marked', async () => {
  assert.equal((await loadChop('drop table')).status, 400);
  assert.equal((await loadChop(ID, 19)).status, 400);
  const past = await withSleeper(() => loadChopFor(ID, 12, { userId: '900000000000000005' }));
  assert.equal(past.status, 200);
  assert.ok(past.status === 200);
  assert.equal(past.body.teams[0].name, 'Manager E');
  assert.deepEqual(past.body.me, { rosterId: 5, alive: true, choppedWeek: 12 });
  assert.equal(meLine(past.body), 'You were chopped this week');
  const tooLate = await withSleeper(() => loadChop(ID, 16));
  assert.equal(tooLate.status, 422);
  assert.equal(tooLate.body.ok, false);
});
