import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LeagueWeekOutlook, LineupOnlyLeague, buildRootingRows, remainingProjection, winSensitivity,
} from '@/services/week/weeklyOutlook';
import { SideDistribution } from '@/services/betting/liveOdds';
import type { NflGamesResponse } from '@/app/api/betting/nfl-games/route';

const dist = (mean: number, variance: number): SideDistribution =>
  ({ mean, variance, banked: 0, remaining: mean });

function starter(playerId: string, projectedPoints: number, gameState = 'pre', remainingMinutes = 60) {
  return { playerId, position: 'WR', actualPoints: 0, projectedPoints, gameState, remainingMinutes };
}

function league(
  name: string,
  mine: SideDistribution,
  theirs: SideDistribution,
  myStarters: ReturnType<typeof starter>[],
  theirStarters: ReturnType<typeof starter>[],
  status: 'not_started' | 'live' | 'final' = 'not_started',
): LeagueWeekOutlook {
  return {
    leagueId: name, leagueName: name, league: {} as never, week: 1,
    me: { distribution: mine, starters: myStarters } as never,
    opponent: { distribution: theirs, starters: theirStarters } as never,
    winProbability: 0.5, remainingMinutes: status === 'final' ? 0 : 600, status,
  };
}

test('remaining projection is full before kickoff, zero once final, prorated live', () => {
  assert.equal(remainingProjection(starter('p', 20, 'pre', 60)), 20);
  assert.equal(remainingProjection(starter('p', 20, 'post', 0)), 0);
  assert.equal(remainingProjection(starter('p', 20, 'in', 30)), 10);
  // An unmapped player (bye, free agent, unknown team) has no upside to root for.
  assert.equal(remainingProjection(starter('p', 20, 'unknown', 0)), 0);
  // A negative projection must not create negative rooting interest.
  assert.equal(remainingProjection(starter('p', -5, 'pre', 60)), 0);
});

test('win sensitivity peaks in a level matchup and collapses in a blowout', () => {
  const level = winSensitivity(dist(120, 400), dist(120, 400));
  const lopsided = winSensitivity(dist(200, 400), dist(100, 400));
  assert.ok(level > lopsided * 10, `level ${level} vs lopsided ${lopsided}`);
  assert.ok(lopsided >= 0);
  // Degenerate variance must not produce Infinity or NaN.
  assert.equal(winSensitivity(dist(120, 0), dist(120, 0)), 0);
});

test('a player only on my side is rooted FOR, and only on theirs is rooted AGAINST', () => {
  const rows = buildRootingRows([
    league('A', dist(120, 400), dist(120, 400), [starter('mine', 15)], [starter('theirs', 15)]),
  ], null);
  const mine = rows.find(r => r.playerId === 'mine')!;
  const theirs = rows.find(r => r.playerId === 'theirs')!;
  assert.ok(mine.netSwing > 0 && mine.netLeagues === 1);
  assert.equal(mine.againstPoints, 0);
  assert.ok(theirs.netSwing < 0 && theirs.netLeagues === -1);
  assert.equal(theirs.forPoints, 0);
});

test('net +/- counts leagues on each side', () => {
  // Same player starting for me in three leagues and against me in one.
  const d = () => dist(120, 400);
  const rows = buildRootingRows([
    league('L1', d(), d(), [starter('x', 12)], []),
    league('L2', d(), d(), [starter('x', 12)], []),
    league('L3', d(), d(), [starter('x', 12)], []),
    league('L4', d(), d(), [], [starter('x', 12)]),
  ], null);
  const x = rows.find(r => r.playerId === 'x')!;
  assert.equal(x.forLeagues.length, 3);
  assert.equal(x.againstLeagues.length, 1);
  assert.equal(x.netLeagues, 2);
  assert.ok(x.netSwing > 0, 'three for and one against should net positive');
  assert.deepEqual(x.forLeagues.map(l => l.leagueName).sort(), ['L1', 'L2', 'L3']);
  assert.deepEqual(x.againstLeagues.map(l => l.leagueName), ['L4']);
});

