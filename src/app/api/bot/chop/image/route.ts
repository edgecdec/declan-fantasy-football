import { NextResponse } from 'next/server';
import { requireBot } from '@/lib/betting/botApi';
import { loadChopFromQuery } from '@/lib/betting/chopRequest';
import { renderChopImage } from '@/lib/betting/chopImage';

export const dynamic = 'force-dynamic';

/** /chop as a card (chopImage.tsx). Same query and the same cached numbers as /api/bot/chop. */
export async function GET(request: Request) {
  const denied = requireBot(request);
  if (denied) return denied;
  const { status, body } = await loadChopFromQuery(new URL(request.url).searchParams, { allowDiscord: true });
  if (status !== 200) return NextResponse.json(body, { status });
  return renderChopImage(body);
}
