import { resolveManager, type Who } from '@/lib/betting/userOverview';
import { winnersPath } from '@/lib/betting/playoffBracket';
import {
  finishPlace, finishedPhase, holderOf, leagueTraits, recordText, sortLeagues, stagePhase, standingsPlace,
  type LeagueListRow, type LeaguePhase, type LeaguesResponse,
} from '@/lib/betting/leagueList';
import { getNflStateOrFallback } from '@/services/common/seasonService';
import { classifyWeek } from '@/services/week/playoffStage';
import { SleeperService, type SleeperLeague, type SleeperRoster } from '@/services/sleeper/sleeperService';
import playerIndex from '../../../data/player_index.json';

/**
 * /leagues — every league a manager has in a season, with its id, format, where it stands for them,
 * and (when asked) who has a given player in each.
 *
 * The phase reuses /week's classifier (playoffStage), so a league this lists as a semifinal is the
 * one /week puts under Semifinals. All of it is public Sleeper data.
 */

const GUILLOTINE = 3;
const DAY_MS = 86_400_000;
/** Sleeper's default waiver period when a league does not set one. */
const DEFAULT_WAIVER_DAYS = 2;
/** Leagues worked on at once: about 21 for a busy manager, each a handful of cached Sleeper calls. */
const CONCURRENCY = 6;

type IndexEntry = { n: string; p: string | null; t: string | null };
const PLAYERS = playerIndex as Record<string, IndexEntry>;

export type LeaguesLoad =
  | { status: 200; body: LeaguesResponse }
  | { status: 400 | 404; body: { ok: false; error: string } };

export async function loadLeagues(
  who: Who,
  opts: { season?: string | null; playerId?: string | null } = {},
): Promise<LeaguesLoad> {
  const manager = await resolveManager(who);
  if (!manager.ok) return { status: manager.status, body: { ok: false, error: manager.error } };

  const playerId = opts.playerId?.trim() || null;
  const entry = playerId ? PLAYERS[playerId] : undefined;
  if (playerId && !entry) return { status: 404, body: { ok: false, error: `No Sleeper player with id ${playerId}.` } };

  const state = await getNflStateOrFallback();
  const season = opts.season?.trim() || state.season;
  const current = season === state.season;
  const week = Math.max(1, state.week);

  const leagues = await SleeperService.getLeagues(manager.userId, season);
  const rows = await mapLimited(leagues, CONCURRENCY, league =>
    leagueRow(league, manager.userId, { current, week, playerId }).catch(() => errorRow(league)));

  return {
    status: 200,
    body: {
      user: { userId: manager.userId, displayName: manager.displayName },
      season,
      player: playerId && entry ? { id: playerId, name: entry.n, position: entry.p, team: entry.t } : null,
      leagues: sortLeagues(rows),
    },
  };
}

/** A league Sleeper would not answer for is still listed, with its id: that is what /leagues is for. */
function errorRow(league: SleeperLeague): LeagueListRow {
  return {
    leagueId: league.league_id, name: league.name, traits: leagueTraits(league),
    phase: 'over', phaseText: 'could not load', record: null, seed: null,
  };
}

function ownsRoster(r: SleeperRoster, userId: string): boolean {
  return r.owner_id === userId || ((r as { co_owners?: string[] | null }).co_owners ?? []).includes(userId);
}

