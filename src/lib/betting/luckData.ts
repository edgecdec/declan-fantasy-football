import { SleeperService } from '@/services/sleeper/sleeperService';
import { analyzeLeague } from '@/services/stats/expectedWins';
import { sortLuckTeams, type LuckTeam } from '@/lib/betting/luckSort';

/**
 * Expected wins against actual wins for a league, for the /luck JSON route and its picture alike,
 * so the image and the text fallback beside it are one computation.
 *
 * Reuses `analyzeLeague` rather than re-deriving the figures. Its shrinkage and its deliberate
 * exclusion of the in-progress week are exactly the parts that would be got wrong by a second
 * implementation — and a second implementation would then disagree with the website.
 */
export type { LuckTeam } from '@/lib/betting/luckSort';

export type LuckResponse = {
  league: { leagueId: string; name: string; season: string };
  weeksCounted: number;
  teams: LuckTeam[];
};

export type LuckLoad =
  | { status: 200; body: LuckResponse }
  | { status: 400 | 404 | 422 | 502; body: { ok: false; error: string } };

/**
 * Why a guillotine has no luck table.
 *
 * Luck is actual wins minus expected wins, and a format with no opponent has no wins: every team
 * sits at zero, so the table showed every team as unlucky by however often it outscored the field.
 * That number answers nothing. The question these leagues do ask, how close each roster came to the
 * chop, is what /matchup answers for them.
 */
export const NO_WINS_MESSAGE =
  'This league has no head-to-head games (guillotine or chopped): nobody has wins, so there is no luck to measure. '
  + 'Try /matchup for how close you are to the chop.';

export async function loadLuck(leagueId: string | null | undefined): Promise<LuckLoad> {
  if (!leagueId) return { status: 400, body: { ok: false, error: 'leagueId is required.' } };

  const league = await SleeperService.getLeague(leagueId);
  if (!league) return { status: 404, body: { ok: false, error: 'Sleeper does not know that league.' } };

  try {
    const analysis = await analyzeLeague(league);
    if (analysis.noHeadToHead) {
      return { status: 422, body: { ok: false, error: NO_WINS_MESSAGE } };
    }
    return {
      status: 200,
      body: {
        league: { leagueId, name: league.name, season: league.season },
        weeksCounted: analysis.weeksCounted,
        // Ordered by expected wins, the default view (see luckSort.ts for why).
        teams: sortLuckTeams(
          analysis.standings.map(t => ({
            rosterId: t.rosterId,
            name: t.name,
            teamName: t.teamName ?? null,
            actualWins: t.actualWins,
            expectedWins: t.expectedWins,
            luck: t.actualWins - t.expectedWins,
            pointsFor: t.pointsFor,
            pointsAgainst: t.pointsAgainst,
          })),
          'xw',
        ),
      },
    };
  } catch (err) {
    return {
      status: 502,
      body: { ok: false, error: err instanceof Error ? err.message : 'Could not analyse that league.' },
    };
  }
}
