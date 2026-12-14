/**
 * The cross-league /playoffs and /luck: response shapes and the arithmetic on them.
 *
 * Imports nothing, because the bot loads it at runtime for its text tables.
 */

/** The four rungs every bracket shares (see LadderRow in playoffOdds.ts). */
export type Stages = { playoffs: number; semis: number; final: number; title: number };

export const STAGE_KEYS = ['playoffs', 'semis', 'final', 'title'] as const;

export function emptyStages(): Stages {
  return { playoffs: 0, semis: 0, final: 0, title: 0 };
}

export function addStages(a: Stages, b: Stages): Stages {
  return { playoffs: a.playoffs + b.playoffs, semis: a.semis + b.semis, final: a.final + b.final, title: a.title + b.title };
}

/** What an average team in the league expects: the mean of each rung over every roster. */
export function leagueAverage(ladder: Stages[]): Stages {
  if (ladder.length === 0) return emptyStages();
  const sum = ladder.reduce(addStages, emptyStages());
  const n = ladder.length;
  return { playoffs: sum.playoffs / n, semis: sum.semis / n, final: sum.final / n, title: sum.title / n };
}

export type OverviewSkip = { leagueId: string; name: string; reason: string };

export type PlayoffsOverviewLeague = {
  leagueId: string;
  name: string;
  rosterId: number;
  teamCount: number;
  /** The field size, as the ladder sees it. */
  playoffTeams: number;
  /** `final`: the bracket is decided and these are results, not odds. */
  phase: 'regular' | 'bracket' | 'final';
  /** Regular season: the record, and a clinch or elimination mark when one is proven. */
  record?: string;
  status?: 'in' | 'bye' | 'out' | null;
  /** Playoffs under way: still in the winners bracket. */
  alive?: boolean;
  me: Stages;
  avg: Stages;
};

export type PlayoffsOverview = {
  user: { userId: string; displayName: string };
  season: string;
  /** Best title chance first. */
  leagues: PlayoffsOverviewLeague[];
  skipped: OverviewSkip[];
  /** Expected number of teams at each rung: this manager's, and an average manager's in the same leagues. */
  totals: { me: Stages; avg: Stages };
};

export type LuckOverviewLeague = {
  leagueId: string;
  name: string;
  rosterId: number;
  teamCount: number;
  weeksCounted: number;
  actualWins: number;
  expectedWins: number;
  /** The league's mean wins per team, so the same weeks as this manager's. */
  avgWins: number;
  /** actualWins − expectedWins */
  luck: number;
  /** Place in the league by expected wins, 1 = best. */
  xwRank: number;
};

export type LuckOverview = {
  user: { userId: string; displayName: string };
  season: string;
  /** Luckiest first. */
  leagues: LuckOverviewLeague[];
  skipped: OverviewSkip[];
  totals: { actualWins: number; expectedWins: number; avgWins: number; luck: number };
};
