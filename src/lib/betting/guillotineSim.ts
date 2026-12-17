import type { GuillotineResponse, GuillotineTeam, LadderRow } from '@/lib/betting/playoffOdds';

/**
 * Survival odds for a guillotine / chopped league: every roster posts a score each week, the lowest
 * is eliminated, and the last one standing wins. There is no opponent and no bracket, so the
 * head-to-head season model has nothing to simulate here — this plays out the remaining chops.
 *
 * Pure, so it is testable without Sleeper. guillotineData.ts loads the league and builds the inputs.
 *
 * ## The model, and what it was checked against
 *
 * Each week a roster scores Normal(mean, sd), independently of the others, and the lowest is chopped.
 *
 *  - **This week** is the site's own lineup model: the best available lineup (bestLineupsByRoster, the
 *    same lineups the This Week page prices) through sideDistribution — banked points plus the
 *    remaining starters. Backtested on 🪓 Amazon Chopped 🪓 weeks 1-14 (161 team-weeks, kickoff
 *    projections against actual scores): projection slope 1.02, z-score sd 0.94, so the spread is
 *    used as it is, with no fudge factor.
 *  - **Later weeks** shrink each roster's edge over the field. The same backtest regressed a roster's
 *    score k weeks ahead on this week's projection (both centred on the field): slope 0.39 one week
 *    ahead, 0.21 two, 0.05 three (n 143 / 126 / 110, standard error about 0.2). Byes, injuries and
 *    the dumped rosters every chop puts on waivers move a guillotine field fast. The residual spread
 *    is about 10% wider than this week's (26.4 vs 23.9 points).
 *
 * ## Assumptions, and where they are thin
 *
 *  - Normal, independent scores: the same approximation as choppedRisk.ts and the head-to-head model.
 *  - Exactly one roster goes out per week, every week, until one is left: true of both live formats
 *    measured. A league that chops two at once would need this generalised.
 *  - Waiver pickups from future dumps are not modelled beyond the shrinkage above. A rich FAAB budget
 *    is worth something in this format, and this does not see it.
 *  - Best ball: Sleeper starts the best lineup after the fact, so a best-ball score sits above the
 *    projection of the best lineup before kickoff. That lifts every roster together, so it moves who
 *    finishes lowest far less than it moves the level.
 */

/** Weight on a roster's projected edge over the field k weeks ahead, k = 0, 1, 2, 3+ (see above). */
export const EDGE_PERSISTENCE = [1, 0.39, 0.21, 0.05] as const;

/** How much wider a later week's spread is than this week's model spread (26.4 / 23.9). */
export const LATER_WEEK_SD_FACTOR = 1.1;

/** Simulations per league: the same count as the playoff odds. */
export const GUILLOTINE_SIMS = 20_000;

export type GuillotineTeamInput = {
  rosterId: number;
  /** This week's FINAL score: banked plus what is still to come. */
  now: { mean: number; sd: number };
  /** A full week for this roster's current best lineup, as if before kickoff: the base for later weeks. */
  full: { mean: number; sd: number };
};

export type GuillotineSimInput = {
  /** Alive rosters only. */
  teams: GuillotineTeamInput[];
  sims: number;
  seed: number;
};

export type GuillotineSimResult = {
  rosterId: number;
  /** survive[k] = P(still alive after the k-th remaining chop); the last entry is the title. */
  survive: number[];
  win: number;
};

/** mulberry32: small, fast and seedable, so a run is reproducible (the same generator as seasonSim). */
function rng32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The mean and sd a roster is drawn from k weeks ahead (k = 0 is this week). */
export function weekShape(t: GuillotineTeamInput, fieldMean: number, k: number): { mean: number; sd: number } {
  if (k === 0) return t.now;
  const w = EDGE_PERSISTENCE[Math.min(k, EDGE_PERSISTENCE.length - 1)];
  return { mean: fieldMean + w * (t.full.mean - fieldMean), sd: t.full.sd * LATER_WEEK_SD_FACTOR };
}

/**
 * Play out every remaining chop: alive − 1 of them, this week first. Returns each roster's chance of
 * surviving each chop and of being the last one left.
 */
export function simulateGuillotine(input: GuillotineSimInput): GuillotineSimResult[] {
  const teams = input.teams;
  const n = teams.length;
  const chops = Math.max(0, n - 1);
  if (n === 0) return [];
  if (n === 1) return [{ rosterId: teams[0].rosterId, survive: [], win: 1 }];

  const fieldMean = teams.reduce((s, t) => s + t.full.mean, 0) / n;
  const shapes = Array.from({ length: chops }, (_, k) => teams.map(t => weekShape(t, fieldMean, k)));
  const survived = teams.map(() => new Array<number>(chops).fill(0));
  const wins = new Array<number>(n).fill(0);

  const rand = rng32(input.seed);
  let spare: number | null = null;
  const gauss = (): number => {
    if (spare !== null) { const s = spare; spare = null; return s; }
    let u = 0;
    while (u <= 1e-12) u = rand();
    const v = rand();
    const r = Math.sqrt(-2 * Math.log(u));
    spare = r * Math.sin(2 * Math.PI * v);
    return r * Math.cos(2 * Math.PI * v);
  };

  const alive = new Array<boolean>(n);
  for (let s = 0; s < input.sims; s++) {
    alive.fill(true);
    for (let k = 0; k < chops; k++) {
      let low = -1;
      let lowScore = Infinity;
      const week = shapes[k];
      for (let i = 0; i < n; i++) {
        if (!alive[i]) continue;
        const score = week[i].mean + week[i].sd * gauss();
        if (score < lowScore) { lowScore = score; low = i; }
      }
      alive[low] = false;
      for (let i = 0; i < n; i++) if (alive[i]) survived[i][k]++;
    }
    for (let i = 0; i < n; i++) if (alive[i]) wins[i]++;
  }

  return teams.map((t, i) => ({
    rosterId: t.rosterId,
    survive: survived[i].map(c => c / input.sims),
    win: wins[i] / input.sims,
  }));
}

