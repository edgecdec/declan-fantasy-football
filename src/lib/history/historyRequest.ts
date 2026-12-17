import type { Who } from '@/lib/betting/userOverview';
import type { CrossViewName, HistoryViewName } from '@/lib/history/historyData';

/**
 * The query both /api/bot/league-history routes take, checked once so the JSON and the picture
 * cannot accept different things. The cross-league views (`rivals`, `xrivalry`) and the lists
 * behind the autocompletes (`leagues`, `opponents`) take no league.
 */
export type HistoryRequest =
  | { ok: true; leagueId: string; view: HistoryViewName | 'managers'; who: Who; opponent: string | null }
  | { ok: true; leagueId: ''; view: CrossViewName | 'leagues' | 'opponents'; who: Who; opponent: string | null }
  | { ok: false; error: string };

const LEAGUE_VIEWS = new Set(['matrix', 'rivalry', 'league', 'career', 'managers']);
const NO_LEAGUE_VIEWS = new Set(['rivals', 'xrivalry', 'leagues', 'opponents']);

export function parseHistoryRequest(params: URLSearchParams): HistoryRequest {
  const view = params.get('view')?.trim() || 'matrix';
  const who: Who = { username: params.get('username')?.trim() || null, discordUserId: params.get('discordUserId')?.trim() || null };
  const opponent = params.get('opponent')?.trim().slice(0, 60) || null;
  if (NO_LEAGUE_VIEWS.has(view)) return { ok: true, leagueId: '', view: view as CrossViewName | 'leagues' | 'opponents', who, opponent };
  if (!LEAGUE_VIEWS.has(view)) {
    return { ok: false, error: 'view must be matrix, rivalry, league, career, rivals, xrivalry, managers, leagues or opponents.' };
  }
  const leagueId = params.get('leagueId')?.trim() ?? '';
  if (!/^\d{6,25}$/.test(leagueId)) return { ok: false, error: 'leagueId must be a Sleeper league id.' };
  return { ok: true, leagueId, view: view as HistoryViewName | 'managers', who, opponent };
}
