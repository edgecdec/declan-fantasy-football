/**
 * Roster-slot rules, kept free of any heavy import.
 *
 * Extracted from lineupOptimizer so server-side code can use them. That module
 * imports data/sleeper_players.json at module scope — 22 MB, which is fine in a
 * client bundle that already ships it but not something to parse in the Next
 * server process on a 1.9 GB box.
 */

/** Slots that do not score. */
export const BENCH_SLOTS = new Set(['BN', 'IR', 'TAXI']);

/** Position eligibility per roster slot. */
export const SLOT_ELIGIBILITY: Record<string, string[]> = {
  QB: ['QB'],
  RB: ['RB'],
  WR: ['WR'],
  TE: ['TE'],
  K: ['K'],
  DEF: ['DEF'],
  FLEX: ['RB', 'WR', 'TE'],
  WRRB_FLEX: ['WR', 'RB'],
  REC_FLEX: ['WR', 'TE'],
  SUPER_FLEX: ['QB', 'RB', 'WR', 'TE'],
  IDP_FLEX: ['DL', 'LB', 'DB'],
  DL: ['DL'],
  LB: ['LB'],
  DB: ['DB'],
};

/** Fill most-restrictive slots first so elite flex-eligible players aren't wasted. */
export const SLOT_PRIORITY: string[] = [
  'K', 'DEF', 'QB', 'TE', 'RB', 'WR',
  'DL', 'LB', 'DB',
  'WRRB_FLEX', 'REC_FLEX', 'FLEX', 'SUPER_FLEX', 'IDP_FLEX',
];

/**
 * The fantasy position a raw Sleeper position scores as.
 *
 * Sleeper's `position` for a defender is the football one — CB, DE, OLB, SS — while IDP slots
 * take the fantasy groups DL, LB and DB. Comparing the two directly meant a cornerback could never
 * fill a DB slot, so an IDP league's defensive slots looked empty to every optimiser on the site.
 */
const FANTASY_POSITION_ALIASES: Record<string, string> = {
  DE: 'DL', DT: 'DL', NT: 'DL',
  OLB: 'LB', ILB: 'LB', MLB: 'LB',
  CB: 'DB', S: 'DB', SS: 'DB', FS: 'DB',
};

export function fantasyPosition(position: string | null | undefined): string | null {
  if (!position) return null;
  return FANTASY_POSITION_ALIASES[position] ?? position;
}

/**
 * Every fantasy position a player can be slotted at, primary first.
 *
 * Sleeper's `fantasy_positions` is what its own lineup screen enforces (an edge rusher listed
 * DL/LB fills either), so it wins when present; the football position is the fallback for a
 * record that lacks it.
 */
export function eligiblePositions(
  record: { position?: string | null; fantasy_positions?: string[] | null } | null | undefined,
): string[] {
  if (!record) return [];
  const listed = (record.fantasy_positions ?? [])
    .map(p => fantasyPosition(p))
    .filter((p): p is string => !!p);
  if (listed.length) return [...new Set(listed)];
  const own = fantasyPosition(record.position);
  return own ? [own] : [];
}

/** Whether a player with these positions may start in `slot`. Unknown slot types take only their own name. */
export function slotAccepts(slot: string, positions: readonly (string | null)[]): boolean {
  const allowed = SLOT_ELIGIBILITY[slot] ?? [slot];
  return positions.some(p => p !== null && allowed.includes(p));
}

/**
 * The highest-scoring legal lineup: which candidate goes in each starting slot.
 *
 * Exact, not greedy. Filling slots in a fixed priority order (the old approach) is right for a
 * standard roster and quietly wrong once flexes overlap — measured on a best-ball league with
 * twenty each of FLEX, WRRB_FLEX, REC_FLEX and SUPER_FLEX, it came out up to 15 points under the
 * lineup Sleeper itself scored.
 *
 * The sets of players that can all be seated at once form a transversal matroid, so taking
 * players best-first and keeping each one that can still be seated — reshuffling earlier picks
 * between slot types if need be — is provably optimal. The reshuffle is a breadth-first search
 * over slot TYPES (a dozen or so), not over slots, so a 300-player roster with 280 slots is a few
 * hundred thousand steps: no permutations, nothing that grows factorially.
 *
 * Every slot that CAN be filled is filled, even by a negative score, because that is what Sleeper
 * does: its best-ball lineups start a defence at -3 rather than leave the DEF slot empty (seen in
 * this repo's best-ball fixture). Since the greedy keeps every candidate that still fits, the
 * result is the best lineup among the fullest ones, which matches Sleeper's totals to the cent.
 *
 * Returns one entry per element of `slots`, aligned to it, null where nobody can play.
 */
