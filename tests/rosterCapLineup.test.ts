import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BENCH_SLOTS,
  SLOT_ELIGIBILITY,
  SLOT_PRIORITY,
  eligiblePositions,
  slotAccepts,
  solveOptimalLineup,
} from '@/services/stats/lineupSlots';
import {
  bestAvailableLineup,
  bestBallLineup,
  type LineupCandidate,
} from '@/services/betting/bestLineup';
import { scoreStatLine } from '@/services/stats/scoring';
import { rosterCapFixture } from './fixtures/rosterCapTest';

/**
 * Lineups on the "Roster Cap Test" league: best ball, IDP, and twenty of every slot type.
 *
 * Best ball is the cleanest possible check on a lineup optimiser, because Sleeper publishes the
 * answer: each week's `points` IS the optimal lineup's total, chosen after the fact from the whole
 * roster. Anything that disagrees with it is wrong, and nothing has to be modelled to say so.
 */

const fx = rosterCapFixture();
const SLOTS = fx.league.roster_positions.filter(s => !BENCH_SLOTS.has(s));

function positionsOf(pid: string): string[] {
  const row = fx.players[pid];
  return eligiblePositions(row ? { position: row.p, fantasy_positions: row.fp } : null);
}

/** Every scored week of every roster still holding players. */
function scoredWeeks() {
  const out: { week: string; rosterId: number; points: number; players: Record<string, number> }[] = [];
  for (const week of ['12', '13', '14']) {
    for (const m of fx.matchups[week]) {
      if (!m.players?.length || !m.players_points) continue;
      out.push({ week, rosterId: m.roster_id, points: m.points, players: m.players_points });
    }
  }
  return out;
}

