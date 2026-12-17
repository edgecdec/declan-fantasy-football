import { NextResponse } from 'next/server';
import { requireBot } from '@/lib/betting/botApi';
import { loadHistoryLeagues, loadHistoryManagers, loadHistoryView } from '@/lib/history/historyData';
import { parseHistoryRequest } from '@/lib/history/historyRequest';

export const dynamic = 'force-dynamic';

/**
 * A league's all-time history (not betting history, which is /api/bot/history): `?leagueId=` and
 * `view=matrix|rivalry|league|career`, the caller as `username` or `discordUserId`, and for a
 * rivalry `opponent` (a Sleeper user id or name). `view=managers` and `view=leagues` feed the
 * bot's autocompletes. Bot-secret only; see historyData.ts.
 */
export async function GET(request: Request) {
  const denied = requireBot(request);
  if (denied) return denied;
  const req = parseHistoryRequest(new URL(request.url).searchParams);
  if (!req.ok) return NextResponse.json({ ok: false, error: req.error }, { status: 400 });

  if (req.view === 'leagues') {
    const { status, body } = await loadHistoryLeagues(req.who);
    return status === 200 ? NextResponse.json({ ok: true, ...body }) : NextResponse.json(body, { status });
  }
  if (req.view === 'managers') {
    return NextResponse.json({ ok: true, managers: await loadHistoryManagers(req.leagueId) });
  }
  const { status, body } = await loadHistoryView(req.leagueId, req.view, req.who, req.opponent);
  if (status !== 200) return NextResponse.json(body, { status });
  return NextResponse.json({ ok: true, ...body });
}
