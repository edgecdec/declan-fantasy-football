import { buildChopBody, buildPastChopBody, withMe, type ChopResponse } from '@/lib/betting/chopOdds';
import {
  choppedWeekOf, finalChopWeek, guillotineFinished, guillotineOverMessage, loadGuillotineRaw, loadMatchups, nextChopWeek, SEED,
  type GuillotineRaw,
} from '@/lib/betting/guillotineData';
import { GUILLOTINE_SIMS } from '@/lib/betting/guillotineSim';
import { loadGames } from '@/lib/betting/playoffsData';
import { bestLineupsByRoster } from '@/services/betting/matchupMarkets';

/**
 * Loads one guillotine league's chop odds for a week (see chopOdds.ts). Backs the bot's /chop and
 * the Chop watch block on /week, so both always show the same numbers.
 *
 * Read-only toward Sleeper, like /playoffs. Cached for half a minute per league and week: the bot
 * asks for the JSON and then the card, and /week polls while games are on, and none of that should
 * re-run the lineups and 20,000 simulations each time.
 */

export type ChopLoad =
  | { status: 200; body: ChopResponse; raw: GuillotineRaw }
  | { status: 400 | 409 | 422 | 502; body: { ok: false; error: string }; raw?: undefined };

const CACHE_MS = 30_000;
const CACHE_MAX = 30;
const cache = new Map<string, { at: number; load: Promise<ChopLoad> }>();

/** League ids are Sleeper's snowflakes: digits only, which also keeps junk out of the cache. */
const LEAGUE_ID = /^\d{6,25}$/;

export function loadChop(leagueId: string | null | undefined, week?: number | null): Promise<ChopLoad> {
  if (!leagueId || !LEAGUE_ID.test(leagueId)) {
    return Promise.resolve({ status: 400, body: { ok: false, error: 'leagueId must be a Sleeper league id.' } });
  }
  if (week !== null && week !== undefined && (!Number.isInteger(week) || week < 1 || week > 18)) {
    return Promise.resolve({ status: 400, body: { ok: false, error: 'week must be 1 to 18.' } });
  }
  const key = `${leagueId}:${week ?? 'next'}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.load;
  const load = computeChop(leagueId, week ?? null);
  cache.set(key, { at: Date.now(), load });
  load.then(r => { if (r.status !== 200) cache.delete(key); }, () => cache.delete(key));
  while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value as string);
  return load;
}

/** loadChop with the caller's roster marked, by roster id or by Sleeper user id (owner or co-owner). */
export async function loadChopFor(
  leagueId: string | null | undefined,
  week: number | null | undefined,
  me: { rosterId?: number | null; userId?: string | null },
): Promise<ChopLoad> {
  const loaded = await loadChop(leagueId, week);
  if (loaded.status !== 200) return loaded;
  const rosterId = me.rosterId ?? (me.userId
    ? loaded.raw.rosters.find(r =>
      r.owner_id === me.userId || ((r as { co_owners?: string[] | null }).co_owners ?? []).includes(me.userId!))?.roster_id
    : null);
  return { ...loaded, body: withMe(loaded.body, loaded.raw, rosterId ?? null) };
}

async function computeChop(leagueId: string, week: number | null): Promise<ChopLoad> {
  const loaded = await loadGuillotineRaw(leagueId);
  if (!loaded.ok) return { status: loaded.status, body: { ok: false, error: loaded.error } };
  const { raw, over } = loaded;
  const { league } = raw;
  const info = { leagueId, name: league.name ?? 'League', season: league.season };
  const start = Number(league.settings.start_week ?? 1) || 1;
  const lastWeek = finalChopWeek(league, raw.rosters);
  const currentWeek = nextChopWeek(league, raw.rosters);
  const bestBall = Number(league.settings.best_ball ?? 0) === 1;
  const target = week ?? currentWeek;

  if (target < start) return { status: 422, body: { ok: false, error: `The first chop is week ${start}.` } };
  if (target > lastWeek) return { status: 422, body: { ok: false, error: `The final chop is week ${lastWeek}.` } };

  // A week already chopped: its final scores and who went, whether or not the league is over.
  const settledThrough = Math.max(0, ...raw.rosters.map(r => choppedWeekOf(r) ?? 0));
  if (target < currentWeek || (over && target <= settledThrough)) {
    const matchups = raw.matchupsByWeek.get(target) ?? (await loadMatchups(leagueId, target));
    if (!matchups) return { status: 502, body: { ok: false, error: `Could not load week ${target}'s scores.` } };
    return { status: 200, raw, body: buildPastChopBody({ league: info, raw, currentWeek, week: target, lastWeek, bestBall, matchups }) };
  }
  if (over) return { status: 409, body: { ok: false, error: guillotineOverMessage(guillotineFinished(raw).winner) } };

  const games = await loadGames(league.season, currentWeek).catch(() => null);
  const lineups = games?.ok ? await bestLineupsByRoster(leagueId, currentWeek, games).catch(() => null) : null;
  if (!lineups) return { status: 502, body: { ok: false, error: `Could not price week ${currentWeek}'s lineups.` } };

  return {
    status: 200,
    raw,
    body: buildChopBody({ league: info, raw, currentWeek, week: target, lastWeek, bestBall, lineups, sims: GUILLOTINE_SIMS, seed: SEED }),
  };
}
