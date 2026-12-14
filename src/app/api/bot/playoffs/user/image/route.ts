import { NextResponse } from 'next/server';
import { requireBot } from '@/lib/betting/botApi';
import { renderPlayoffsOverviewImage } from '@/lib/betting/overviewImage';
import { loadPlayoffsOverview } from '@/lib/betting/userOverview';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * The all-leagues /playoffs as a PNG. Same parameters, auth and (briefly cached) computation as
 * /api/bot/playoffs/user, so the picture and the text fallback cannot disagree. Errors come back as
 * JSON so the bot can fall back to text.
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
  if (body.leagues.length === 0) return NextResponse.json({ ok: false, error: 'No leagues to draw.' }, { status: 404 });
  return renderPlayoffsOverviewImage(body);
}