export function solveOptimalLineup<T>(
  slots: readonly string[],
  candidates: readonly T[],
  value: (c: T) => number,
  positionsOf: (c: T) => readonly (string | null)[],
): (T | null)[] {
  const capacity = new Map<string, number>();
  for (const s of slots) capacity.set(s, (capacity.get(s) ?? 0) + 1);
  const types = [...capacity.keys()];

  const values = candidates.map(c => value(c));
  const eligibleTypes = candidates.map(c => {
    const positions = positionsOf(c);
    return types.filter(t => slotAccepts(t, positions));
  });
  const seated = new Map<string, number[]>(types.map(t => [t, []]));

  // Best first; ties keep input order, so the answer is deterministic.
  const order = candidates.map((_, i) => i).sort((a, b) => values[b] - values[a] || a - b);

  for (const idx of order) {
    if (Number.isNaN(values[idx])) continue;
    if (!eligibleTypes[idx].length) continue;

    // Breadth-first over slot types, from the types this candidate could take.
    const via = new Map<string, { from: string | null; mover: number }>();
    const queue: string[] = [];
    for (const t of eligibleTypes[idx]) {
      via.set(t, { from: null, mover: idx });
      queue.push(t);
    }
    let open: string | null = null;
    for (let head = 0; head < queue.length; head++) {
      const t = queue[head];
      if (seated.get(t)!.length < capacity.get(t)!) {
        open = t;
        break;
      }
      for (const q of seated.get(t)!) {
        for (const next of eligibleTypes[q]) {
          if (via.has(next)) continue;
          via.set(next, { from: t, mover: q });
          queue.push(next);
        }
      }
    }
    if (open === null) continue;

    // Walk the chain back: each mover steps into the type it was reached through.
    for (let t: string | null = open; t !== null; ) {
      const step: { from: string | null; mover: number } = via.get(t)!;
      const { from, mover } = step;
      if (from !== null) {
        const list = seated.get(from)!;
        list.splice(list.indexOf(mover), 1);
      }
      seated.get(t)!.push(mover);
      t = from;
    }
  }

  // Lay each type's players into that type's slots in roster order, best first.
  const queues = new Map(
    [...seated].map(([t, list]) => [t, [...list].sort((a, b) => values[b] - values[a] || a - b)]),
  );
  return slots.map(s => {
    const next = queues.get(s)!.shift();
    return next === undefined ? null : candidates[next];
  });
}

/**
 * How a roster slot is written for a reader.
 *
 * Sleeper's own names are machine-shaped — `SUPER_FLEX`, `REC_FLEX` — and showing them raw makes a
 * message like "Empty SUPER_FLEX slot" read as a bug. Anything not listed falls back to swapping
 * underscores for spaces, so a slot type Sleeper adds later degrades to something legible rather
 * than to `undefined`.
 */
const SLOT_LABELS: Record<string, string> = {
  QB: 'QB',
  RB: 'RB',
  WR: 'WR',
  TE: 'TE',
  K: 'K',
  DEF: 'DEF',
  FLEX: 'FLEX',
  REC_FLEX: 'REC FLEX',
  WRRB_FLEX: 'WR/RB FLEX',
  SUPER_FLEX: 'SUPERFLEX',
  IDP_FLEX: 'IDP FLEX',
  DL: 'DL',
  LB: 'LB',
  DB: 'DB',
};

export function slotLabel(slot: string): string {
  return SLOT_LABELS[slot] ?? slot.replace(/_/g, ' ');
}

/**
 * The scoring slots of a roster, in the order Sleeper reports starters in.
 *
 * This alignment is the whole point: a roster's `starters` and `starters_points` arrays are
 * positionally aligned to the NON-BENCH entries of `roster_positions`, so index 3 of `starters` is
 * whatever slot index 3 of this list names. Filtering bench slots out is therefore not cosmetic —
 * without it every label after the first bench entry would name the wrong slot.
 */
export function startingSlots(rosterPositions: string[] | null | undefined): string[] {
  return (rosterPositions ?? []).filter(slot => !BENCH_SLOTS.has(slot));
}

/**
 * The label for the starter at `index`, or null when the roster shape cannot explain it.
 *
 * Null rather than a guess: a league whose `roster_positions` is missing or shorter than its
 * starters array would otherwise get a confidently wrong slot name, which is worse than saying
 * nothing.
 */
export function starterSlotLabel(
  rosterPositions: string[] | null | undefined,
  index: number,
): string | null {
  const slots = startingSlots(rosterPositions);
  const slot = slots[index];
  return slot ? slotLabel(slot) : null;
}
