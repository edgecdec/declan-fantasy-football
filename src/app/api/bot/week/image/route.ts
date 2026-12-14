import { NextResponse } from 'next/server';
import { requireBot } from '@/lib/betting/botApi';
import { loadWeek } from '@/lib/betting/weekData';
import { renderRootingImage, renderWeekImage } from '@/lib/betting/weekImage';
import { parseWeek } from '@/lib/betting/weekOverview';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * /week as a PNG: `view=week` (the default — tiles, rating strip, every matchup) or `view=rooting`.
 * Same parameters, auth and (briefly cached) computation as /api/bot/week, so the pictures and the
 * text fallback cannot disagree. Errors come back as JSON so the bot can fall back to text.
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
  if (params.get('view') === 'rooting') return renderRootingImage(body);
  if (body.matchups.length + body.eliminations.length === 0) {
    return NextResponse.json({ ok: false, error: 'No matchups this week.' }, { status: 404 });
  }
  return renderWeekImage(body);
}
