import { NextResponse } from 'next/server';
import { requireBot } from '@/lib/betting/botApi';
import { loadLeagues } from '@/lib/betting/leaguesData';

export const dynamic = 'force-dynamic';

/**
 * A manager's leagues in a season, with ids: `?username=` (Sleeper) or `?discordUserId=` (a linked
 * account), optionally `?season=` and `?player=<Sleeper player id>` for who has him in each.
 * Bot-secret only; see leaguesData.ts.
 */
export async function GET(request: Request) {
  const denied = requireBot(request);
  if (denied) return denied;
  const params = new URL(request.url).searchParams;
  const season = params.get('season')?.trim() || null;
  if (season !== null && !/^\d{4}$/.test(season)) {
    return NextResponse.json({ ok: false, error: 'season must be a year, e.g. 2025.' }, { status: 400 });
  }
  const player = params.get('player')?.trim() || null;
  if (player !== null && !/^[A-Za-z0-9]{1,12}$/.test(player)) {
    return NextResponse.json({ ok: false, error: 'player must be a Sleeper player id.' }, { status: 400 });
  }
  const { status, body } = await loadLeagues(
    { username: params.get('username')?.trim() || null, discordUserId: params.get('discordUserId')?.trim() || null },
    { season, playerId: player },
  );
  if (status !== 200) return NextResponse.json(body, { status });
  return NextResponse.json({ ok: true, ...body });
}
