import { TEAM_WEEK_SD, makeRng } from '@/lib/betting/seasonSim';
import type { LadderRow } from '@/lib/betting/playoffOdds';

/**
 * Live playoff odds: the rest of a league's real winners bracket, played out from where it stands.
 *
 * Sleeper's rules, as measured on completed brackets with probe scripts kept outside the repo
 * (every one of 20 decided matches across four leagues reproduced):
 *
 *  - `playoff_round_type` is how long a round lasts: 0 one week, 1 one week but a two-week final,
 *    2 two weeks every round. A round's score is the sum of its weeks.
 *  - `playoff_seed_type` is whether the bracket re-seeds: 0 a fixed bracket (seed 1 meets the winner
 *    of 4v5, seed 2 the winner of 3v6, confirmed by 13 brackets with a seed-6 upset); 1 re-seeds
 *    after each round, the best remaining seed meeting the worst (Forever League 2024: seeds 4 and 6
 *    won round one, and seed 1 drew 6). A re-seeding bracket leaves the bye teams' round-two slot
 *    empty, with no `t2_from`, until round one is decided — which is how the opponent is inferred.
 *
 * Only the winners path counts (matches with no `p`, or `p` = 1); consolation and third-place games
 * are ignored. Team strength is the season model's own per-week mean (effectiveWeekMean) and weekly
 * spread, so a team is exactly as good here as it was in the regular-season odds.
 */

export type BracketFrom = { w?: number; l?: number };

export type BracketMatch = {
  r: number;
  m: number;
  t1: number | null;
  t2: number | null;
  w: number | null;
  l: number | null;
  t1_from?: BracketFrom | null;
  t2_from?: BracketFrom | null;
  p?: number | null;
};

/** The championship path: the winners bracket without its placement games. */
export function winnersPath(bracket: BracketMatch[]): BracketMatch[] {
  /*
   * A placement game is marked by `p` (3rd, 5th place) — but not always: an eight-team bracket's
   * 5th–8th-place semis carry no `p` and are told apart only by being fed LOSERS (`t1_from: {l}`).
   * Keeping those put every quarterfinal loser "in round two", which is how an eight-team league
   * read >99% to reach the semis while its quarterfinal was still being played.
   */
  const placement = (m: BracketMatch) =>
    (m.p !== undefined && m.p !== null && m.p !== 1) || m.t1_from?.l !== undefined || m.t2_from?.l !== undefined;
  const games = bracket.filter(m => !placement(m));
  const rounds = Math.max(0, ...games.map(m => m.r));
  const final = games.find(m => m.p === 1) ?? (games.filter(m => m.r === rounds).length === 1 ? games.find(m => m.r === rounds) : undefined);
  if (!final) return games;

  // The championship path is what feeds the final through winners: walk back from it.
  const byId = new Map(games.map(m => [m.m, m]));
  const keep = new Set<number>([final.m]);
  const queue = [final];
  while (queue.length) {
    const m = queue.pop()!;
    for (const f of [m.t1_from, m.t2_from]) {
      const prev = f?.w !== undefined ? byId.get(f.w) : undefined;
      if (prev && !keep.has(prev.m)) { keep.add(prev.m); queue.push(prev); }
    }
  }
  // A re-seeding bracket names no `from` into round two, so its earlier rounds join the path as-is.
  const earliest = Math.min(...games.filter(m => keep.has(m.m)).map(m => m.r));
  return games.filter(m => keep.has(m.m) || m.r < earliest);
}

/** Weeks of each round, from the first playoff week and `playoff_round_type`. */
export function roundWeeks(start: number, roundType: number, rounds: number): number[][] {
  const out: number[][] = [];
  let week = start;
  for (let r = 1; r <= rounds; r++) {
    const len = roundType === 2 || (roundType === 1 && r === rounds) ? 2 : 1;
    out.push(Array.from({ length: len }, (_, i) => week + i));
    week += len;
  }
  return out;
}

/** "two-week rounds" / "one-week rounds, two-week final" / "one-week rounds". */
export function roundLengthText(roundType: number): string {
  if (roundType === 2) return 'two-week rounds';
  if (roundType === 1) return 'one-week rounds, two-week final';
  return 'one-week rounds';
}

