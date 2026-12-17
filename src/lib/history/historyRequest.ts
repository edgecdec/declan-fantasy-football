import type { Who } from '@/lib/betting/userOverview';
import type { HistoryViewName } from '@/lib/history/historyData';

/**
 * The query both /api/bot/league-history routes take, checked once so the JSON and the picture
 * cannot accept different things.
 */
export type HistoryRequest =
  | { ok: true; leagueId: string; view: HistoryViewName | 'managers' | 'leagues'; who: Who; opponent: string | null }
  | { ok: false; error: string };

const VIEWS = new Set(['matrix', 'rivalry', 'league', 'career', 'managers', 'leagues']);

export function parseHistoryRequest(params: URLSearchParams): HistoryRequest {
  const view = params.get('view')?.trim() || 'matrix';
  if (!VIEWS.has(view)) return { ok: false, error: 'view must be matrix, rivalry, league, career, managers or leagues.' };
  const who: Who = { username: params.get('username')?.trim() || null, discordUserId: params.get('discordUserId')?.trim() || null };
  if (view === 'leagues') return { ok: true, leagueId: '', view, who, opponent: null };
  const leagueId = params.get('leagueId')?.trim() ?? '';
  if (!/^\d{6,25}$/.test(leagueId)) return { ok: false, error: 'leagueId must be a Sleeper league id.' };
  const opponent = params.get('opponent')?.trim().slice(0, 60) || null;
  return { ok: true, leagueId, view: view as HistoryViewName, who, opponent };
}
