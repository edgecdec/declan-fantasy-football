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
 * and it is read again. It also expires after a couple of hours, for stat corrections and for a
 * bracket winner Sleeper records a little after the week ends.
 *
 * Everything here is re-fetchable from Sleeper, so it is a cache in every sense: a failed read or
 * write just means a fetch, and the directory can be deleted at any time. Under data/, which the
 * deploy never cleans (it uses `git reset --hard`, never `git clean`), and gitignored.
 */

/** Bumped whenever SeasonHistory's shape or meaning changes, so old files are never misread. */
const VERSION = 1;
const LIVE_MS = 2 * 60 * 60_000;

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

/** `key` is 'final' for a finished season, else the weeks it had finished (`wk13`). */
export async function readSeason(leagueId: string, key: string, now = Date.now()): Promise<SeasonHistory | null> {
  const f = file(leagueId);
  if (!f) return null;
  try {
    const stored = JSON.parse(await fs.readFile(f, 'utf8')) as Stored;
    if (stored.v !== VERSION || stored.key !== key) return null;
    if (key !== 'final' && now - stored.at > LIVE_MS) return null;
    return stored.season;
  } catch {
    return null;
  }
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
