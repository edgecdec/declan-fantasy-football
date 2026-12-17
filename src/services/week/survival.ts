import { SleeperService } from '@/services/sleeper/sleeperService';
import { sideDistribution, type StarterInput } from '@/services/betting/liveOdds';
import { bestLineupsByRoster } from '@/services/betting/matchupMarkets';
import { eliminationProbabilities } from '@/services/week/choppedRisk';
import { aliveInWeek, eliminatedWeeks, hasNoHeadToHead } from '@/services/week/leagueFormat';
import type { NflGamesResponse } from '@/app/api/betting/nfl-games/route';
import type { Survival, SurvivalRow } from '@/services/week/survivalTypes';

/**
 * A guillotine week from one roster's seat: how far it is from the chop.
 *
 * Guillotine, chopped and survivor leagues give every roster its own `matchup_id`, so there is no
 * opponent and nothing to win. What a manager in one wants to know instead is whether they will be
 * the lowest score this week, and by how much they are clear of it. So this reports:
 *
 *  - the SAFE MARGIN: my projected final minus the lowest projected final among everyone else.
 *    Positive means I am clear of the cut line by that much; negative means I am the one below it,
 *    by that much, and the "cut line" is the roster I have to catch.
 *  - each live roster's chance of being the one eliminated, which sums to 1 because somebody goes.
 *
 * Projections are each roster's best available lineup (`bestLineupsByRoster`): bench promotions in a
 * managed league, the whole-roster optimum in best ball. The lineup as set would count a bye-week
 * starter as zero all week and make a manager who has not swapped yet look like the chop favourite.
 */

export type { Survival, SurvivalRow } from '@/services/week/survivalTypes';

/** The survival picture from priced lineups. Pure, so it is testable without Sleeper. */
export function buildSurvival(args: {
  rosters: { rosterId: number; name: string; starters: StarterInput[] }[];
  myRosterId: number;
  eliminatedWeek?: number | null;
}): Survival {
  const priced = args.rosters.map(r => {
    const dist = sideDistribution(r.starters);
    return {
      ...r,
      dist,
      remaining: r.starters.filter(s => s.gameState === 'pre' || s.gameState === 'in').length,
    };
  });
  const out = eliminationProbabilities(
    priced.map(p => ({
      rosterId: p.rosterId,
      banked: p.dist.banked,
      mean: p.dist.mean,
      sd: Math.sqrt(p.dist.variance),
    })),
  );

  const field: SurvivalRow[] = priced
    .map(p => ({
      rosterId: p.rosterId,
      name: p.name,
      isMe: p.rosterId === args.myRosterId,
      banked: p.dist.banked,
      projected: p.dist.mean,
      playersRemaining: p.remaining,
      outProbability: out.get(p.rosterId) ?? 0,
    }))
    // Risk, not score: late in a week a roster 20 behind with its lineup intact is in less trouble
    // than one 5 behind that has finished. Projection breaks ties so a pre-game field still orders.
    .sort((a, b) => b.outProbability - a.outProbability || a.projected - b.projected);

  const me = field.find(r => r.isMe) ?? null;
  const others = field.filter(r => !r.isMe);
  const cutLine = others.length
    ? others.reduce((low, r) => (r.projected < low.projected ? r : low))
    : null;

  return {
    alive: field.length,
    me,
    eliminatedWeek: me ? null : (args.eliminatedWeek ?? null),
    cutLine,
    safeMargin: me && cutLine ? me.projected - cutLine.projected : null,
    bankedMargin: me && cutLine ? me.banked - cutLine.banked : null,
    final: field.every(r => r.playersRemaining === 0),
    field,
  };
}

/**
 * The survival picture for one roster in a league week, or null when the league is head-to-head.
 *
 * `games` is the week's NFL scoreboard, shared with the caller rather than fetched again.
 */
export async function loadSurvival(
  leagueId: string,
  week: number,
  myRosterId: number,
  games: NflGamesResponse,
): Promise<Survival | null> {
  const [league, matchups, rosters, users] = await Promise.all([
    SleeperService.getLeague(leagueId),
    SleeperService.getMatchups(leagueId, week, { skipCache: true }),
    SleeperService.getRosters(leagueId),
    SleeperService.getLeagueUsers(leagueId),
  ]);
  if (!matchups?.length || !hasNoHeadToHead(matchups.map(m => m.matchup_id))) return null;
  // Elimination turned off: lineups and no stakes, so there is no chop to be safe from.
  if (league?.settings?.disable_elimination) return null;

  const priced = await bestLineupsByRoster(leagueId, week, games);
  // Unpriceable league data: say nothing rather than price every roster at zero.
  if (!priced) return null;
  const nameOf = (rosterId: number) => {
    const owner = rosters.find(r => r.roster_id === rosterId)?.owner_id;
    return users.find(u => u.user_id === owner)?.display_name ?? `Roster ${rosterId}`;
  };
  const chopped = eliminatedWeeks(rosters as { roster_id: number; settings?: Record<string, unknown> }[]);

  return buildSurvival({
    myRosterId,
    eliminatedWeek: chopped.get(myRosterId) ?? null,
    rosters: matchups.filter(m => aliveInWeek(m, week, chopped.get(m.roster_id))).map(m => ({
      rosterId: m.roster_id,
      name: nameOf(m.roster_id),
      starters: priced.get(m.roster_id) ?? [],
    })),
  });
}