test('equal exposure on both sides cancels to zero', () => {
  const d = () => dist(120, 400);
  const rows = buildRootingRows([
    league('L1', d(), d(), [starter('x', 12)], []),
    league('L2', d(), d(), [], [starter('x', 12)]),
  ], null);
  const x = rows.find(r => r.playerId === 'x')!;
  assert.equal(x.netLeagues, 0);
  assert.ok(Math.abs(x.netSwing) < 1e-9, `swing should cancel, got ${x.netSwing}`);
  assert.ok(x.forPoints > 0 && x.againstPoints > 0, 'but both exposures are still reported');
});

test('league count and swing can disagree, and both are reported', () => {
  // +2 leagues, but every one of them is already decided; against me in one coin flip.
  const blowout = () => ({ mine: dist(220, 400), theirs: dist(100, 400) });
  const b1 = blowout(), b2 = blowout();
  const rows = buildRootingRows([
    league('Blowout1', b1.mine, b1.theirs, [starter('x', 15)], []),
    league('Blowout2', b2.mine, b2.theirs, [starter('x', 15)], []),
    league('CoinFlip', dist(120, 400), dist(120, 400), [], [starter('x', 15)]),
  ], null);
  const x = rows.find(r => r.playerId === 'x')!;
  assert.equal(x.netLeagues, 1, 'two for, one against');
  assert.ok(x.netSwing < 0, 'but the only matchup in the balance wants him to fail');
});

test('a finished matchup contributes no rooting interest', () => {
  const d = () => dist(120, 400);
  const rows = buildRootingRows([
    league('Done', d(), d(), [starter('x', 20)], [starter('y', 20)], 'final'),
  ], null);
  assert.equal(rows.length, 0, 'nothing left to root for once a matchup is final');
});

test('players whose games have finished drop out even in a live matchup', () => {
  const d = () => dist(120, 400);
  const rows = buildRootingRows([
    league('Live', d(), d(), [starter('done', 20, 'post', 0), starter('yet', 8)], [], 'live'),
  ], null);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].playerId, 'yet');
});

test('rows are ordered by strength of feeling, strongest first', () => {
  const d = () => dist(120, 400);
  const rows = buildRootingRows([
    league('L', d(), d(), [starter('big', 25), starter('small', 3)], [starter('villain', 18)]),
  ], null);
  const magnitudes = rows.map(r => Math.abs(r.netSwing));
  for (let i = 1; i < magnitudes.length; i++) {
    assert.ok(magnitudes[i] <= magnitudes[i - 1], 'not sorted by magnitude');
  }
  assert.equal(rows[0].playerId, 'big');
});

test('netSwing is expected WINS, so it may exceed 1.0 across many leagues', () => {
  // The units trap: per league the term is a probability, but summed across leagues it is
  // a win count. A defence started in eight of my lineups really did come out at +1.33,
  // which rendered as "+133%" until the display was corrected.
  const d = () => dist(120, 400);
  const many = Array.from({ length: 8 }, (_, i) =>
    league(`L${i}`, d(), d(), [starter('def', 11)], []));
  const rows = buildRootingRows(many, null);
  const def = rows.find(r => r.playerId === 'def')!;
  assert.equal(def.netLeagues, 8);
  assert.ok(def.netSwing > 1, `expected over 1.0 win, got ${def.netSwing.toFixed(3)}`);
  // And one league alone must stay well under a single win.
  const one = buildRootingRows([league('L', d(), d(), [starter('def', 11)], [])], null)
    .find(r => r.playerId === 'def')!;
  assert.ok(one.netSwing > 0 && one.netSwing < 1, `one league should be <1 win, got ${one.netSwing}`);
});

/** A guillotine/chopped league: a real lineup, no opponent. */
function lineupOnly(name: string, starters: ReturnType<typeof starter>[]): LineupOnlyLeague {
  return {
    leagueId: name,
    leagueName: name,
    format: 'chopped',
    starters: starters.map(s => ({ ...s, points: s.actualPoints })),
  };
}