/** A round's name from the end: Final, Semis, Quarters, then plain numbers. */
export function roundName(r: number, rounds: number): string {
  const fromEnd = rounds - r;
  if (fromEnd === 0) return 'FINAL';
  if (fromEnd === 1) return 'SEMIS';
  if (fromEnd === 2) return 'QUARTERS';
  return `ROUND ${r}`;
}

export type LiveWeekScore = { banked: number; remainingMean: number; remainingSd: number };

export type BracketSimInput = {
  bracket: BracketMatch[];
  /** Seed by roster: 1 is the best. */
  seeds: Map<number, number>;
  reseed: boolean;
  /** roundWeeks(...) for this league. */
  weeks: number[][];
  currentWeek: number;
  /** Points by `${week}:${rosterId}` for weeks that are over. */
  actual: Map<string, number>;
  /** The week in progress, from the read-only matchup model. */
  live: Map<number, LiveWeekScore>;
  /** Per-week mean for each team, from the season model. */
  means: Map<number, number>;
  /**
   * P(a beats b) in the CURRENT round, from the round model (playoffRound.ts: every week of the
   * round, settled, live and to come), or null to simulate that match from `actual`/`live`. A match
   * it prices is decided at exactly that probability, and reaching the next round (or the title, in
   * a final) is reported as that probability rather than a simulated estimate of it — so /matchup,
   * which prints the same function's answer, and /playoffs cannot differ in the last digit.
   */
  roundOdds?: (a: number, b: number) => number | null;
  sims: number;
  seed?: number;
};

export type BracketTeamOdds = {
  rosterId: number;
  /** reach[r - 1] = P(alive in round r). */
  reach: number[];
  title: number;
};

export type BracketSimResult = {
  rounds: number;
  /** The first round with an undecided match; rounds + 1 once there is a champion. */
  currentRound: number;
  champion: number | null;
  teams: BracketTeamOdds[];
};

/** Bracket order for `b` slots by seed (8 → 1,8,4,5,2,7,3,6), for fixed-bracket inference. */
function bracketOrder(b: number): number[] {
  let order = [1];
  while (order.length < b) {
    const size = order.length * 2;
    order = order.flatMap(s => [s, size + 1 - s]);
  }
  return order;
}

/** The round in play, and the champion if the final is decided. */
export function bracketState(bracket: BracketMatch[]): { rounds: number; currentRound: number; champion: number | null } {
  const path = winnersPath(bracket);
  const rounds = Math.max(0, ...path.map(m => m.r));
  const open = path.filter(m => m.w === null || m.w === undefined);
  const final = path.filter(m => m.r === rounds);
  const champion = open.length === 0 && final.length === 1 ? final[0].w : null;
  return { rounds, currentRound: open.length ? Math.min(...open.map(m => m.r)) : rounds + 1, champion };
}

