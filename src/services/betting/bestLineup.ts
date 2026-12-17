import {
  BENCH_SLOTS,
  SLOT_ELIGIBILITY,
  SLOT_PRIORITY,
  slotAccepts,
  solveOptimalLineup,
} from '@/services/stats/lineupSlots';

/**
 * Assumes each manager will field their best available lineup in the slots that
 * are still changeable.
 *
 * Pricing whoever happens to be slotted right now understates a team, because a
 * manager can still swap anyone whose game has not kicked off. If a projected-18
 * receiver is on the bench and a projected-4 one is starting, the honest
 * expectation is that the good one gets started — so the odds should already
 * reflect it rather than lurching when the swap happens.
 *
 * Three hard rules, matching how Sleeper actually locks:
 *   - A player whose game has started or finished is frozen. He keeps his slot
 *     and his points, and he cannot be moved out or benched.
 *   - Only a player whose own game has not started can be moved into an open
 *     slot. You cannot pull in someone already playing or already done.
 *   - A player with NO game this week (a bye, or no NFL team) never locks. His slot
 *     is open all week, and he cannot fill one, because he cannot score.
 */

/**
 * How much better the waiver tier must be before we assume a manager takes it.
 *
 * ANY slot can be streamed, at any position — a manager who is starting a
 * projected-4 tight end while eight better ones sit unrostered will fix that, and
 * the same is true of a bye-week hole anywhere on the roster. Restricting this to
 * K and DEF (as it once was) modelled the churn habit rather than the decision, and
 * left real, obvious upgrades invisible.
 *
 * But "would take any improvement" is not the behaviour either, so an edge below
 * this is ignored. Measured projection residuals on this data have a standard
 * deviation of 4.25 (low projections) to 5.64 (overall), so a sub-2-point projected
 * edge is well inside the noise: nobody can tell a true 7.8 from a true 6.5 in
 * advance, and assuming they churn for it would add fictional points to every team.
 *
 * The threshold is what keeps this from being inflationary. Measured across Graham's
 * ten teams in week 2: at any-improvement, 13 upgrades and +2.00 points per team; at
 * this threshold, 4 upgrades and +1.53, with eight of the ten teams unchanged at
 * exactly zero. The waiver pool is thin enough that only a neglected roster gains.
 *
 * Contention is handled separately — see `streamsByPosition`. Without it, nine of
 * ten teams would each "stream" the same top defence.
 */
const STREAM_UPGRADE_EDGE = 2;

/**
 * How many of the best remaining waiver options to average when filling a slot
 * from free agency.
 *
 * Naming a single player assumes the manager shares our projection ranking, which
 * they very likely do not — they will pick on matchup, name recognition, or
 * whatever their own app shows. Averaging the top few is the honest expectation:
 * we know roughly what tier they will land in, not which name.
 *
 * It also sidesteps an impossibility the single-pick version had. Nine of Graham's
 * ten teams would each "stream" the same top-projected defence, so the naive fix
 * was to claim players exclusively. Averaging a tier means several teams can share
 * the same expected value without any of them pretending to roster the same guy;
 * depletion is handled by WIDENING the window as more teams need that position —
 * see `streamersByPosition`.
 */
const STREAM_POOL_SIZE = 5;

export type LineupCandidate = {
  playerId: string;
  /** Fantasy position (DB, not CB): what the outcome model and the reader see. */
  position: string | null;
  /**
   * Every fantasy position the player may be slotted at, when that is more than `position` — an
   * edge rusher Sleeper lists as DL/LB fills either. Absent means just `position`.
   */
  positions?: string[];
  projectedPoints: number;
  actualPoints: number;
  /**
   * 'pre' is swappable; 'in' and 'post' are locked. 'unknown' means no game this week — a bye or
   * no team — so the player can neither score nor lock: his slot stays open.
   */
  gameState: 'pre' | 'in' | 'post' | 'unknown';
  remainingMinutes: number;
  /**
   * Extra standard deviation beyond the position model. Set for a streamed slot,
   * where we know the tier but not which player, so the spread across the tier is
   * genuine additional uncertainty.
   */
  extraSd?: number;
  /**
   * Variance added without being scaled by the time left, because it is already conditioned on
   * it. Set for a defence, whose points-allowed bracket is re-projected from the live score.
   */
  extraVariance?: number;
  /**
   * Signed points against the expected REMAINING total, leaving the banked score untouched. Set
   * for a defence whose credited points-allowed bracket is unlikely to survive to the whistle.
   */
  meanAdjustment?: number;
  /** Full-game mean and variance overriding the position shape — see StarterInput.moments. */
  moments?: { mean: number; variance: number };
};

