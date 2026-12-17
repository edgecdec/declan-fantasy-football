import { findAccountByDiscordId } from '@/lib/betting/accounts';
import { loadLuck } from '@/lib/betting/luckData';
import { loadPlayoffs } from '@/lib/betting/playoffsData';
import {
  addStages, emptyStages, leagueAverage, type LuckOverview, type LuckOverviewLeague, type OverviewSkip,
  type PlayoffsOverview, type PlayoffsOverviewLeague,
} from '@/lib/betting/userOverviewMath';
import type { LadderRow } from '@/lib/betting/playoffOdds';
import { getDefaultSeason } from '@/services/common/seasonService';
import { SleeperService, type SleeperLeague } from '@/services/sleeper/sleeperService';

/**
 * One manager across every league they are in this season, for `/playoffs all_leagues` and
 * `/luck all_leagues`.
 *
 * Both are sums of the single-league computations, deliberately: the playoff odds are loadPlayoffs'
 * own ladder (so a league's row here agrees with `/playoffs league:<id>`), and luck is loadLuck's own
 * table. A second model here would be a second set of numbers to disagree with.
 *
 * "Average" is always within the league: the mean over every roster in it. For the playoff ladder
 * that is exactly slots over teams (6/12 make the playoffs, 1/12 win), whatever the format — which
 * is what makes a 6-of-10 league and a 6-of-12 league addable on one line.
 */

export type Who = { username?: string | null; discordUserId?: string | null };

type Resolved =
  | { ok: true; userId: string; displayName: string; season: string; leagues: SleeperLeague[] }
  | { ok: false; status: 400 | 404; error: string };

/** Leagues with games to look at: not still drafting. */
const LIVE_STATUSES = new Set(['in_season', 'post_season', 'complete']);

/** Two at a time: each league is a few Sleeper calls and, for playoffs, 20,000 seasons on two CPUs. */
const CONCURRENCY = 2;

const CACHE_MS = 60_000;
const playoffsCache = new Map<string, { at: number; load: Promise<OverviewLoad<PlayoffsOverview>> }>();
const luckCache = new Map<string, { at: number; load: Promise<OverviewLoad<LuckOverview>> }>();

export type OverviewLoad<T> =
  | { status: 200; body: T }
  | { status: 400 | 404; body: { ok: false; error: string } };

/** The Sleeper user behind a username or a linked Discord account. */
export async function resolveManager(who: Who): Promise<
  { ok: true; userId: string; displayName: string } | { ok: false; status: 400 | 404; error: string }
> {
  let userId: string | null = null;
  let displayName = '';
  if (who.discordUserId) {
    const account = findAccountByDiscordId(who.discordUserId);
    if (!account) return { ok: false, status: 404, error: 'not_linked' };
    userId = account.sleeper_user_id;
    displayName = account.display_name || account.username;
  } else if (who.username) {
    const user = await SleeperService.getUser(who.username).catch(() => null);
    if (!user) return { ok: false, status: 404, error: `Sleeper has no user called ${who.username}.` };
    userId = user.user_id;
    displayName = user.display_name || who.username;
  } else {
    return { ok: false, status: 400, error: 'username or discordUserId is required.' };
  }
  return { ok: true, userId, displayName };
}

async function resolveUser(who: Who): Promise<Resolved> {
  const manager = await resolveManager(who);
  if (!manager.ok) return manager;
  const { userId, displayName } = manager;
  const season = await getDefaultSeason('results');
  const leagues = (await SleeperService.getLeagues(userId, season)).filter(l => LIVE_STATUSES.has(l.status));
  return { ok: true, userId, displayName, season, leagues };
}