export function simulateBracketLive(input: BracketSimInput): BracketSimResult {
  const path = winnersPath(input.bracket).sort((a, b) => a.r - b.r || a.m - b.m);
  const { rounds, currentRound, champion } = bracketState(path);
  const rng = makeRng(input.seed ?? 1);
  const normal = () => {
    let u = 0;
    let v = 0;
    while (u === 0) u = rng();
    while (v === 0) v = rng();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  };
  const seedOf = (id: number) => input.seeds.get(id) ?? 99;

  const teams = new Set<number>();
  for (const m of path) for (const t of [m.t1, m.t2, m.w, m.l]) if (t !== null && t !== undefined) teams.add(t);
  // The field is the teams the bracket names, not the league: 6 of 12 make a bracket of 8 slots.
  const size = (() => { let b = 1; while (b < teams.size) b *= 2; return b; })();
  const order = bracketOrder(size);
  const reach = new Map<number, number[]>([...teams].map(t => [t, new Array<number>(rounds).fill(0)]));
  const titles = new Map<number, number>([...teams].map(t => [t, 0]));

  const exact = (a: number, b: number): number | null => input.roundOdds?.(a, b) ?? null;
  const exactByMatch = new Map<number, { a: number; b: number; p: number }>();

  /** One team's score for a whole round: banked weeks, the live week, and draws for the rest. */
  const roundScore = (id: number, r: number): number => {
    let total = 0;
    for (const wk of input.weeks[r - 1] ?? []) {
      const done = input.actual.get(`${wk}:${id}`);
      if (wk < input.currentWeek && done !== undefined) total += done;
      else if (wk === input.currentWeek && input.live.has(id)) {
        const l = input.live.get(id)!;
        total += l.banked + l.remainingMean + normal() * l.remainingSd;
      } else {
        total += (input.means.get(id) ?? 0) + normal() * TEAM_WEEK_SD;
      }
    }
    return total;
  };

  for (let s = 0; s < input.sims; s++) {
    const won = new Map<number, number>();
    const lost = new Map<number, number>();
    for (let r = 1; r <= rounds; r++) {
      const inRound = path.filter(m => m.r === r);
      const slots = fillSlots(path, r, won, lost, seedOf, input.reseed, order, false);

      inRound.forEach((m, i) => {
        const [a, b] = slots[i];
        for (const t of [a, b]) if (t !== null && reach.has(t)) reach.get(t)![r - 1]++;
        let w: number | null;
        let l: number | null;
        if (m.w !== null && m.w !== undefined) {
          w = m.w;
          l = m.l ?? (w === a ? b : a);
        } else if (a !== null && b !== null && r === currentRound && exact(a, b) !== null) {
          // The round in play, at the round model's probability.
          let hit = exactByMatch.get(m.m);
          if (!hit || hit.a !== a || hit.b !== b) {
            hit = { a, b, p: exact(a, b)! };
            exactByMatch.set(m.m, hit);
          }
          [w, l] = rng() < hit.p ? [a, b] : [b, a];
        } else if (a !== null && b !== null) {
          // A tie on points goes to the better seed.
          const sa = roundScore(a, r);
          const sb = roundScore(b, r);
          [w, l] = sa > sb || (sa === sb && seedOf(a) < seedOf(b)) ? [a, b] : [b, a];
        } else {
          w = a ?? b;
          l = null;
        }
        if (w !== null) won.set(m.m, w);
        if (l !== null) lost.set(m.m, l);
        if (r === rounds && w !== null) titles.set(w, (titles.get(w) ?? 0) + 1);
      });
    }
  }

  const out = [...teams].map(id => ({
    rosterId: id,
    reach: reach.get(id)!.map(c => c / input.sims),
    title: (titles.get(id) ?? 0) / input.sims,
  }));
  /*
   * The current round's matches are known exactly, so report them exactly: winning one is reaching
   * the next round, or the title when it is the final. The simulation only estimates that number
   * (to about ±0.35 points at 20,000 sims), and an estimate would let the round's own odds and these
   * differ in the last digit shown.
   */
  for (const { a, b, p } of exactByMatch.values()) {
    for (const [id, q] of [[a, p], [b, 1 - p]] as const) {
      const t = out.find(x => x.rosterId === id);
      if (!t) continue;
      if (currentRound < rounds) t.reach[currentRound] = q;
      else t.title = q;
    }
  }
  return { rounds, currentRound, champion, teams: out };
}

/**
 * Who sits in each of round r's matches, given the winners and losers decided so far.
 *
 * Slots come from the bracket's named teams, then its `from` links, then — for the bye teams'
 * empty slots, which carry no `from` — from last round's winners by the league's rule: re-seeding
 * sends the best remaining seed to the worst survivor; a fixed bracket sends a seed to the winner
 * of the pair beside its own. `strict` is for certainty rather than simulation: it fills an empty
 * slot only when the answer cannot change (every match it depends on decided), never with a guess.
 */