/** A slot filled from waivers, as a tier average rather than a named player. */
export type StreamedSlot = {
  slot: string;
  /** Mean projection of the options considered. */
  projectedPoints: number;
  /** Spread across those options — extra uncertainty about which they take. */
  spread: number;
  /** The options averaged, best first, for showing the reasoning. */
  options: { playerId: string; projectedPoints: number }[];
  /**
   * The rostered player this pickup is assumed to replace, when there was one.
   *
   * Absent means the slot was genuinely empty. The distinction matters to a reader:
   * "we assume you grab a kicker because you have none" and "we assume you drop this
   * tight end for a better one" are different claims, and calling both of them
   * "streamed" made the second look like a bug on a roster that plainly had a defence.
   */
  replaces?: { playerId: string; projectedPoints: number };
};

export type BestLineupResult = {
  /** The lineup to price: locked starters plus the optimal fill of open slots. */
  starters: LineupCandidate[];
  /** Rostered bench players the model assumes get started. */
  promoted: LineupCandidate[];
  /** Slots filled from waivers, as averaged tiers. */
  streamed: StreamedSlot[];
  /** Currently-slotted players the model expects to be benched. */
  demoted: LineupCandidate[];
  /** Slots nobody at all could fill — these genuinely score nothing. */
  unfilledSlots: string[];
  /**
   * Best ball only: who sits in each starting slot, aligned to the league's non-bench slots. The
   * lineup to show, since Sleeper's own lineup is only filled in as games finish.
   */
  seats?: (LineupCandidate | null)[];
};

function eligible(slot: string, candidate: LineupCandidate): boolean {
  return slotAccepts(slot, candidate.positions ?? [candidate.position]);
}

/** What a player is worth to the lineup by the final whistle: banked plus the unplayed share. */
function expectedFinal(c: LineupCandidate): number {
  if (c.gameState === 'post') return c.actualPoints;
  if (c.gameState === 'unknown') return c.actualPoints;
  const projected = c.moments?.mean ?? c.projectedPoints;
  if (c.gameState === 'pre') return projected + (c.meanAdjustment ?? 0);
  const unplayed = Math.min(1, Math.max(0, c.remainingMinutes / 60));
  return c.actualPoints + Math.max(0, projected) * unplayed + (c.meanAdjustment ?? 0);
}

/**
 * The lineup a BEST-BALL league will score: Sleeper picks it, after the fact, from the whole roster.
 *
 * Nothing locks and nobody swaps, so none of the managed-league machinery applies — no bench
 * promotions, no waiver streams, no "the manager will notice" thresholds. Assuming a pickup in a
 * best-ball league would be pricing a decision the format takes away. What is left is one
 * question per roster: which players end up in the optimal lineup? Before the games that is the
 * optimal lineup by projection; as they finish, by points banked plus what is still to come,
 * converging on exactly the lineup Sleeper scores.
 *
 * Exact rather than greedy (see `solveOptimalLineup`), because best-ball rosters are where flexes
 * pile up: on a 300-player roster with eight overlapping flex types, the greedy fill was up to 15
 * points short of Sleeper's own total.
 */
export function bestBallLineup(
  rosterPositions: string[],
  roster: LineupCandidate[],
): BestLineupResult {
  const slots = rosterPositions.filter(s => !BENCH_SLOTS.has(s));
  const seated = solveOptimalLineup(slots, roster, expectedFinal, c => c.positions ?? [c.position]);
  const starters = seated.filter((c): c is LineupCandidate => c !== null);
  return {
    starters,
    promoted: [],
    streamed: [],
    demoted: [],
    unfilledSlots: slots.filter((_, i) => seated[i] === null),
    seats: seated,
  };
}

/**
 * Builds the lineup to price for one side.
 *
 * `rosterPositions` is the league's slot list in order (including bench slots),
 * and `currentStarters` is positionally aligned to its non-bench entries, which
 * is how Sleeper reports a matchup. `freeAgents` is everyone unrostered across
 * the whole league, used to fill slots the roster cannot cover.
 */
