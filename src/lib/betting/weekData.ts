import { GET as nflGames, type NflGamesResponse } from '@/app/api/betting/nfl-games/route';
import { resolveManager, type Who } from '@/lib/betting/userOverview';
import {
  weekTotals, type WeekElimination, type WeekMatchup, type WeekOverview, type WeekRootingRow,
} from '@/lib/betting/weekOverview';
import { getNflStateOrFallback } from '@/services/common/seasonService';
import { buildWeeklyOutlook, type RootingRow } from '@/services/week/weeklyOutlook';
import { sectionRank, stageNote, stageSection } from '@/services/week/weekSections';
import type { MarketSide } from '@/services/betting/matchupMarkets';

/**
 * /week for the bot: one manager's week across every league, from `buildWeeklyOutlook` — the This
 * Week page's own model — so the bot and the page cannot disagree about a matchup.
 *
 * The page runs that model in the browser; here it runs on the server with the scoreboard passed in
 * from the nfl-games route directly, as playoffsData and matchupData already do.
 */

export type WeekLoad =
  | { status: 200; body: WeekOverview }
  | { status: 400 | 404 | 502; body: { ok: false; error: string } };

/** Players per side of the rooting list. */
const ROOTING_ROWS = 6;

/** A minute of reuse per manager and week: the JSON and the two pictures are three asks. */
const CACHE_MS = 60_000;
const cache = new Map<string, { at: number; load: Promise<WeekLoad> }>();

export function loadWeek(who: Who, week?: number | null): Promise<WeekLoad> {
  const key = `${who.discordUserId ? `d:${who.discordUserId}` : `u:${(who.username ?? '').toLowerCase()}`}:${week ?? ''}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.load;
  const load = computeWeek(who, week ?? null);
  cache.set(key, { at: Date.now(), load });
  load.then(r => { if (r.status !== 200) cache.delete(key); }, () => cache.delete(key));
  while (cache.size > 20) cache.delete(cache.keys().next().value as string);
  return load;
}

function side(s: MarketSide): WeekMatchup['me'] {
  return {
    name: s.displayName,
    banked: s.distribution.banked,
    projected: s.distribution.mean,
    playersRemaining: s.playersRemaining,
  };
}

function rootingRow(r: RootingRow): WeekRootingRow {
  return {
    name: r.name,
    position: r.position,
    team: r.team,
    gameState: r.gameState,
    netSwing: r.netSwing,
    netLeagues: r.netLeagues,
    forLeagues: r.forLeagues.length,
    againstLeagues: r.againstLeagues.length,
    forPoints: r.forPoints,
    againstPoints: r.againstPoints,
  };
}

/**
 * The rooting list, cut to what still matters: players with points still to come, biggest stake
 * first. A player whose game is over has nothing left to root for.
 */
export function rootingSides(rows: RootingRow[], n = ROOTING_ROWS): { rootFor: WeekRootingRow[]; rootAgainst: WeekRootingRow[] } {
  const open = rows.filter(r => r.gameState !== 'post' && r.forPoints + r.againstPoints > 0);
  const rootFor = open.filter(r => r.netSwing > 0).sort((a, b) => b.netSwing - a.netSwing).slice(0, n);
  const rootAgainst = open.filter(r => r.netSwing < 0).sort((a, b) => a.netSwing - b.netSwing).slice(0, n);
  return { rootFor: rootFor.map(rootingRow), rootAgainst: rootAgainst.map(rootingRow) };
}

async function computeWeek(who: Who, weekOverride: number | null): Promise<WeekLoad> {
  const manager = await resolveManager(who);
  if (!manager.ok) return { status: manager.status, body: { ok: false, error: manager.error } };

  const state = await getNflStateOrFallback();
  const season = state.season;
  const week = weekOverride ?? Math.max(1, state.week);

  const games = (await nflGames(new Request(`http://local/api/betting/nfl-games?season=${season}&week=${week}`))
    .then(r => r.json())
    .catch(() => null)) as NflGamesResponse | null;
  if (!games?.ok) return { status: 502, body: { ok: false, error: 'NFL scoreboard unavailable.' } };

  // Later weeks' scoreboards for two-week rounds, through the handler as above.
  const loadGames = (w: number) => nflGames(new Request(`http://local/api/betting/nfl-games?season=${season}&week=${w}`))
    .then(r => r.json() as Promise<NflGamesResponse>)
    .catch(() => null);
  const outlook = await buildWeeklyOutlook(manager.userId, season, week, { games, loadGames });

  const matchups: WeekMatchup[] = outlook.matchups
    .filter(m => m.opponent !== null)
    .map(m => {
      const carried = m.carried ?? 0;
      const lead = carried + m.me.distribution.banked - m.opponent!.distribution.banked;
      return {
        leagueId: m.leagueId,
        leagueName: m.leagueName,
        me: side(m.me),
        opponent: side(m.opponent!),
        winProbability: m.winProbability,
        status: m.status,
        section: stageSection(m.stage) ?? 'regular',
        note: stageNote(m.stage, lead, m.roundPriced),
        ...(carried ? { carried } : {}),
        ...(m.earlier?.length ? { legs: m.earlier } : {}),
      };
    })
    // The page's order: by section, then closest first within one (the outlook's own order).
    .map((m, i) => ({ m, i }))
    .sort((a, b) => sectionRank(a.m.section) - sectionRank(b.m.section) || a.i - b.i)
    .map(({ m }) => m);
  // An eliminated chopped league is listed once, under "no game this week", not as a row as well.
  const idleIds = new Set(outlook.idle.map(l => l.leagueId));
  const eliminations: WeekElimination[] = outlook.eliminations.filter(e => !(e.eliminated && idleIds.has(e.leagueId))).map(e => ({
    leagueId: e.leagueId,
    leagueName: e.leagueName,
    probability: e.probability,
    activeRosters: e.activeRosters,
    eliminated: e.eliminated,
    banked: e.banked,
    projected: e.projected,
    playersRemaining: e.playersRemaining,
    status: e.status,
  }));

  return {
    status: 200,
    body: {
      user: { userId: manager.userId, displayName: manager.displayName },
      season,
      week,
      matchups,
      eliminations,
      ...rootingSides(outlook.rooting),
      totals: weekTotals(matchups, eliminations),
      skipped: outlook.skipped.map(s => ({ leagueId: s.leagueId, name: s.leagueName, reason: s.reason })),
      idle: outlook.idle.map(l => ({ leagueId: l.leagueId, name: l.leagueName, kind: l.kind, label: l.label })),
    },
  };
}