/** The manager's roster in a league: owner or co-owner. */
async function rosterOf(leagueId: string, userId: string): Promise<number | null> {
  const rosters = await SleeperService.getRosters(leagueId);
  const mine = rosters.find(r =>
    r.owner_id === userId || ((r as { co_owners?: string[] | null }).co_owners ?? []).includes(userId));
  return mine ? mine.roster_id : null;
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

function cached<T>(cache: Map<string, { at: number; load: Promise<T> }>, key: string, make: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.load;
  const load = make();
  cache.set(key, { at: Date.now(), load });
  load.catch(() => cache.delete(key));
  while (cache.size > 20) cache.delete(cache.keys().next().value as string);
  return load;
}

const keyOf = (who: Who) => (who.discordUserId ? `d:${who.discordUserId}` : `u:${(who.username ?? '').toLowerCase()}`);

export function loadPlayoffsOverview(who: Who): Promise<OverviewLoad<PlayoffsOverview>> {
  return cached(playoffsCache, keyOf(who), () => computePlayoffsOverview(who));
}

export function loadLuckOverview(who: Who): Promise<OverviewLoad<LuckOverview>> {
  return cached(luckCache, keyOf(who), () => computeLuckOverview(who));
}

async function computePlayoffsOverview(who: Who): Promise<OverviewLoad<PlayoffsOverview>> {
  const user = await resolveUser(who);
  if (!user.ok) return { status: user.status, body: { ok: false, error: user.error } };

  const skipped: OverviewSkip[] = [];
  const rows = await mapLimited(user.leagues, CONCURRENCY, async (league): Promise<PlayoffsOverviewLeague | null> => {
    const skip = (reason: string) => { skipped.push({ leagueId: league.league_id, name: league.name, reason }); return null; };
    const rosterId = await rosterOf(league.league_id, user.userId).catch(() => null);
    if (rosterId === null) return skip('no roster found for this manager');

    const load = await loadPlayoffs(league.league_id);
    let ladder: LadderRow[] | undefined;
    let phase: PlayoffsOverviewLeague['phase'];
    let detail: Pick<PlayoffsOverviewLeague, 'record' | 'status' | 'alive' | 'left' | 'choppedWeek' | 'survival'> = {};
    if (load.status === 200) {
      ladder = load.body.ladder;
      phase = load.body.phase;
      if (load.body.phase === 'regular') {
        const t = load.body.teams.find(x => x.rosterId === rosterId);
        if (t) detail = { record: t.ties ? `${t.wins}-${t.losses}-${t.ties}` : `${t.wins}-${t.losses}`, status: t.status };
      } else if (load.body.phase === 'guillotine') {
        const body = load.body;
        const t = body.teams.find(x => x.rosterId === rosterId);
        detail = {
          alive: t?.alive ?? false,
          left: body.alive,
          choppedWeek: t?.choppedWeek ?? null,
          survival: body.columns.map((c, i) => ({ label: c.label, p: t?.survive[i] ?? 0 })),
        };
      } else {
        detail = { alive: load.body.teams.some(x => x.rosterId === rosterId) };
      }
    } else if (load.body.finished) {
      ladder = load.body.finished.ladder;
      phase = 'final';
    } else {
      return skip(load.body.error);
    }
    const me = ladder?.find(r => r.rosterId === rosterId);
    if (!ladder || !me) return skip('no playoff odds for this roster');

    return {
      leagueId: league.league_id,
      name: league.name,
      rosterId,
      teamCount: ladder.length,
      playoffTeams: Math.round(ladder.reduce((s, r) => s + r.playoffs, 0)),
      phase,
      me: { playoffs: me.playoffs, semis: me.semis, final: me.final, title: me.title },
      ...(me.sure ? { sure: me.sure } : {}),
      avg: leagueAverage(ladder),
      ...detail,
    };
  });

  const leagues = rows.filter((r): r is PlayoffsOverviewLeague => r !== null)
    .sort((a, b) => b.me.title - a.me.title || b.me.playoffs - a.me.playoffs);
  return {
    status: 200,
    body: {
      user: { userId: user.userId, displayName: user.displayName },
      season: user.season,
      leagues,
      skipped,
      totals: {
        me: leagues.reduce((s, l) => addStages(s, l.me), emptyStages()),
        avg: leagues.reduce((s, l) => addStages(s, l.avg), emptyStages()),
      },
    },
  };
}

async function computeLuckOverview(who: Who): Promise<OverviewLoad<LuckOverview>> {
  const user = await resolveUser(who);
  if (!user.ok) return { status: user.status, body: { ok: false, error: user.error } };

  const skipped: OverviewSkip[] = [];
  const rows = await mapLimited(user.leagues, CONCURRENCY, async (league): Promise<LuckOverviewLeague | null> => {
    const skip = (reason: string) => { skipped.push({ leagueId: league.league_id, name: league.name, reason }); return null; };
    const rosterId = await rosterOf(league.league_id, user.userId).catch(() => null);
    if (rosterId === null) return skip('no roster found for this manager');

    const load = await loadLuck(league.league_id);
    if (load.status !== 200) return skip(load.body.error);
    const { teams, weeksCounted } = load.body;
    if (weeksCounted === 0 || teams.length === 0) return skip('no completed weeks yet');
    // Guillotine, chopped and best ball have no head-to-head wins to be lucky or unlucky about.
    if (teams.every(t => t.actualWins === 0)) return skip('no head-to-head wins (guillotine, chopped or best ball?)');
    const me = teams.find(t => t.rosterId === rosterId);
    if (!me) return skip('no roster found for this manager');

    const n = teams.length;
    const avgWins = teams.reduce((s, t) => s + t.actualWins, 0) / n;
    const rank = 1 + teams.filter(t => t.expectedWins > me.expectedWins).length;
    return {
      leagueId: league.league_id,
      name: league.name,
      rosterId,
      teamCount: n,
      weeksCounted,
      actualWins: me.actualWins,
      expectedWins: me.expectedWins,
      avgWins,
      luck: me.actualWins - me.expectedWins,
      xwRank: rank,
    };
  });

  const leagues = rows.filter((r): r is LuckOverviewLeague => r !== null).sort((a, b) => b.luck - a.luck);
  const sum = (f: (l: LuckOverviewLeague) => number) => leagues.reduce((s, l) => s + f(l), 0);
  return {
    status: 200,
    body: {
      user: { userId: user.userId, displayName: user.displayName },
      season: user.season,
      leagues,
      skipped,
      totals: {
        actualWins: sum(l => l.actualWins),
        expectedWins: sum(l => l.expectedWins),
        avgWins: sum(l => l.avgWins),
        luck: sum(l => l.luck),
      },
    },
  };
}