export function bestAvailableLineup(
  rosterPositions: string[],
  currentStarters: (LineupCandidate | null)[],
  bench: LineupCandidate[],
  freeAgents: LineupCandidate[] = [],
  /**
   * TOTAL streamed slots at each position across the whole league this week, keyed by
   * position. Read only — this function does not mutate it.
   *
   * Contention widens the window rather than sliding it: N teams needing a defence all
   * average the top N+4 of the board, so each gets the same, lower number as demand
   * rises. The previous version instead advanced a running counter as it went, which
   * made a team's projection depend on the order Sleeper happened to return the
   * matchups — the first side priced averaged board ranks 0-4 and the fourth averaged
   * 3-7, a 1.1-point swing on nothing, and side A of every pair beat side B. Waiver
   * order cannot justify it either: this league is FAAB, so there is no priority list.
   *
   * Because the answer now depends on a league-wide total, the caller has to count
   * demand before it can price — see `resolveStreamDemand`.
   */
  streamersByPosition: Map<string, number> = new Map(),
  /** Sleeper picks a best-ball lineup itself, from the whole roster — see `bestBallLineup`. */
  options: { bestBall?: boolean } = {},
): BestLineupResult {
  if (options.bestBall) {
    const roster = [...currentStarters.filter((c): c is LineupCandidate => c !== null), ...bench];
    return bestBallLineup(rosterPositions, roster);
  }
  const startingSlots = rosterPositions.filter(s => !BENCH_SLOTS.has(s));

  const locked: LineupCandidate[] = [];
  const openSlots: string[] = [];
  const pool: LineupCandidate[] = [];

  startingSlots.forEach((slot, index) => {
    const current = currentStarters[index] ?? null;
    /*
     * Only a game that has STARTED locks a slot. 'unknown' used to lock too, which is wrong in the
     * one case it mostly occurs: a starter on BYE. Sleeper never locks a bye-week player, every
     * manager benches him, but the model left him in the slot at zero all week and never looked at
     * the bench or the wire for it — week 6 had Junebugge priced with four bye-week starters and
     * no replacement QB, at 3% to win.
     */
    if (current && (current.gameState === 'in' || current.gameState === 'post')) {
      locked.push(current);
      return;
    }
    openSlots.push(slot);
    // A bye-week starter is not a candidate for the slot he is vacating, or any other.
    if (current && current.gameState === 'pre') pool.push(current);
  });

  for (const b of bench) {
    if (b.gameState === 'pre') pool.push(b);
  }

  const rosteredPool = [...pool].sort((a, b) => b.projectedPoints - a.projectedPoints);
  const agentPool = freeAgents
    .filter(f => f.gameState === 'pre' && f.projectedPoints > 0)
    .sort((a, b) => b.projectedPoints - a.projectedPoints);

  // Most restrictive slots first, so an elite flex-eligible player isn't burned
  // on a FLEX while a WR slot takes scraps.
  const orderedOpen = [...openSlots].sort(
    (a, b) => SLOT_PRIORITY.indexOf(a) - SLOT_PRIORITY.indexOf(b),
  );

  const chosen: LineupCandidate[] = [];
  const used = new Set<string>();
  const streamed: StreamedSlot[] = [];
  const unfilledSlots: string[] = [];
  /*
   * Waiver options THIS team has already taken, per position.
   *
   * Separate from league-wide demand, and for a different reason: one manager cannot start the
   * same free agent in two slots, so a second pickup at the same position has to start further
   * down the board. This is order-dependent within the lineup, which is fine — slot order here
   * is SLOT_PRIORITY, fixed and deterministic. The cross-team version of this was the bug.
   */
  const takenLocally = new Map<string, number>();

  for (const slot of orderedOpen) {
    const fromRoster = rosteredPool.find(p => !used.has(p.playerId) && eligible(slot, p));

    const slotPositions = SLOT_ELIGIBILITY[slot] ?? [];
    const eligibleAgents = agentPool.filter(p => eligible(slot, p));
    /*
     * One extra option per rival competing for this position, so the tier thins out as
     * demand rises but stays identical for everyone in it. A multi-position slot takes
     * the largest demand across the positions it could draw from.
     */
    const rivals = Math.max(0, ...slotPositions.map(p => streamersByPosition.get(p) ?? 0));
    const mine = Math.max(0, ...slotPositions.map(p => takenLocally.get(p) ?? 0));
    const width = STREAM_POOL_SIZE + Math.max(0, rivals - 1);
    const window = eligibleAgents.slice(mine, mine + width);
    const mean = window.length
      ? window.reduce((s, p) => s + p.projectedPoints, 0) / window.length
      : 0;

    /*
     * Waivers win only by a clear margin. An empty slot is streamed whenever anything
     * is available (scoring it zero would badly understate the team); an occupied one
     * needs the tier to beat the player held by more than the noise floor.
     */
    const useWaivers =
      window.length > 0 && (!fromRoster || mean - fromRoster.projectedPoints > STREAM_UPGRADE_EDGE);

    if (!useWaivers) {
      if (fromRoster) {
        used.add(fromRoster.playerId);
        chosen.push(fromRoster);
      } else {
        unfilledSlots.push(slot);
      }
      continue;
    }

    // Deliberately NOT marking fromRoster used: displaced by a streamer here, he is
    // still available to fill a later slot he is eligible for, and only shows up as
    // demoted if nothing else wants him.
    for (const p of slotPositions) takenLocally.set(p, mine + 1);

    const variance =
      window.reduce((s, p) => s + (p.projectedPoints - mean) ** 2, 0) / window.length;
    const spread = Math.sqrt(variance);

    streamed.push({
      slot,
      projectedPoints: mean,
      spread,
      options: window.map(p => ({ playerId: p.playerId, projectedPoints: p.projectedPoints })),
      ...(fromRoster
        ? {
            replaces: {
              playerId: fromRoster.playerId,
              projectedPoints: fromRoster.projectedPoints,
            },
          }
        : {}),
    });

    // Priced as a synthetic player carrying the tier's mean. `spread` is reported
    // separately so the caller can fold it into variance — we know the tier, not
    // the name, and that extra uncertainty is real.
    // Options priced on their own moments (team defences) carry the tier average of those too:
    // both are linear in the projection, so averaging them is the model at the average.
    const moments = window.every(p => p.moments)
      ? {
          mean: window.reduce((s, p) => s + p.moments!.mean, 0) / window.length,
          variance: window.reduce((s, p) => s + p.moments!.variance, 0) / window.length,
        }
      : undefined;
    chosen.push({
      playerId: `stream:${slot}:${streamed.length - 1}`,
      position: window[0].position,
      projectedPoints: mean,
      actualPoints: 0,
      gameState: 'pre',
      remainingMinutes: window[0].remainingMinutes,
      extraSd: spread,
      ...(moments ? { moments } : {}),
    });
  }

  const benchIds = new Set(bench.map(b => b.playerId));
  const promoted = chosen.filter(p => benchIds.has(p.playerId));
  const demoted = pool.filter(p => !used.has(p.playerId) && !benchIds.has(p.playerId));

  return {
    starters: [...locked, ...chosen],
    promoted,
    streamed,
    demoted,
    unfilledSlots,
  };
}

