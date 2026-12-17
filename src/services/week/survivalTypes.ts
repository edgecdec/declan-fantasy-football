/**
 * The survival picture's shape, with no imports, so the Discord bot can type its responses against
 * it without pulling the pricing modules (and the 22 MB player file behind them) into its build.
 * Built by `buildSurvival` in survival.ts.
 */

export type SurvivalRow = {
  rosterId: number;
  name: string;
  isMe: boolean;
  /** Points already scored this week. */
  banked: number;
  /** Expected final score. */
  projected: number;
  /** Starters still to play or playing. */
  playersRemaining: number;
  /** Chance this roster is the one eliminated this week. */
  outProbability: number;
};

export type Survival = {
  /** Rosters still alive this week, me included when I am. */
  alive: number;
  /** My row, or null when I am already out. */
  me: SurvivalRow | null;
  /** The week I was eliminated, when I have been. */
  eliminatedWeek: number | null;
  /**
   * The lowest projected final among the OTHER live rosters: the score I must stay above. When I am
   * the lowest, it is the roster I have to catch.
   */
  cutLine: SurvivalRow | null;
  /** My projected final minus the cut line's. Null when I am out or alone. */
  safeMargin: number | null;
  /** The same on points already banked, which is what decides it once every game is final. */
  bankedMargin: number | null;
  /** True once no live roster has a starter still to play. */
  final: boolean;
  /** Every live roster, most at risk first. */
  field: SurvivalRow[];
};