async function leagueRow(
  league: SleeperLeague,
  userId: string,
  ctx: { current: boolean; week: number; playerId: string | null },
): Promise<LeagueListRow> {
  const leagueId = league.league_id;
  const [rosters, users] = await Promise.all([
    SleeperService.getRosters(leagueId),
    ctx.playerId ? SleeperService.getLeagueUsers(leagueId) : Promise.resolve([]),
  ]);
  const mine = rosters.find(r => ownsRoster(r, userId)) ?? null;
  const myRosterId = mine?.roster_id ?? null;
  const drafted = league.status !== 'pre_draft' && league.status !== 'drafting';
  const guillotine = Number(league.settings?.type ?? 0) === GUILLOTINE;

  const { phase, text } = await phaseOf(league, rosters, mine, ctx);
  const showRecord = drafted && !guillotine && mine !== null;

  const row: LeagueListRow = {
    leagueId,
    name: league.name,
    traits: leagueTraits(league),
    phase,
    phaseText: text,
    record: showRecord ? recordText(mine.settings?.wins ?? 0, mine.settings?.losses ?? 0, mine.settings?.ties ?? 0) : null,
    seed: showRecord ? standingsPlace(rosters, mine.roster_id) : null,
  };

  if (ctx.playerId) {
    const nameOf = (ownerId: string | null, rosterId: number) =>
      users.find(u => u.user_id === ownerId)?.display_name || `Roster ${rosterId}`;
    const onRoster = rosters.some(r => (r.players ?? []).includes(ctx.playerId!));
    // Only a free agent in a live season can be on waivers, so only then are transactions read.
    const droppedAt = !onRoster && drafted && ctx.current && league.status === 'in_season'
      ? await lastDropped(leagueId, ctx.playerId, ctx.week)
      : null;
    const waiverDays = Number(league.settings?.waiver_clear_days ?? DEFAULT_WAIVER_DAYS) || DEFAULT_WAIVER_DAYS;
    row.holder = holderOf({
      playerId: ctx.playerId, rosters, myRosterId, nameOf, drafted, droppedAt,
      waiverMs: waiverDays * DAY_MS, now: Date.now(),
    });
  }
  return row;
}

async function phaseOf(
  league: SleeperLeague,
  rosters: SleeperRoster[],
  mine: SleeperRoster | null,
  ctx: { current: boolean; week: number },
): Promise<{ phase: LeaguePhase; text: string }> {
  if (league.status === 'pre_draft') return { phase: 'predraft', text: 'pre-draft' };
  if (league.status === 'drafting') return { phase: 'predraft', text: 'drafting' };
  if (!mine) return { phase: 'over', text: 'no roster of yours' };

  if (Number(league.settings?.type ?? 0) === GUILLOTINE) {
    const choppedWeek = Number((mine.settings as { eliminated?: number } | undefined)?.eliminated ?? 0);
    const alive = rosters.filter(r => !Number((r.settings as { eliminated?: number } | undefined)?.eliminated ?? 0));
    if (choppedWeek > 0) return { phase: 'eliminated', text: `chopped in week ${choppedWeek}` };
    if (alive.length <= 1 || league.status === 'complete') return { phase: 'champion', text: 'last one standing' };
    return { phase: 'regular', text: `alive · ${alive.length} of ${rosters.length} left` };
  }

  const start = Number(league.settings?.playoff_week_start ?? 0);
  const finished = league.status === 'complete' || !ctx.current;
  if (!finished && (!start || ctx.week < start)) return { phase: 'regular', text: `regular season · week ${ctx.week}` };

  const [winners, losers] = await Promise.all([
    SleeperService.getWinnersBracket(league.league_id),
    SleeperService.getLosersBracket(league.league_id),
  ]);
  const settle = () => finishedPhase(
    finishPlace(winners, mine.roster_id),
    winnersPath(winners ?? []).some(m => m.t1 === mine.roster_id || m.t2 === mine.roster_id),
  );
  if (finished) return settle();

  const matchups = await SleeperService.getMatchups(league.league_id, ctx.week).catch(() => []);
  const hasGame = matchups.some(m => m.roster_id === mine.roster_id && m.matchup_id !== null && m.matchup_id !== undefined);
  const stage = classifyWeek({ settings: league.settings, week: ctx.week, rosterId: mine.roster_id, winners, losers, hasGame });
  const phase = stagePhase(stage);
  // Past the last round with the season not yet marked complete: decided, so read the bracket.
  return phase.phase === 'over' ? settle() : phase;
}

/** When the player was last dropped in this league, from this week's and last week's moves. */
async function lastDropped(leagueId: string, playerId: string, week: number): Promise<number | null> {
  const weeks = [week, week - 1].filter(w => w >= 1);
  const moves = (await Promise.all(weeks.map(w => SleeperService.getTransactions(leagueId, w).catch(() => [])))).flat();
  const drops = moves
    .filter(t => t.status === 'complete' && t.drops && playerId in t.drops)
    .map(t => t.status_updated ?? t.created);
  return drops.length ? Math.max(...drops) : null;
}

async function mapLimited<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}