/**
 * The remaining chop weeks: this one, then one more per roster beyond the last, so the final week is
 * a two-team final.
 */
export function remainingChopWeeks(currentWeek: number, alive: number): number[] {
  return Array.from({ length: Math.max(0, alive - 1) }, (_, k) => currentWeek + k);
}

/**
 * The column labels for the remaining weeks: survive each chop but the last, then WIN, which is
 * surviving the last one.
 */
export function guillotineColumns(weeks: number[]): { week: number; label: string }[] {
  return weeks.map((week, i) => ({ week, label: i === weeks.length - 1 ? 'WIN' : `WK${week}` }));
}

/**
 * One roster's chances on the four rungs every league shares (see LadderRow), so a guillotine league
 * adds up with bracket leagues on the all-leagues card. The rungs are the same "slots ÷ teams":
 *
 *   playoffs = still alive now · semis = among the last four · final = among the last two · title = wins
 *
 * Averages over the league are then alive / n, 4 / n, 2 / n and 1 / n. A rung already reached (alive
 * with four or fewer left, say) is a fact and marked `sure`.
 */
export function guillotineLadderRow(rosterId: number, aliveNow: number, team: { alive: boolean; survive: number[]; win: number }): LadderRow {
  if (!team.alive) {
    return {
      rosterId, playoffs: 0, semis: 0, final: 0, title: 0,
      sure: { playoffs: false, semis: false, final: false, title: false },
    };
  }
  // P(alive when only `left` rosters remain). survive[k] is after the (k + 1)-th chop, leaving
  // aliveNow − k − 1, so `left` remain after chop index aliveNow − left − 1.
  const atLeft = (left: number): number => {
    if (aliveNow <= left) return 1;
    const k = aliveNow - left - 1;
    return team.survive[k] ?? 0;
  };
  return {
    rosterId,
    playoffs: 1,
    semis: atLeft(4),
    final: atLeft(2),
    title: aliveNow === 1 ? 1 : team.win,
    sure: { playoffs: true, semis: aliveNow <= 4, final: aliveNow <= 2, title: aliveNow === 1 },
  };
}

/** A roster as guillotineData loads it, before the simulation. */
export type GuillotineRosterInput = {
  rosterId: number;
  name: string;
  /** The week this roster was chopped, or null while it is alive. */
  choppedWeek: number | null;
  /** The score that chopped it, when Sleeper has it. */
  choppedPoints: number | null;
  /** This week, alive rosters only. */
  now?: { mean: number; sd: number; banked: number };
  full?: { mean: number; sd: number };
};

/**
 * The /playoffs body for a guillotine league: the simulation plus the facts around it. Eliminated
 * rosters are listed too, with zeros, so the ladder's league averages come out as slots over teams.
 */
export function buildGuillotineBody(args: {
  league: { leagueId: string; name: string; season: string };
  currentWeek: number;
  bestBall: boolean;
  rosters: GuillotineRosterInput[];
  sims: number;
  seed: number;
}): GuillotineResponse {
  const alive = args.rosters.filter(r => r.choppedWeek === null && r.now && r.full);
  const weeks = remainingChopWeeks(args.currentWeek, alive.length);
  const sim = simulateGuillotine({
    teams: alive.map(r => ({ rosterId: r.rosterId, now: { mean: r.now!.mean, sd: r.now!.sd }, full: r.full! })),
    sims: args.sims,
    seed: args.seed,
  });
  const byId = new Map(sim.map(s => [s.rosterId, s]));

  const teams: GuillotineTeam[] = args.rosters.map(r => {
    const s = byId.get(r.rosterId);
    const isAlive = s !== undefined;
    return {
      rosterId: r.rosterId,
      name: r.name,
      alive: isAlive,
      choppedWeek: r.choppedWeek,
      choppedPoints: r.choppedPoints,
      projected: isAlive ? r.now!.mean : null,
      banked: isAlive ? r.now!.banked : null,
      survive: isAlive ? s.survive : weeks.map(() => 0),
      sure: weeks.map(() => isAlive && alive.length === 1),
      win: isAlive ? s.win : 0,
    };
  }).sort((a, b) =>
    Number(b.alive) - Number(a.alive)
    || b.win - a.win
    || (b.survive[0] ?? 0) - (a.survive[0] ?? 0)
    || (b.choppedWeek ?? 0) - (a.choppedWeek ?? 0));

  const chopped = args.rosters
    .filter(r => r.choppedWeek !== null)
    .sort((a, b) => (a.choppedWeek ?? 0) - (b.choppedWeek ?? 0))
    .map(r => ({ week: r.choppedWeek as number, name: r.name, points: r.choppedPoints }));

  return {
    phase: 'guillotine',
    league: args.league,
    currentWeek: args.currentWeek,
    lastWeek: weeks.length ? weeks[weeks.length - 1] : args.currentWeek - 1,
    alive: alive.length,
    teamsTotal: args.rosters.length,
    bestBall: args.bestBall,
    sims: args.sims,
    columns: guillotineColumns(weeks),
    teams,
    chopped,
    ladder: teams.map(t => guillotineLadderRow(t.rosterId, alive.length, t)),
  };
}
