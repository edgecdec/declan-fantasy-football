import { NextResponse } from 'next/server';
import { loadChopFromQuery } from '@/lib/betting/chopRequest';

export const dynamic = 'force-dynamic';

/**
 * GET ?leagueId=&week=&rosterId= — one guillotine league's chop odds for the Chop watch block on
 * /week (see chopOdds.ts), the same cached numbers as the bot's /chop.
 *
 * Public, like the /week page it serves: that page works from any Sleeper username without
 * signing in, and everything here is Sleeper's public lineups and scores. Nothing about accounts or
 * money is read, and `discordUserId` is ignored here. The league id must be numeric and results
 * are cached per league and week, so repeated asks cost one computation per half minute.
 */
export async function GET(request: Request) {
  const { status, body } = await loadChopFromQuery(new URL(request.url).searchParams, { allowDiscord: false });
  return NextResponse.json(body, { status, headers: { 'cache-control': 'public, max-age=15' } });
}
