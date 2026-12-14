import { NextResponse } from 'next/server';
import { requireBot } from '@/lib/betting/botApi';
import { loadWeek } from '@/lib/betting/weekData';
import { parseWeek } from '@/lib/betting/weekOverview';

export const dynamic = 'force-dynamic';

/**
 * One manager's week across every league: `?username=` (Sleeper) or `?discordUserId=` (a linked
 * account), and optionally `?week=`. Bot-secret only; see weekData.ts for the model.
 */
export async function GET(request: Request) {
  const denied = requireBot(request);
  if (denied) return denied;
  const params = new URL(request.url).searchParams;
  const { status, body } = await loadWeek(
    { username: params.get('username')?.trim() || null, discordUserId: params.get('discordUserId')?.trim() || null },
    parseWeek(params.get('week')),
  );
  if (status !== 200) return NextResponse.json(body, { status });
  return NextResponse.json({ ok: true, ...body });
}