test('a league with no opponent still contributes rooting interest', () => {
  // Guillotine and chopped formats give every roster its own matchup_id, so they produce no
  // priced matchup — but those starters are playing, and dropping them made four real
  // starters invisible on the page.
  const rows = buildRootingRows([], null, [lineupOnly('Guillotine', [starter('g', 14)])]);
  assert.equal(rows.length, 1);
  const g = rows[0];
  assert.equal(g.playerId, 'g');
  assert.equal(g.netLeagues, 1, 'counts as a league you are rooting for');
  assert.ok(g.forPoints > 0);
  assert.equal(g.againstPoints, 0);
});

test('a no-opponent league contributes no weighted swing, and says so', () => {
  // There is no win probability in a survivor format, so there is no derivative to take.
  // Inventing a number here would be worse than reporting none.
  const rows = buildRootingRows([], null, [lineupOnly('Guillotine', [starter('g', 14)])]);
  const g = rows[0];
  assert.equal(g.netSwing, 0, 'no swing without an opponent');
  assert.equal(g.swingLeagues, 0, 'and the coverage count admits it');
});

test('swingLeagues counts only the head-to-head leagues behind the weighted number', () => {
  const d = () => dist(120, 400);
  const rows = buildRootingRows(
    [league('H2H', d(), d(), [starter('x', 12)], [])],
    null,
    [lineupOnly('Guillotine', [starter('x', 12)])],
  );
  const x = rows.find(r => r.playerId === 'x')!;
  assert.equal(x.netLeagues, 2, 'both leagues count toward the +/-');
  assert.equal(x.swingLeagues, 1, 'but only one has an opponent');
  assert.ok(x.netSwing > 0);
  assert.equal(x.forLeagues.filter(l => l.headToHead).length, 1);
  assert.equal(x.forLeagues.filter(l => !l.headToHead).length, 1);
});

test('league references carry an id, so every mention can link to the league', () => {
  const d = () => dist(120, 400);
  const rows = buildRootingRows(
    [league('H2H', d(), d(), [starter('x', 12)], [starter('y', 9)])],
    null,
    [lineupOnly('Guillotine', [starter('x', 5)])],
  );
  for (const r of rows) {
    for (const ref of [...r.forLeagues, ...r.againstLeagues]) {
      assert.ok(ref.leagueId, `missing leagueId on ${r.playerId}`);
      assert.ok(ref.leagueName, `missing leagueName on ${r.playerId}`);
      assert.equal(typeof ref.headToHead, 'boolean');
    }
  }
});

test('the same league is never listed twice for one player', () => {
  // A player can occupy two slots in one lineup (rare, but flex shapes make it possible),
  // and the league should still appear once.
  const d = () => dist(120, 400);
  const rows = buildRootingRows(
    [league('L', d(), d(), [starter('x', 10), starter('x', 10)], [])],
    null,
    [],
  );
  const x = rows.find(r => r.playerId === 'x')!;
  assert.equal(x.forLeagues.length, 1);
  assert.equal(x.netLeagues, 1);
});

/**
 * Team and live state on a rooting row.
 *
 * Both exist to filter the list: a team multi-select and a "live only" toggle. A row spans many
 * leagues but a player has exactly ONE NFL game, so both must be single values read from the
 * scoreboard rather than from any one league's starter entry.
 */
const scoreboard = (state: 'pre' | 'in' | 'post'): NflGamesResponse => ({
  ok: true,
  week: 1,
  games: [{
    id: 'g1', name: 'KC @ BUF', state, detail: '', period: state === 'pre' ? 0 : 2,
    clock: '7:00', remainingMinutes: state === 'post' ? 0 : 38, teams: ['KC', 'BUF'],
  }],
  teamToGame: { KC: 'g1', BUF: 'g1' },
  fetchedAt: new Date().toISOString(),
});

/**
 * A team defence is used as the subject on purpose.
 *
 * Its Sleeper id IS the team code, so it maps to a game without depending on the player database
 * — and unlike a skill player it can never be traded, so this cannot start failing the next time
 * the daily player update runs. An earlier version of this test used a made-up id, which had no
 * team, so every assertion passed vacuously against a permanent 'unknown'.
 */
