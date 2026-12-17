/**
 * The shapes /history passes between the site and the bot. Import-free on purpose: the bot
 * type-imports these, and a runtime import here would drag site modules into the bot's build.
 */

/**
 * A game in a league's history, between two managers keyed by Sleeper user id. A `forfeit` is a
 * game one side scored 0 in: an empty or abandoned roster, a team already chopped in a guillotine
 * run by hand, or a result the commissioner forced (a 999–0). Sleeper's standings count it; a
 * rivalry does not, because nobody played.
 */
export type HistoryKind = 'regular' | 'playoff' | 'placement' | 'consolation' | 'forfeit';

export type HistoryGame = {
  season: string;
  /** The first week of the game; a two-week playoff round is one game. */
  week: number;
  weeks: number;
  kind: HistoryKind;
  /** "wk4" for the regular season, otherwise the round: "final", "semifinal", "3rd-place game"… */
  label: string;
  a: string;
  b: string;
  pa: number;
  pb: number;
  /** Null for a tie. */
  winner: string | null;
  /** The league's name, set only when several leagues' games are pooled (the cross-league views). */
  league?: string;
};

export type Record3 = { w: number; l: number; t: number };

export type HistoryPerson = { userId: string; name: string; avatar: string | null };

/** One manager's line in one season, from Sleeper's roster settings. */
export type HistorySeasonRow = {
  owner: string;
  rosterId: number;
  /** Sleeper's record: in a median league it includes the games against the median. */
  record: Record3;
  pf: number;
  /** Regular-season standing, by record then points for. */
  place: number;
  /** Where the bracket finished them (1 = champion), when a placement game decided it. */
  finish: number | null;
  /** In the winners bracket. Null when the season has no bracket yet. */
  playoffs: boolean | null;
  /** Guillotine: the week they were chopped. */
  chopped: number | null;
};

export type HistorySeason = {
  season: string;
  leagueId: string;
  name: string;
  guillotine: boolean;
  /** Each week also scores a game against the league median (`league_average_match`). */
  median: boolean;
  complete: boolean;
  champion: string | null;
  runnerUp: string | null;
  rows: HistorySeasonRow[];
};

/** Everything /history knows about a league: every season, oldest first, and every finished game. */
export type LeagueHistoryData = {
  leagueId: string;
  name: string;
  seasons: HistorySeason[];
  /** Completed games only, oldest first. */
  games: HistoryGame[];
  /** Latest display name and avatar for every manager who ever had a team. */
  people: Record<string, HistoryPerson>;
  /** Every name a manager has gone by, lower-cased, for matching a typed opponent. */
  aliases: Record<string, string[]>;
};

/** A game from one manager's side. */
export type GameRef = {
  season: string;
  label: string;
  kind: HistoryKind;
  weeks: number;
  us: number;
  them: number;
  result: 'W' | 'L' | 'T';
  opponent: string;
  league?: string;
};

export type HistoryMeta = {
  leagueId: string;
  leagueName: string;
  seasons: number;
  first: string;
  last: string;
  /** Consolation and placement games left out of the head-to-head numbers. */
  excluded: number;
  /** Games one side scored 0 in, also left out. */
  forfeits: number;
  /** Seasons that also played the median, whose median games are not head-to-head. */
  medianSeasons: string[];
  /** Seasons with no head-to-head at all. */
  guillotineSeasons: string[];
};

export type MatrixManager = HistoryPerson & {
  titles: number;
  /** Head-to-head, regular season and playoffs: the row's cells summed. */
  record: Record3;
  pct: number;
  seasons: number;
};

/** The whole league: every manager against every other. */
export type MatrixView = {
  view: 'matrix';
  meta: HistoryMeta;
  who: HistoryPerson | null;
  /** Sorted by head-to-head win %. */
  managers: MatrixManager[];
  /** cells[i][j]: manager i's record against manager j; null on the diagonal or if they never met. */
  cells: (Record3 | null)[][];
};

export type RivalryView = {
  view: 'rivalry';
  meta: HistoryMeta;
  who: HistoryPerson;
  opponent: HistoryPerson;
  all: Record3;
  regular: Record3;
  playoffs: Record3;
  /** Consolation and placement meetings, which are not in `all`. */
  side: Record3;
  pf: number;
  pa: number;
  /** Points per meeting, rounded once here so the card and the text cannot disagree. */
  perGameFor: number;
  perGameAgainst: number;
  streak: string;
  longestWin: number;
  longestLoss: number;
  biggestWin: GameRef | null;
  worstLoss: GameRef | null;
  closest: GameRef | null;
  playoffGames: GameRef[];
  bySeason: { season: string; record: Record3 }[];
  /** Every meeting, oldest first, for the margin chart and the form. */
  games: GameRef[];
};

