import { pctText } from '@/lib/betting/playoffOdds';

/**
 * The cross-league /playoffs and /luck: response shapes and the arithmetic on them.
 *
 * Imports only playoffOdds (itself import-free), because the bot loads this at runtime for its
 * text tables.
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
  /** `final`: the bracket is decided and these are results, not odds. `guillotine`: chops still to come. */
  phase: 'regular' | 'bracket' | 'final' | 'guillotine';
  /** Regular season: the record, and a clinch or elimination mark when one is proven. */
  record?: string;
  status?: 'in' | 'bye' | 'out' | null;
  /** Playoffs under way: still in the winners bracket. Guillotine: not chopped yet. */
  alive?: boolean;
  /** Guillotine: rosters still alive, the week this manager was chopped, and the chance of surviving each chop left. */
  left?: number;
  choppedWeek?: number | null;
  survival?: { label: string; p: number }[];
  /** Rungs this manager has already reached or is guaranteed (a bye): facts, printed as 100. */
  sure?: Partial<Record<keyof Stages, boolean>>;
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

/**
 * Whether a league's chance at one rung is a fact rather than a simulation: a decided bracket, a
 * round already reached or guaranteed by a bye (the ladder's `sure`), a team knocked out, or a
 * clinch or elimination proven from wins. Only then may a card print 0 or 100; otherwise an extreme stays `<1` / `>99`.
 */
export function stageProven(l: PlayoffsOverviewLeague, key: keyof Stages): 'yes' | 'no' | null {
  const p = l.me[key];
  // Reached already, or through on a bye: certain, whatever the simulation rounds to.
  if (l.sure?.[key] && p >= 1) return 'yes';
  // A guillotine league is "under way" from week one, so it is decided the same way a live bracket is.
  const underWay = l.phase === 'bracket' || l.phase === 'guillotine';
  const decided = l.phase === 'final' || (underWay && (key === 'playoffs' || l.alive === false));
  if (decided && (p >= 1 || p <= 0)) return p >= 1 ? 'yes' : 'no';
  if (l.phase === 'regular' && l.status === 'out') return 'no';
  if (l.phase === 'regular' && key === 'playoffs' && (l.status === 'in' || l.status === 'bye')) return 'yes';
  return null;
}

/** A league's chance at one rung in whole percent, as both the card and the text table print it. */
export function stageCell(l: PlayoffsOverviewLeague, key: keyof Stages): string {
  return pctText(l.me[key], stageProven(l, key));
}