test('game state comes from the scoreboard, one value per player', () => {
  const d = () => dist(120, 400);
  for (const state of ['pre', 'in', 'post'] as const) {
    const rows = buildRootingRows(
      [league('L', d(), d(), [starter('KC', 12)], [])],
      scoreboard(state),
    );
    const kc = rows.find(r => r.playerId === 'KC');
    assert.ok(kc, `no row for KC at state ${state}`);
    assert.equal(kc.gameState, state, `state ${state}`);
    assert.equal(kc.team, 'KC');
    assert.equal(kc.gameId, 'g1');
  }
});

test('a player whose team has no game is unknown, not live', () => {
  // A bye week, or a team the scoreboard did not return. The live-only filter must exclude it.
  const d = () => dist(120, 400);
  const rows = buildRootingRows(
    [league('L', d(), d(), [starter('MIN', 12)], [])],
    scoreboard('in'),
  );
  const min = rows.find(r => r.playerId === 'MIN')!;
  assert.equal(min.gameState, 'unknown');
  assert.equal(min.gameId, undefined);
  // The team is still known, so the team filter still lists it.
  assert.equal(min.team, 'MIN');
});

test('game state is unknown without a scoreboard, and never silently live', () => {
  // A missing scoreboard must not make a "live only" filter show everybody: 'unknown' excludes.
  const d = () => dist(120, 400);
  const rows = buildRootingRows([league('L', d(), d(), [starter('x', 12)], [])], null);
  assert.equal(rows[0].gameState, 'unknown');
  assert.equal(rows.filter(r => r.gameState === 'in').length, 0);
});

test('every rooting row exposes a team field for the filter to read', () => {
  // Unknown players resolve to null rather than being omitted, so the multi-select derives its
  // options from real teams and a row without one is still listed.
  const d = () => dist(120, 400);
  const rows = buildRootingRows([league('L', d(), d(), [starter('x', 12)], [])], null);
  assert.ok(rows.length > 0);
  for (const r of rows) assert.ok(r.team === null || typeof r.team === 'string');
});

test('a best-ball lineup adds its league to players who matter elsewhere, and no rows of its own', () => {
  const d = () => dist(120, 400);
  const bestBall: LineupOnlyLeague = {
    leagueId: 'BB', leagueName: 'BB', format: 'chopped', bestBall: true,
    starters: ['shared', ...Array.from({ length: 250 }, (_, i) => `bb${i}`)].map(pid => ({
      playerId: pid, position: 'WR', points: 0, projectedPoints: 10, gameState: 'pre', remainingMinutes: 60,
    })),
  };
  const rows = buildRootingRows([league('A', d(), d(), [starter('shared', 12)], [starter('theirs', 12)])], null, [bestBall]);
  assert.equal(rows.length, 2, 'only the head-to-head players have rows');
  const shared = rows.find(r => r.playerId === 'shared')!;
  assert.deepEqual(shared.forLeagues.map(l => l.leagueName).sort(), ['A', 'BB']);

  // The same league managed by hand lists its starters, as before.
  const managed = { ...bestBall, bestBall: undefined };
  assert.equal(buildRootingRows([], null, [managed]).length, 251);
});

test('a best-ball lineup joins a managed lineup-only league\'s rows whichever is listed first', () => {
  const lineup = (id: string, bestBall: boolean, pids: string[]): LineupOnlyLeague => ({
    leagueId: id, leagueName: id, format: 'chopped', bestBall: bestBall || undefined,
    starters: pids.map(pid => ({
      playerId: pid, position: 'WR', points: 0, projectedPoints: 10, gameState: 'pre', remainingMinutes: 60,
    })),
  });
  const bb = lineup('BB', true, ['shared', 'bbOnly']);
  const managed = lineup('M', false, ['shared', 'mOnly']);
  for (const order of [[bb, managed], [managed, bb]]) {
    const rows = buildRootingRows([], null, order);
    assert.deepEqual(rows.map(r => r.playerId).sort(), ['mOnly', 'shared']);
    const shared = rows.find(r => r.playerId === 'shared')!;
    assert.deepEqual(shared.forLeagues.map(l => l.leagueId).sort(), ['BB', 'M']);
    assert.equal(shared.forPoints, 20);
  }
});