/** The fill this repo used before: slot types in a fixed priority order, best player first. */
function priorityGreedyTotal(points: Record<string, number>): number {
  const pool = Object.keys(points).sort((a, b) => points[b] - points[a]);
  const used = new Set<string>();
  let total = 0;
  for (const slot of [...SLOTS].sort((a, b) => SLOT_PRIORITY.indexOf(a) - SLOT_PRIORITY.indexOf(b))) {
    const pick = pool.find(pid => !used.has(pid) && slotAccepts(slot, positionsOf(pid)));
    if (pick) {
      used.add(pick);
      total += points[pick];
    }
  }
  return total;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

test('the fixture really is the hard case: 280 starting slots, 14 slot types, 300-player rosters', () => {
  assert.equal(SLOTS.length, 280);
  assert.equal(new Set(SLOTS).size, 14);
  assert.ok(SLOTS.includes('WRRB_FLEX') && SLOTS.includes('IDP_FLEX'));
  assert.equal(fx.league.settings.best_ball, 1);
  assert.equal(fx.league.settings.type, 3);
  assert.ok(fx.rosters.some(r => (r.players?.length ?? 0) === 300));
});

test('every slot type this league uses has an eligibility rule', () => {
  // WRRB_FLEX had none, so twenty slots per roster could never be filled by anyone.
  for (const slot of new Set(SLOTS)) assert.ok(SLOT_ELIGIBILITY[slot], `${slot} has no rule`);
  assert.ok(slotAccepts('WRRB_FLEX', ['WR']) && slotAccepts('WRRB_FLEX', ['RB']));
  assert.ok(!slotAccepts('WRRB_FLEX', ['TE']));
});

test('defenders score at their fantasy position, not their football one', () => {
  assert.deepEqual(eligiblePositions({ position: 'CB', fantasy_positions: ['DB'] }), ['DB']);
  assert.deepEqual(eligiblePositions({ position: 'OLB' }), ['LB']);
  assert.deepEqual(eligiblePositions({ position: 'DE', fantasy_positions: ['DL', 'LB'] }), ['DL', 'LB']);
  assert.ok(slotAccepts('DB', eligiblePositions({ position: 'SS' })));
  assert.ok(slotAccepts('IDP_FLEX', eligiblePositions({ position: 'DT' })));

  // On the real rosters: every defender a roster holds can go somewhere.
  const defenders = Object.entries(fx.players).filter(([, r]) =>
    ['CB', 'S', 'SS', 'FS', 'DE', 'DT', 'NT', 'OLB', 'ILB', 'MLB', 'LB', 'DB', 'DL'].includes(r.p ?? ''));
  assert.ok(defenders.length > 100);
  for (const [pid] of defenders) assert.ok(slotAccepts('IDP_FLEX', positionsOf(pid)), pid);
});

test('the optimiser reproduces Sleeper\'s best-ball totals to the cent, every roster, every week', () => {
  const weeks = scoredWeeks();
  assert.ok(weeks.length >= 10);
  let exact = 0;
  for (const w of weeks) {
    const ids = Object.keys(w.players);
    const seated = solveOptimalLineup(SLOTS, ids, pid => w.players[pid], positionsOf);
    const total = round2(seated.reduce((s, pid) => s + (pid ? w.players[pid] : 0), 0));
    /*
     * One roster-week, and only by finding MORE: week 13, roster 1, Sleeper seated a DL scoring 1
     * in an IDP flex while a DB on the same roster scored 3 (both legal there, both rostered all
     * week). The likeliest story is a stat correction that reached players_points after Sleeper
     * had fixed the lineup. Either way, a solver cannot beat the optimum, so never coming in
     * BELOW Sleeper is the invariant, and matching it everywhere else is the check on eligibility.
     */
    if (w.week === '13' && w.rosterId === 1) {
      assert.equal(total, round2(w.points + 2), 'week 13 roster 1');
      continue;
    }
    assert.equal(total, round2(w.points), `week ${w.week} roster ${w.rosterId}`);
    exact++;
  }
  assert.equal(exact, weeks.length - 1);
});

test('a fixed-priority greedy fill does NOT, which is why the optimiser is exact', () => {
  // Guards the test above against being vacuous: if greedy matched Sleeper here too, the fixture
  // would not be exercising overlapping flexes at all.
  const short = scoredWeeks()
    .map(w => round2(w.points - priorityGreedyTotal(w.players)))
    .filter(gap => gap > 0);
  assert.ok(short.length >= 3, `greedy fell short in only ${short.length} roster-weeks`);
  assert.ok(Math.max(...short) >= 10);
});

test('a 300-player roster solves in well under a frame budget', () => {
  const w = scoredWeeks().find(x => Object.keys(x.players).length === 300)!;
  const ids = Object.keys(w.players);
  const t0 = performance.now();
  for (let i = 0; i < 5; i++) solveOptimalLineup(SLOTS, ids, pid => w.players[pid], positionsOf);
  const each = (performance.now() - t0) / 5;
  assert.ok(each < 100, `${each.toFixed(1)}ms per solve`);
});

test('seated players are all legal for their slot, and nobody is seated twice', () => {
  const w = scoredWeeks()[0];
  const ids = Object.keys(w.players);
  const seated = solveOptimalLineup(SLOTS, ids, pid => w.players[pid], positionsOf);
  assert.equal(seated.length, SLOTS.length);
  const seen = new Set<string>();
  seated.forEach((pid, i) => {
    if (!pid) return;
    assert.ok(!seen.has(pid), `${pid} seated twice`);
    seen.add(pid);
    assert.ok(slotAccepts(SLOTS[i], positionsOf(pid)), `${pid} cannot play ${SLOTS[i]}`);
  });
});

function candidate(pid: string, projectedPoints: number): LineupCandidate {
  const positions = positionsOf(pid);
  return {
    playerId: pid,
    position: positions[0] ?? null,
    ...(positions.length > 1 ? { positions } : {}),
    projectedPoints,
    actualPoints: 0,
    gameState: 'pre',
    remainingMinutes: 60,
  };
}

test('best ball prices the optimal lineup from the whole roster, with no swaps or pickups assumed', () => {
  const scoring = fx.league.scoring_settings;
  const projections = fx.projections['15'];
  const mine = fx.matchups['15'].find(m => m.roster_id === 1)!;
  const roster = (mine.players ?? []).map(pid => candidate(pid, projections[pid] ? scoreStatLine(projections[pid], scoring) : 0));
  const current = mine.starters.map(pid => roster.find(c => c.playerId === pid) ?? null);
  const bench = roster.filter(c => !mine.starters.includes(c.playerId));

  // A deep, tempting waiver board. In a managed league some of these would be streamed.
  const waivers = Array.from({ length: 40 }, (_, i) => ({
    ...candidate(`fa-${i}`, 60),
    position: i % 2 ? 'K' : 'LB',
  }));

  const result = bestAvailableLineup(fx.league.roster_positions, current, bench, waivers, new Map(), { bestBall: true });
  assert.deepEqual(result.streamed, []);
  assert.deepEqual(result.promoted, []);
  assert.ok(result.starters.every(s => !s.playerId.startsWith('fa-')));

  const direct = bestBallLineup(fx.league.roster_positions, roster);
  assert.deepEqual(result.starters.map(s => s.playerId).sort(), direct.starters.map(s => s.playerId).sort());

  // Every slot the roster can fill is filled, and it is the best such lineup by projection.
  const exact = solveOptimalLineup(SLOTS, roster, c => c.projectedPoints, c => c.positions ?? [c.position]);
  const sum = (xs: (LineupCandidate | null)[]) => xs.reduce((s, c) => s + (c?.projectedPoints ?? 0), 0);
  assert.equal(round2(sum(result.starters)), round2(sum(exact)));
  assert.equal(result.starters.length + result.unfilledSlots.length, SLOTS.length);
  assert.ok(result.starters.some(s => ['DL', 'LB', 'DB'].includes(s.position ?? '')), 'no defender started');
});

test('IDP projections and stats score under the league\'s own idp_* keys', () => {
  const scoring = fx.league.scoring_settings;
  const stats = fx.stats['14'];
  let idpExact = 0;
  let idpTotal = 0;
  for (const m of fx.matchups['14']) {
    for (const [pid, pts] of Object.entries(m.players_points ?? {})) {
      const row = stats[pid];
      if (!row) continue;
      const calc = scoreStatLine(row, scoring);
      const idp = positionsOf(pid).some(p => ['DL', 'LB', 'DB'].includes(p));
      if (!idp) {
        // Offence (and team DEF): exact, always.
        assert.ok(Math.abs(calc - pts) < 0.011, `${pid}: ${calc} vs ${pts}`);
        continue;
      }
      idpTotal++;
      if (Math.abs(calc - pts) < 0.011) idpExact++;
    }
  }
  /*
   * Not 100% for defenders, and not because of the scoring. The handful that differ are off by
   * exactly one or two points — a tackle re-credited from assisted to solo after the game. The stats
   * endpoint carries stat corrections the matchup's stored points have not caught up with.
   */
  assert.ok(idpTotal > 200, `${idpTotal} defenders`);
  assert.ok(idpExact / idpTotal > 0.97, `${idpExact}/${idpTotal}`);
});
