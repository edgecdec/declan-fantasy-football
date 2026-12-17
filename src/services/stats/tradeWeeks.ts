/**
 * Which of a traded player's weeks count toward a trade, shared by the single-season and the
 * career trade views so the two cannot drift apart again.
 *
 * Sleeper files a trade under the week it was made in (an offseason trade under week 1 of the
 * new league), and that week's matchup rows show where the player really was when his game
 * was played:
 *   - traded before his game, he is already on the RECEIVER's row: the week is the receiver's
 *     like any other (an offseason trade's week 1 always is);
 *   - traded after it (most often a trade accepted on the Tuesday, filed under the week just
 *     finished), he is still on the SENDER's row: those points were scored before the trade
 *     and count for neither side.
 * Measured across 58 leagues: 664 traded players were on the receiver's row in the trade week
 * and 272 on the sender's, so neither case can be assumed. The row decides.
 *
 * After the trade week every week counts, wherever he is.
 */

export type TradeWeekCredit = {
  /** Counts toward the receiving side's value: he was on the receiver's row. */
  receiver: boolean;
  /** Counts toward his production after the trade, whoever had him. */
  production: boolean;
};

/**
 * How one week of a traded player counts. `holder` is whoever's row he was on that week
 * (undefined: on nobody's), `receiver` the side that got him, `senders` the other sides.
 * Holders are compared by identity, so the caller decides what one is: a roster id within one
 * season, a team key across seasons.
 */
export function tradeWeekCredit<K>(
  holder: K | undefined,
  receiver: K,
  senders: ReadonlySet<K>,
  isTradeWeek: boolean,
): TradeWeekCredit {
  if (holder === undefined) return { receiver: false, production: false };
  if (isTradeWeek && senders.has(holder)) return { receiver: false, production: false };
  return { receiver: holder === receiver, production: true };
}

/** The first week a trade can count: its own (offseason trades are filed under week 1). */
export function firstTradeWeek(tradeWeek: number): number {
  return Math.max(1, tradeWeek);
}
