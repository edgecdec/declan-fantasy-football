import { NextResponse } from 'next/server';
import { requireBot } from '@/lib/betting/botApi';
import { chopLeaguesOf } from '@/lib/betting/chopRequest';
import { resolveManager } from '@/lib/betting/userOverview';

export const dynamic = 'force-dynamic';

/**
 * A manager's guillotine leagues, for /chop's autocomplete: `?discordUserId=` (linked) or
 * `?username=`. Every type-3 league they are in, including ones they have been chopped from.
 */
export async function GET(request: Request) {
  const denied = requireBot(request);
  if (denied) return denied;
  const params = new URL(request.url).searchParams;
  const manager = await resolveManager({
    username: params.get('username')?.trim() || null,
    discordUserId: params.get('discordUserId')?.trim() || null,
  });
  if (!manager.ok) return NextResponse.json({ ok: false, error: manager.error }, { status: manager.status });
  return NextResponse.json({ ok: true, leagues: await chopLeaguesOf(manager.userId) });
}
