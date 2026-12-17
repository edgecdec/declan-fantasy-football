import { CacheService } from '@/services/common/cacheService';
import { getNflStateOrFallback } from '@/services/common/seasonService';
import {
  getLeagueChain,
  getSeasonDrafts,
  getSeasonMatchups,
  getSeasonTransactions,
  lastScoredWeek,
  mapWithLimit,
} from '@/services/sleeper/leagueChain';
import { parseTradeSides } from '@/services/stats/tradeAnalyzer';
import {
  CareerInput,
  CareerSeasonInput,
  CareerTradeInput,
  evaluateCareerTrades,
} from '@/services/stats/careerTrades';
import type { CareerTradeData } from '@/types/trade';
import playerIndex from '../../../data/player_index.json';

/**
 * Fetches a league's whole chain and runs the career evaluation over it.
 *
 * Cost on the biggest league we have (Forever League, 6 seasons): ~6 calls per season for the
 * league, rosters, users, bracket and draft, plus up to 18 matchup weeks and 18 transaction
 * legs per season. Seasons load two at a time, six requests each, well under Sleeper's
 * 1000/min. A finished season is memoised for good in leagueChain, so only the current
 * season is ever re-read.
 */

/** Deeper than any league we have (6). Each season adds ~40 calls on a cold load. */
export const MAX_CAREER_SEASONS = 8;
const RESULT_TTL_MS = 10 * 60 * 1000;
const SEASONS_IN_FLIGHT = 2;

type IndexEntry = { n?: string; p?: string | null };
const index = playerIndex as unknown as Record<string, IndexEntry>;
const SCORED_POSITIONS = new Set(['QB', 'RB', 'WR', 'TE', 'K', 'DEF']);

export function indexPosition(playerId: string): string | null {
  const p = index[playerId]?.p;
  return p && SCORED_POSITIONS.has(p) ? p : null;
}

export function indexName(playerId: string): string {
  return index[playerId]?.n ?? 'Unknown';
}

export type CareerLoadProgress = { seasonsLoaded: number; seasonsTotal: number };

export async function loadCareerTrades(
  leagueId: string,
  opts: { onProgress?: (p: CareerLoadProgress) => void; skipCache?: boolean } = {},
): Promise<CareerTradeData> {
  // v2: teams followed through a change of manager, and the trade week counted.
  const cacheKey = `career_trades_v2_${leagueId}`;
  if (!opts.skipCache) {
    const cached = CacheService.get<CareerTradeData>(cacheKey, 'session');
    if (cached) return cached;
  }

  const [chain, nflState] = await Promise.all([
    getLeagueChain(leagueId, { maxSeasons: MAX_CAREER_SEASONS }),
    getNflStateOrFallback(),
  ]);
  const newest = chain[chain.length - 1];

  let loaded = 0;
  opts.onProgress?.({ seasonsLoaded: 0, seasonsTotal: chain.length });
  const perSeason = await mapWithLimit(chain, SEASONS_IN_FLIGHT, async (cs) => {
    const lastWeek = lastScoredWeek(cs, nflState);
    const [matchups, transactions, drafts] = await Promise.all([
      getSeasonMatchups(cs.league, lastWeek),
      getSeasonTransactions(cs.league),
      getSeasonDrafts(cs.league),
    ]);
    loaded++;
    opts.onProgress?.({ seasonsLoaded: loaded, seasonsTotal: chain.length });
    return { cs, lastWeek, matchups, transactions, drafts };
  });

  // A manager's newest name labels him everywhere, so one person is one name on the page.
  const ownerNames: Record<string, string> = {};
  for (const cs of chain) Object.assign(ownerNames, cs.ownerNames);

  const seasons: CareerSeasonInput[] = perSeason.map(({ cs, lastWeek, matchups, drafts }) => ({
    leagueId: cs.league.league_id,
    season: cs.season,
    lastWeek,
    matchups,
    rosterToOwner: cs.rosterToOwner,
    drafts: drafts.map((d) => ({
      picks: d.picks, slotToRosterId: d.slotToRosterId, rounds: d.rounds, startTime: d.startTime, lastPicked: d.lastPicked,
    })),
  }));

  const seen = new Set<string>();
  const trades: CareerTradeInput[] = [];
  for (const { cs, transactions } of perSeason) {
    const rosterToName: Record<number, string> = {};
    for (const [rid, owner] of Object.entries(cs.rosterToOwner)) rosterToName[Number(rid)] = ownerNames[owner];
    for (const tx of transactions) {
      if (tx.type !== 'trade' || tx.status !== 'complete' || seen.has(tx.transaction_id)) continue;
      if ((tx.roster_ids?.length ?? 0) < 2) continue;
      seen.add(tx.transaction_id);
      trades.push({
        transactionId: tx.transaction_id,
        leagueId: cs.league.league_id,
        season: cs.season,
        week: tx.leg,
        timestamp: tx.created,
        sides: parseTradeSides(tx, rosterToName, cs.rosterToOwner),
      });
    }
  }

  // Today's rosters, IR and taxi included: what "still held" is judged against.
  const currentHoldings: Record<string, string[]> = {};
  for (const r of newest?.rosters ?? []) {
    const owner = newest.rosterToOwner[r.roster_id];
    currentHoldings[owner] = [...(r.players ?? []), ...(r.reserve ?? []), ...(r.taxi ?? [])];
  }

  const input: CareerInput = { seasons, trades, currentHoldings, positionOf: indexPosition, nameOf: indexName };
  const evaluated = evaluateCareerTrades(input);

  const scored = [...seasons].reverse().find((s) => s.lastWeek > 0);
  const result: CareerTradeData = {
    leagueId,
    leagueName: newest?.league.name ?? 'Unknown League',
    seasons: chain.map((c) => c.season),
    through: scored ? { season: scored.season, week: scored.lastWeek } : null,
    trades: evaluated,
    ownerNames,
  };
  CacheService.set(cacheKey, result, { storage: 'session', ttl: RESULT_TTL_MS });
  return result;
}