export type ChampionRow = {
  season: string;
  guillotine: boolean;
  complete: boolean;
  champion: HistoryPerson | null;
  runnerUp: HistoryPerson | null;
  topSeed: (HistoryPerson & { record: Record3 }) | null;
  /** The caller's season, when they had a team. */
  you: { place: number; record: Record3; finish: number | null; chopped: number | null } | null;
};

export type ScoreRecord = { person: HistoryPerson; points: number; opponent: HistoryPerson; season: string; label: string };
export type GameRecord = { winner: HistoryPerson; loser: HistoryPerson; won: number; lost: number; season: string; label: string };

export type LeagueRecords = {
  highScore: ScoreRecord | null;
  lowScore: ScoreRecord | null;
  blowout: GameRecord | null;
  closest: GameRecord | null;
  winStreak: { person: HistoryPerson; n: number; from: string; to: string } | null;
  bestSeason: { person: HistoryPerson; season: string; record: Record3; median: boolean } | null;
  bestScoring: { person: HistoryPerson; season: string; perGame: number } | null;
};

export type LeagueView = {
  view: 'league';
  meta: HistoryMeta;
  who: HistoryPerson | null;
  /** Newest first. */
  champions: ChampionRow[];
  /** Most titles first, then finals. */
  titles: { person: HistoryPerson; titles: number; finals: number }[];
  records: LeagueRecords;
};

export type CareerSeason = {
  season: string;
  record: Record3;
  place: number;
  teams: number;
  pf: number;
  finish: number | null;
  playoffs: boolean | null;
  complete: boolean;
  guillotine: boolean;
  chopped: number | null;
};

export type CareerView = {
  view: 'career';
  meta: HistoryMeta;
  who: HistoryPerson;
  /** Regular season and playoffs: the same total as the manager's row of the grid. */
  all: Record3;
  regular: Record3;
  playoffs: Record3;
  /** Sleeper's records summed, median games included; differs from `regular` only in median leagues. */
  sleeperRecord: Record3;
  titles: number;
  finals: number;
  playoffsMade: number;
  playoffSeasons: number;
  pointsPerGame: number;
  /** Newest first. */
  seasons: CareerSeason[];
  owns: { person: HistoryPerson; record: Record3 } | null;
  ownedBy: { person: HistoryPerson; record: Record3 } | null;
};

// ------------------------------------------------------------ across every league

/**
 * A league that has stopped: `ended` when neither manager's list has a later season of it (it
 * was not renewed, or both left), `left` when one of them is still in it and the other is not.
 */
export type SharedLeagueStatus = 'active' | 'ended' | 'left';

/** One league (every season of it that counts) in a cross-league view. */
export type CrossLeagueRow = {
  /** The newest counted season's league id, for a link. */
  leagueId: string;
  name: string;
  first: string;
  last: string;
  seasons: number;
  status: SharedLeagueStatus;
  /** Head-to-head: the pair against each other, or the one manager against everyone. */
  record: Record3;
  playoffs: Record3;
  titles: number;
  /** The opponent's titles in the same seasons; 0 in the one-manager view. */
  oppTitles: number;
  /** False when every season was a guillotine. */
  headToHead: boolean;
};

export type CrossMeta = {
  leagues: number;
  /** League-seasons: two leagues in the same year are two. */
  seasons: number;
  first: string;
  last: string;
  excluded: number;
  forfeits: number;
  medianSeasons: number;
  guillotineSeasons: number;
  /** Leagues no longer running for both. */
  ended: number;
};

/** Two managers across every league they have both had a team in. */
export type CrossRivalryView = Omit<RivalryView, 'view' | 'meta'> & {
  view: 'xrivalry';
  meta: CrossMeta;
  /** Most meetings first. */
  leagues: CrossLeagueRow[];
};

export type RivalRow = {
  person: HistoryPerson;
  meetings: number;
  record: Record3;
  pct: number;
  /** Average points margin a meeting, from the caller's side. */
  margin: number;
  leagues: number;
};

/** One manager across every league they have had a team in, and who they have met most. */
export type RivalsView = {
  view: 'rivals';
  meta: CrossMeta;
  who: HistoryPerson;
  all: Record3;
  regular: Record3;
  playoffs: Record3;
  titles: number;
  finals: number;
  playoffsMade: number;
  playoffSeasons: number;
  pointsPerGame: number;
  /** Most meetings first, then win %. Capped; `opponents` is the full count. */
  rivals: RivalRow[];
  opponents: number;
  /** The best and worst record over at least MIN_RIVAL_MEETINGS. */
  best: RivalRow | null;
  worst: RivalRow | null;
  /** Most seasons first. */
  leagues: CrossLeagueRow[];
  /** Newest first. */
  titleSeasons: { season: string; league: string }[];
};

export type HistoryView = MatrixView | RivalryView | LeagueView | CareerView | CrossRivalryView | RivalsView;