/** Total streamed slots per position, counting every position a slot could draw from. */
function countDemand(results: { streamed: StreamedSlot[] }[]): Map<string, number> {
  const demand = new Map<string, number>();
  for (const r of results) {
    for (const s of r.streamed) {
      for (const p of SLOT_ELIGIBILITY[s.slot] ?? []) {
        demand.set(p, (demand.get(p) ?? 0) + 1);
      }
    }
  }
  return demand;
}

function sameDemand(a: Map<string, number>, b: Map<string, number>): boolean {
  if (a.size !== b.size) return false;
  for (const [k, v] of a) if (b.get(k) !== v) return false;
  return true;
}

/**
 * Prices every side in a league to a stable view of waiver contention.
 *
 * There is a genuine circularity here: how good a pickup is depends on how many rivals
 * want that position, and whether a team bothers picking up at all depends on how good
 * the pickup is. So this iterates — price everyone assuming no contention, count the
 * demand that produced, re-price against it, repeat until the demand stops moving.
 *
 * `price` must build EVERY side in the league from the demand map it is handed, and must
 * be free of other side effects, because it is called several times.
 *
 * In practice this settles on the second or third pass. The cap exists because it can in
 * principle oscillate — a team that streams only when uncontested adds demand that then
 * removes its own reason to stream. Stopping at the cap keeps the last consistent-enough
 * answer rather than looping; the alternative (order-dependent counters) was worse, since
 * it was never consistent at all.
 */
export function priceWithStreamContention<T extends { streamed: StreamedSlot[] }>(
  price: (demand: Map<string, number>) => T[],
  maxPasses = 4,
): T[] {
  let demand = new Map<string, number>();
  let results = price(demand);
  for (let pass = 0; pass < maxPasses; pass++) {
    const next = countDemand(results);
    if (sameDemand(next, demand)) break;
    demand = next;
    results = price(demand);
  }
  return results;
}
