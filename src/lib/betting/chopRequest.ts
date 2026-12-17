import { findAccountByDiscordId } from '@/lib/betting/accounts';
import { loadChopFor, type ChopLoad } from '@/lib/betting/chopData';
import { isGuillotineLeague } from '@/lib/betting/guillotineData';
import { getDefaultSeason } from '@/services/common/seasonService';
import { SleeperService } from '@/services/sleeper/sleeperService';

/**
 * Query parsing shared by the /chop routes: `leagueId`, optional `week`, and whose roster to mark,
 * `discordUserId` (a linked account, bot routes only) or `rosterId` (the /week page).
 */

function intParam(params: URLSearchParams, name: string): number | null | 'bad' {
  const v = params.get(name)?.trim();
  if (!v) return null;
  const n = Number(v);
  return Number.isInteger(n) ? n : 'bad';
}

export async function loadChopFromQuery(params: URLSearchParams, opts: { allowDiscord: boolean }): Promise<ChopLoad> {
  const week = intParam(params, 'week');
  const rosterId = intParam(params, 'rosterId');
  if (week === 'bad' || rosterId === 'bad') return { status: 400, body: { ok: false, error: 'week and rosterId must be whole numbers.' } };
  const discordUserId = opts.allowDiscord ? params.get('discordUserId')?.trim() || null : null;
  const userId = discordUserId ? findAccountByDiscordId(discordUserId)?.sleeper_user_id ?? null : null;
  return loadChopFor(params.get('leagueId')?.trim(), week, { rosterId, userId });
}

/** A manager's guillotine leagues this season, eliminated or not, for /chop's league autocomplete. */
export async function chopLeaguesOf(userId: string): Promise<{ leagueId: string; name: string }[]> {
  const season = await getDefaultSeason('results');
  const leagues = await SleeperService.getLeagues(userId, season).catch(() => []);
  return leagues
    .filter(l => isGuillotineLeague(l as { settings?: Record<string, unknown> }) && l.status !== 'pre_draft' && l.status !== 'drafting')
    .map(l => ({ leagueId: l.league_id, name: l.name }));
}