function fillSlots(
  path: BracketMatch[],
  r: number,
  won: Map<number, number>,
  lost: Map<number, number>,
  seedOf: (id: number) => number,
  reseed: boolean,
  order: number[],
  strict: boolean,
): (number | null)[][] {
  const fromSlot = (f: BracketFrom | null | undefined) =>
    f?.w !== undefined ? won.get(f.w) ?? null : f?.l !== undefined ? lost.get(f.l) ?? null : null;
  const inRound = path.filter(m => m.r === r);
  const slots = inRound.map(m => [m.t1 ?? fromSlot(m.t1_from), m.t2 ?? fromSlot(m.t2_from)] as (number | null)[]);

  const prev = path.filter(m => m.r === r - 1);
  if (strict && prev.some(m => !won.has(m.m))) return slots;
  const placed = new Set(slots.flat().filter((t): t is number => t !== null));
  const pool = prev.map(m => won.get(m.m)).filter((t): t is number => t !== undefined && !placed.has(t));
  if (reseed) {
    // Best remaining seed meets the worst: open matches by their known team's seed, best first.
    const open = inRound.map((_, i) => i).filter(i => slots[i].some(t => t === null))
      .sort((a, b) => seedOf(slots[a].find(t => t !== null) ?? 0) - seedOf(slots[b].find(t => t !== null) ?? 0));
    const worstFirst = [...pool].sort((a, b) => seedOf(b) - seedOf(a));
    for (const i of open) {
      const k = slots[i].indexOf(null);
      if (k >= 0 && worstFirst.length) slots[i][k] = worstFirst.shift()!;
    }
  } else {
    // Fixed bracket: the winner of the round-one pair beside this seed's own pair.
    for (const sl of slots) {
      const k = sl.indexOf(null);
      const known = sl.find(t => t !== null);
      if (k < 0 || known === undefined || known === null) continue;
      const pos = order.indexOf(seedOf(known));
      const partner = pos >= 0 ? (Math.floor(pos / 2) ^ 1) : -1;
      const want = partner >= 0 ? new Set([order[partner * 2], order[partner * 2 + 1]]) : new Set<number>();
      const hit = pool.find(t => want.has(seedOf(t))) ?? (strict ? undefined : pool[0]);
      if (hit !== undefined) { sl[k] = hit; pool.splice(pool.indexOf(hit), 1); }
    }
  }
  return slots;
}

/**
 * The teams CERTAIN to be in each round: named by the bracket, or placed there by matches already
 * decided. `known.get(r)` holds a team that has reached round r (or has a bye into it) whatever
 * happens next — which is what a card may print as an exact 100 rather than a simulated ">99".
 */
export function knownRounds(
  bracket: BracketMatch[],
  seeds: Map<number, number>,
  reseed: boolean,
): Map<number, Set<number>> {
  const path = winnersPath(bracket).sort((a, b) => a.r - b.r || a.m - b.m);
  const rounds = Math.max(0, ...path.map(m => m.r));
  const field = new Set<number>();
  for (const m of path) for (const t of [m.t1, m.t2, m.w, m.l]) if (t !== null && t !== undefined) field.add(t);
  let size = 1;
  while (size < field.size) size *= 2;
  const order = bracketOrder(size);
  const seedOf = (id: number) => seeds.get(id) ?? 99;

  const won = new Map<number, number>();
  const lost = new Map<number, number>();
  const known = new Map<number, Set<number>>();
  for (let r = 1; r <= rounds; r++) {
    const inRound = path.filter(m => m.r === r);
    const slots = fillSlots(path, r, won, lost, seedOf, reseed, order, true);
    known.set(r, new Set(slots.flat().filter((t): t is number => t !== null)));
    inRound.forEach(m => {
      if (m.w === null || m.w === undefined) return;
      won.set(m.m, m.w);
      if (m.l !== null && m.l !== undefined) lost.set(m.m, m.l);
    });
  }
  return known;
}

/**
 * Whether the bracket is a real elimination bracket: every named slot fed by a decided match holds
 * that match's winner (or loser). A guillotine league's "bracket" rewrites its slots (keeping
 * `t1_original`) so that they contradict their own `from` links; simulating that would be nonsense.
 */
