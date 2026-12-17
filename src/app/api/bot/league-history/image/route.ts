import { NextResponse } from 'next/server';
import { requireBot } from '@/lib/betting/botApi';
import { fetchImages } from '@/lib/betting/imageAssets';
import { crossRivalryAssetUrls, renderCrossRivalryImage, renderRivalsImage, rivalsAssetUrls } from '@/lib/history/historyCrossImage';
import { loadCrossView, loadHistoryView } from '@/lib/history/historyData';
import {
  careerAssetUrls, leagueAssetUrls, matrixAssetUrls, renderCareerImage, renderLeagueImage, renderMatrixImage, renderRivalryImage, rivalryAssetUrls,
} from '@/lib/history/historyImage';
import { parseHistoryRequest } from '@/lib/history/historyRequest';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/**
 * /history as a PNG: the same parameters, auth and (memoised) data as /api/bot/league-history, so
 * the picture and the text cannot disagree. Errors come back as JSON so the bot can fall back.
 */
export async function GET(request: Request) {
  const denied = requireBot(request);
  if (denied) return denied;
  const req = parseHistoryRequest(new URL(request.url).searchParams);
  if (!req.ok) return NextResponse.json({ ok: false, error: req.error }, { status: 400 });
  if (req.view === 'managers' || req.view === 'leagues' || req.view === 'opponents') {
    return NextResponse.json({ ok: false, error: 'That view has no picture.' }, { status: 400 });
  }
  if (req.view === 'rivals' || req.view === 'xrivalry') {
    const { status, body } = await loadCrossView(req.view, req.who, req.opponent);
    if (status !== 200) return NextResponse.json(body, { status });
    return body.view === 'rivals'
      ? renderRivalsImage(body, await fetchImages(rivalsAssetUrls(body)))
      : renderCrossRivalryImage(body, await fetchImages(crossRivalryAssetUrls(body)));
  }
  const { status, body } = await loadHistoryView(req.leagueId, req.view, req.who, req.opponent);
  if (status !== 200) return NextResponse.json(body, { status });
  switch (body.view) {
    case 'matrix': return renderMatrixImage(body, await fetchImages(matrixAssetUrls(body)));
    case 'rivalry': return renderRivalryImage(body, await fetchImages(rivalryAssetUrls(body)));
    case 'league': return renderLeagueImage(body, await fetchImages(leagueAssetUrls(body)));
    case 'career': return renderCareerImage(body, await fetchImages(careerAssetUrls(body)));
  }
}
