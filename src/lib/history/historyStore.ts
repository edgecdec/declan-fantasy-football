import fs from 'fs/promises';
import path from 'path';
import type { SeasonHistory } from '@/lib/history/historyGames';

/**
 * /history's seasons on disk, one small JSON file per league-season, so a deploy (which restarts
 * the process and empties every memo) does not send the next cross-league view back to Sleeper
 * for ~1,700 calls.
 *
 * A finished season is final and kept for good. A season under way is kept under the number of
 * weeks it had finished when it was read: once another week finishes the key no longer matches
 * and it is read again. Within a week it also expires after twelve hours, for stat corrections and
 * for a bracket winner Sleeper records a little after the week ends: the key already changes with
 * every finished week, so a shorter limit only re-read data that had not changed.
 *
 * Everything here is re-fetchable from Sleeper, so it is a cache in every sense: a failed read or
 * write just means a fetch, and the directory can be deleted at any time. Under data/, which the
 * deploy never cleans (it uses `git reset --hard`, never `git clean`), and gitignored.
 */

/** Bumped whenever SeasonHistory's shape or meaning changes, so old files are never misread. */
const VERSION = 1;
/** How long a season under way is trusted, on disk and in memory together, since it was fetched. */
export const LIVE_SEASON_MS = 12 * 60 * 60_000;
/** Never less than a minute in memory, so a file read near its limit is not re-read on every call. */
const MIN_LEFT_MS = 60_000;

/** What is left of a season-under-way's twelve hours, for the memo of one just read from disk. */
export function liveLeft(at: number, now = Date.now()): number {
  return Math.max(MIN_LEFT_MS, LIVE_SEASON_MS - (now - at));
}

/** `HISTORY_CACHE_DIR=off` turns it off; tests point it at a scratch directory. */
function dir(): string | null {
  const configured = process.env.HISTORY_CACHE_DIR;
  if (configured === 'off') return null;
  return configured || path.join(process.cwd(), 'data', 'history-cache');
}

/** League ids are Sleeper's numeric strings; anything else never becomes a file name. */
function file(leagueId: string): string | null {
  const d = dir();
  return d && /^\d{1,25}$/.test(leagueId) ? path.join(d, `${leagueId}.json`) : null;
}

type Stored = { v: number; key: string; at: number; season: SeasonHistory };

/**
 * `key` is 'final' for a finished season, else the weeks it had finished (`wk13`). With when it was
 * fetched, so whatever keeps it in memory can keep it only for the rest of its time.
 */
export async function readStoredSeason(leagueId: string, key: string, now = Date.now()): Promise<{ season: SeasonHistory; at: number } | null> {
  const f = file(leagueId);
  if (!f) return null;
  try {
    const stored = JSON.parse(await fs.readFile(f, 'utf8')) as Stored;
    if (stored.v !== VERSION || stored.key !== key) return null;
    if (key !== 'final' && now - stored.at > LIVE_SEASON_MS) return null;
    return { season: stored.season, at: stored.at };
  } catch {
    return null;
  }
}

export async function readSeason(leagueId: string, key: string, now = Date.now()): Promise<SeasonHistory | null> {
  return (await readStoredSeason(leagueId, key, now))?.season ?? null;
}

let warned = false;

export async function writeSeason(leagueId: string, key: string, season: SeasonHistory, now = Date.now()): Promise<void> {
  const f = file(leagueId);
  if (!f) return;
  try {
    await fs.mkdir(path.dirname(f), { recursive: true });
    // Write then rename, so a reader never sees half a file.
    const tmp = `${f}.${process.pid}.tmp`;
    await fs.writeFile(tmp, JSON.stringify({ v: VERSION, key, at: now, season } satisfies Stored));
    await fs.rename(tmp, f);
  } catch (err) {
    if (!warned) console.error('[history] season cache write failed (carrying on without it):', err);
    warned = true;
  }
}