export function bracketConsistent(bracket: BracketMatch[]): boolean {
  const byId = new Map(bracket.map(m => [m.m, m]));
  const fed = (f: BracketFrom | null | undefined): number | null | undefined => {
    const src = f?.w !== undefined ? byId.get(f.w) : f?.l !== undefined ? byId.get(f.l) : undefined;
    if (!src || src.w === null || src.w === undefined) return undefined;
    return f?.w !== undefined ? src.w : src.l;
  };
  return bracket.every(m => {
    for (const [slot, from] of [[m.t1, m.t1_from], [m.t2, m.t2_from]] as const) {
      const want = fed(from);
      if (slot !== null && slot !== undefined && want !== undefined && want !== null && want !== slot) return false;
    }
    return true;
  });
}

/** Each decided match on the winners path, with the round's summed points, in bracket order. */
export function decidedResults(
  bracket: BracketMatch[],
  weeks: number[][],
  actual: Map<string, number>,
): { round: number; winner: number; loser: number; winnerPoints: number | null; loserPoints: number | null }[] {
  const sum = (id: number, r: number) => {
    const pts = (weeks[r - 1] ?? []).map(wk => actual.get(`${wk}:${id}`));
    return pts.every(p => p !== undefined) ? pts.reduce((a, b) => a! + b!, 0)! : null;
  };
  return winnersPath(bracket)
    .filter(m => m.w !== null && m.w !== undefined && m.l !== null && m.l !== undefined)
    .sort((a, b) => a.r - b.r || a.m - b.m)
    .map(m => ({ round: m.r, winner: m.w!, loser: m.l!, winnerPoints: sum(m.w!, m.r), loserPoints: sum(m.l!, m.r) }));
}

/**
 * The four-rung ladder (see LadderRow) from per-round reach, where `reach[r - 1]` is P(alive at the
 * start of round r). The semis are round `rounds - 1` and the final round `rounds`; a bracket too
 * small to have one of them falls back to `playoffs`, since reaching it is the same event.
 *
 * Works for both phases: the regular-season sim's `roundProbs` and the live bracket's `reach` share
 * this indexing.
 */
export function ladderFromReach(
  rosterId: number,
  playoffs: number,
  reach: number[],
  rounds: number,
  title: number,
  sure?: { playoffs?: boolean; rounds?: Set<number>; title?: boolean },
): LadderRow {
  const at = (r: number) => (r >= 1 ? reach[r - 1] ?? 0 : playoffs);
  // Certainty follows the same fallback as the values: a field too small for a semifinal reads the
  // playoffs rung, so it is certain exactly when the playoffs are.
  const sureAt = (r: number) => (r >= 1 ? sure?.rounds?.has(r) === true : sure?.playoffs === true);
  const flags = {
    playoffs: sure?.playoffs === true,
    semis: sureAt(rounds - 1),
    final: sureAt(rounds),
    title: sure?.title === true,
  };
  const row: LadderRow = { rosterId, playoffs, semis: at(rounds - 1), final: at(rounds), title };
  return Object.values(flags).some(Boolean) ? { ...row, sure: flags } : row;
}

/**
 * The ladder once the bracket is decided, read straight off it: in the playoffs if the bracket
 * names the team, at a round if it played in one, champion if it won the last. Rosters the bracket
 * never names get zeros, so the league average still works out to slots over teams.
 */
export function finishedLadder(bracket: BracketMatch[], rosterIds: number[]): LadderRow[] {
  const path = winnersPath(bracket);
  const { rounds, champion } = bracketState(path);
  const field = new Set<number>();
  for (const m of path) for (const t of [m.t1, m.t2, m.w, m.l]) if (t !== null && t !== undefined) field.add(t);
  return rosterIds.map(id => {
    const inRounds = new Set(Array.from({ length: rounds }, (_, i) => i + 1)
      .filter(r => path.some(m => m.r === r && (m.t1 === id || m.t2 === id))));
    const reach = Array.from({ length: rounds }, (_, i) => (inRounds.has(i + 1) ? 1 : 0));
    // A decided bracket is all fact: every rung is certain, reached or not.
    return ladderFromReach(id, field.has(id) ? 1 : 0, reach, rounds, champion === id ? 1 : 0,
      { playoffs: field.has(id), rounds: inRounds, title: champion === id });
  });
}
