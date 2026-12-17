import { NextResponse } from 'next/server';
import { requireBot } from '@/lib/betting/botApi';
import { loadChopFromQuery } from '@/lib/betting/chopRequest';

export const dynamic = 'force-dynamic';

/**
 * Who gets chopped this week in a guillotine league — the bot's /chop. Bot-secret only, like every
 * /api/bot route; any Sleeper league id, since it is public lineup-and-score data (as /playoffs).
 * `discordUserId` marks the caller's roster, chopped or not. See chopOdds.ts for the model.
 */
export async function GET(request: Request) {
  const denied = requireBot(request);
  if (denied) return denied;
  const { status, body } = await loadChopFromQuery(new URL(request.url).searchParams, { allowDiscord: true });
  return NextResponse.json(body, { status });
}
