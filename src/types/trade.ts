export type PlayerWeekEfficiency = {
  week: number;
  points: number;
  leagueAvg: number;
  efficiency: number;
};

export type PlayerTradeEfficiency = {
  playerId: string;
  name: string;
  position: string;
  weeksStarted: number;
  totalEfficiency: number;
  avgEfficiency: number;
  totalSeasonEfficiency: number;
  totalSeasonWeeksStarted: number;
  weeklyBreakdown: PlayerWeekEfficiency[];
  departureWeek: number | null;
};

export type TradeDraftPick = {
  season: string;
  round: number;
  resolvedPick?: string;
  resolvedPlayer?: string;
  resolvedPlayerId?: string;
  resolvedPosition?: string;
  efficiency?: PlayerTradeEfficiency;
  retradedWeek?: number;
};

export type TradeFaab = {
  amount: number;
};

export type TradeEfficiencySide = {
  rosterId: number;
  ownerId: string;
  username: string;
  players: PlayerTradeEfficiency[];
  draftPicks: TradeDraftPick[];
  faabItems: TradeFaab[];
  totalEfficiency: number;
};

export type TradeEfficiencyResult = {
  transactionId: string;
  week: number;
  timestamp: number;
  sides: [TradeEfficiencySide, TradeEfficiencySide];
};

export type LeagueTradeEfficiencyResult = {
  leagueId: string;
  leagueName: string;
  season: string;
  trades: TradeEfficiencyResult[];
  rosterToUsername: Record<number, string>;
  rosterToOwnerId: Record<number, string>;
};

export type SeasonTradeStats = {
  season: string;
  leagueId: string;
  leagueName: string;
  tradeCount: number;
  managerStats: Record<string, { totalMargin: number; tradesWon: number; tradesLost: number; totalTrades: number }>;
};

export type HistoricalTradeData = {
  seasons: SeasonTradeStats[];
  allTrades: TradeEfficiencyResult[];
  ownerIdToUsername: Record<string, string>;
};

// --- Career (multi-season) trade evaluation, for dynasty and keeper leagues ---

/** One season of an asset after the trade. Points are above the league's positional average. */
export type CareerSeasonLine = {
  season: string;
  /** Started FOR THE RECEIVING MANAGER, until he traded or dropped the player. */
  value: number;
  /** Started by anyone: what the asset produced whoever had it. */
  production: number;
  weeksForReceiver: number;
  weeksStarted: number;
};

export type CareerExit = {
  /**
   * traded = moved on in a later trade (see transactionId); left = the receiving TEAM itself
   * left the league (the league shrank); dropped = off the team's roster any other way,
   * including a release when the team changed managers.
   */
  kind: 'traded' | 'left' | 'dropped';
  season: string;
  /** First week he was no longer on the roster; absent when it happened after the last scored week. */
  week?: number;
  /** The follow-on trade, when it was one. */
  transactionId?: string;
};

export type CareerPickInfo = {
  season: string;
  round: number;
  /** Roster whose pick it originally was (Sleeper's pick identity). */
  originalRosterId: number;
  /** resolved = the draft has run and the pick is in it; pending = that draft has not run yet;
   *  unmatched = the draft ran but no pick with this round and slot exists in it. */
  status: 'resolved' | 'pending' | 'unmatched';
  /** e.g. "1.05" once resolved. */
  pickNo?: string;
  /** False when the receiver traded the pick on before the draft, so he never had the player. */
  usedByReceiver?: boolean;
};

export type CareerAsset = {
  kind: 'player' | 'pick' | 'faab';
  /** Stable within a side. */
  key: string;
  /** The player, or for a resolved pick the player drafted with it. */
  playerId?: string;
  name: string;
  position?: string | null;
  pick?: CareerPickInfo;
  faab?: number;
  /** One line per season from the trade season to the newest, zero-filled. */
  bySeason: CareerSeasonLine[];
  value: number;
  production: number;
  weeksForReceiver: number;
  weeksStarted: number;
  /** Still on the receiving team's roster today (a pending pick: still its). */
  stillHeld: boolean;
  exit?: CareerExit;
  /**
   * Seasons in which a new manager took over the receiving team while it still had him. The
   * trade was with the team, so his results keep counting for this side.
   */
  newManagers?: { season: string; ownerId: string }[];
  /** Today's dynasty trade value when still held; NOT points, never added to value. */
  dynastyValue?: number | null;
};

export type CareerSide = {
  rosterId: number;
  /** The manager who made the trade. */
  ownerId: string;
  username: string;
  /**
   * Owner key running this side's team in each of the trade's seasons (null: the team was not
   * in the league that season). Differs from ownerId once a new manager takes the team over.
   */
  managers?: (string | null)[];
  assets: CareerAsset[];
  value: number;
  production: number;
  bySeason: CareerSeasonLine[];
  /** Sum of the held assets' dynastyValue; absent when no valuation was loaded. */
  dynastyValue?: number;
};

export type CareerVerdict = {
  /** Index into sides of the side that came out ahead, or null for an even trade. */
  winner: number | null;
  margin: number;
};

export type CareerTrade = {
  transactionId: string;
  leagueId: string;
  season: string;
  week: number;
  timestamp: number;
  /** Offseason trades are filed under week 1 of the new season; this tells them apart. */
  timing: 'offseason' | 'season';
  sides: CareerSide[];
  /** The seasons each side's bySeason covers, oldest first. */
  seasons: string[];
  /** How many of those seasons have any scored week after the trade. */
  seasonsPlayed: number;
  /** On value to the managers: who got more out of it. */
  verdict: CareerVerdict;
  /** On asset production, whoever started the players. */
  productionVerdict: CareerVerdict;
};

export type CareerTradeData = {
  leagueId: string;
  leagueName: string;
  /** Oldest first. */
  seasons: string[];
  /** The newest scored week the evaluation reaches, e.g. { season: '2026', week: 14 }. */
  through: { season: string; week: number } | null;
  trades: CareerTrade[];
  ownerNames: Record<string, string>;
  /** Where dynastyValue came from, when it was attached. */
  dynastyValueSource?: string;
};
