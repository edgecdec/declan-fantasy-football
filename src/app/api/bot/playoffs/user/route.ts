import { NextResponse } from 'next/server';
import { requireBot } from '@/lib/betting/botApi';
import { loadPlayoffsOverview } from '@/lib/betting/userOverview';

export const dynamic = 'force-dynamic';

/**
 * One manager's playoff odds across every league they are in: `?username=` (Sleeper) or
 * `?discordUserId=` (a linked account). Bot-secret only; see userOverview.ts for the model.
 */
export async function GET(request: Request) {
  const denied = requireBot(request);
  if (denied) return denied;
  const params = new URL(request.url).searchParams;
  const { status, body } = await loadPlayoffsOverview({
    username: params.get('username')?.trim() || null,
    discordUserId: params.get('discordUserId')?.trim() || null,
  });
  if (status !== 200) return NextResponse.json(body, { status });
  return NextResponse.json({ ok: true, ...body });
}
