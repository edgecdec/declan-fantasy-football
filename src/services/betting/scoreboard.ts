/**
 * Keeping the NFL scoreboard honest about which games are still on.
 *
 * Every live number on the site reads a starter's game from the ESPN scoreboard and his points from
 * Sleeper, and adds the unplayed share of his projection on top of the points: banked + remaining.
 * That is only right while the two agree. If the scoreboard is older than the points, a game that
 * has finished still reads as being played, and its starters get their final points AND the
 * unplayed share again.
 *
 * That is what moved Graham's title odds from 59% to 75% on the night of 2026-12-27 with no game on:
 * the scoreboard proxy used Next's data cache (`next: { revalidate: 30 }`), which answers the first
 * request after a quiet spell with whatever it last stored and refreshes in the background. The
 * stored copy was from the middle of Sunday night's game, so two Dallas starters were counted at
 * full points plus half their projection. Replaying that state gives 74.9%.
 *
 * Two defences, each sufficient on its own for that night:
 *
 *  - `freshMemo`: a cache that never answers with an expired value. The 30s reuse that kept ESPN
 *    traffic down is kept; serving stale is not.
 *  - `reconcileGames`: a game is final, whatever the scoreboard says, once Sleeper (the source of the
 *    points) marks it complete, or once it is further past kickoff than any game runs.
 */

import type { NflGame } from '@/app/api/betting/nfl-games/route';

/**
 * A game this long after kickoff is over. Regulation plus overtime runs about 3h50m at the
 * outside; 4h30m leaves room for that and a long review. Only a weather delay outlasts it, and then
 * the game reads final early — the safe direction, since it under-counts a side rather than
 * counting the same points twice.
 */
export const MAX_GAME_SPAN_MS = 4.5 * 60 * 60_000;

/**
 * Reuse a value for `ttlMs`, then fetch again and WAIT for it. Concurrent callers share one fetch;
 * a failed fetch is not remembered, so the next caller tries again.
 */
export function freshMemo<T>(ttlMs: number, maxEntries: number, now: () => number = Date.now) {
  const entries = new Map<string, { at: number; value: Promise<T> }>();
  return {
    get(key: string, load: () => Promise<T>): Promise<T> {
      const hit = entries.get(key);
      if (hit && now() - hit.at < ttlMs) return hit.value;
      const value = load();
      const entry = { at: now(), value };
      entries.set(key, entry);
      value.catch(() => {
        if (entries.get(key) === entry) entries.delete(key);
      });
      while (entries.size > maxEntries) entries.delete(entries.keys().next().value as string);
      return value;
    },
    clear(): void {
      entries.clear();
    },
  };
}

/** One game from Sleeper's schedule, in Sleeper's team codes. */
export type SleeperScheduleGame = { week: number; home: string; away: string; status: string };

/** Sleeper team codes that differ from ESPN's (as in the scoreboard proxy). */
const TO_ESPN: Record<string, string> = { WAS: 'WSH', OAK: 'LV' };
const espn = (team: string) => TO_ESPN[team] ?? team;

export type ReconciledGame = NflGame & {
  /** Present when the game was read as final against what the scoreboard said, and why. */
  settledBy?: 'sleeper' | 'overdue';
};

/**
 * The scoreboard's games, with any game that is certainly over marked final: Sleeper says it is
 * complete, or it kicked off more than MAX_GAME_SPAN_MS ago. Everything else is left exactly as the
 * scoreboard has it.
 */
export function reconcileGames(
  games: NflGame[],
  schedule: SleeperScheduleGame[] | null,
  week: number | null,
  now: number,
): ReconciledGame[] {
  // Without a week there is no telling which of a team's games the schedule means, so it is unused.
  const complete = new Set(
    (week === null ? [] : schedule ?? [])
      .filter(g => g.status === 'complete' && g.week === week)
      .flatMap(g => [espn(g.home), espn(g.away)]),
  );
  return games.map(g => {
    if (g.state === 'post') return g;
    const sleeperDone = g.teams.length > 0 && g.teams.every(t => complete.has(t));
    const kickoff = g.startsAt ? Date.parse(g.startsAt) : NaN;
    const overdue = Number.isFinite(kickoff) && now - kickoff > MAX_GAME_SPAN_MS;
    if (!sleeperDone && !overdue) return g;
    return {
      ...g,
      state: 'post',
      remainingMinutes: 0,
      detail: g.detail && /final/i.test(g.detail) ? g.detail : 'Final',
      shortDetail: 'Final',
      possession: null,
      redZone: false,
      settledBy: sleeperDone ? 'sleeper' : 'overdue',
    };
  });
}
