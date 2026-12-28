import { findAccountByDiscordId } from '@/lib/betting/accounts';
import {
  buildRoundSides, pairsFromRows, roundFor, roundPairs, roundProbability, weekMarkets,
} from '@/lib/betting/playoffRound';
import { roundWeeks, winnersPath, type BracketMatch } from '@/lib/betting/playoffBracket';
import { loadGames, loadPlayoffs, type CurrentRound } from '@/lib/betting/playoffsData';
import type { MarketSide, MarketsResult } from '@/services/betting/matchupMarkets';
import { classifyWeek } from '@/services/week/playoffStage';
import { statusFor } from '@/services/week/weeklyOutlook';
import { loadSurvival } from '@/services/week/survival';
import { SleeperService } from '@/services/sleeper/sleeperService';
import {
  GET as nflGames,
  espnTeamCode,
  type NflGamesResponse,
} from '@/app/api/betting/nfl-games/route';

/**
 * One manager's matchup for a week, as the This Week page models it.
 *
 * Runs the SAME `buildMatchupMarkets` the page runs in the browser, so the bot's win probability,
 * projections and slot comparison cannot drift from what the site shows. Shared by the JSON route
 * and the image route, so the picture and the numbers beside it are one computation.
 *
 * Who to show is one of, in order of precedence:
 *   rosterId       — exact, used by the buttons once the matchup is already resolved
 *   discordUserId  — a linked Discord user, via their Declan Dollars account
 *   player         — a Sleeper display name, username or team name
 *
 * A player who is not in the league is a 404 with error `not_in_league`, which the bot reads as
 * "try the next league in this channel" rather than as a failure.
 *
 * A playoff round that spans two weeks (playoff_round_type 1 or 2) is decided on the sum, so it is
 * shown as one matchup: the response carries `round` — both weeks, banked, live and to come — and
 * `winProbability` is the ROUND's, read from the same priced round /playoffs simulates its current
 * round on (loadPlayoffs → CurrentRound). That is what makes the two commands agree: not a second
 * model kept in step, the same numbers. The lineup shown is still one week's, the requested one.
 */
export type MatchupLoad = { status: number; body: Record<string, unknown> };

export async function loadMatchup(params: URLSearchParams): Promise<MatchupLoad> {
  const leagueId = params.get('leagueId');
  if (!leagueId) return { status: 400, body: { ok: false, error: 'leagueId is required.' } };

  const league = await SleeperService.getLeague(leagueId);
  if (!league) return { status: 404, body: { ok: false, error: 'League not found.' } };

  let week = Number(params.get('week'));
  if (!Number.isInteger(week) || week <= 0) {
    const state = await SleeperService.getNflState();
    week = Number(state?.week) || 1;
  }

  const [rosters, users] = await Promise.all([
    SleeperService.getRosters(leagueId),
    SleeperService.getLeagueUsers(leagueId),
  ]);

  const rosterId = await resolveRoster(params, rosters, users);
  if (rosterId === null) {
    return {
      status: 404,
      body: { ok: false, error: 'not_in_league', league: { leagueId, name: league.name } },
    };
  }

  // The scoreboard for THIS week, through the same proxy the page uses. Calling the handler
  // directly rather than over HTTP, since the browser path's relative URL means nothing here.
  const games = (await nflGames(
    new Request(`http://local/api/betting/nfl-games?season=${league.season}&week=${week}`),
  )
    .then(r => r.json())
    .catch(() => null)) as NflGamesResponse | null;
  if (!games?.ok) return { status: 502, body: { ok: false, error: 'NFL scoreboard unavailable.' } };

  const base = { ok: true, league: { leagueId, name: league.name, season: league.season }, week, rosterId };
  const owner = rosters.find(r => r.roster_id === rosterId)?.owner_id;
  const ownName = users.find(u => u.user_id === owner)?.display_name ?? `Roster ${rosterId}`;

  /*
   * Guillotine, chopped and survivor give every roster its own matchup, so there is no opponent.
   * What there is instead is the chop: how far this roster is from the lowest score, and its chance
   * of being it. Priced before the head-to-head markets, which would build a waiver pool and price
   * every side only to find nothing to pair.
   */
  const survival = await loadSurvival(leagueId, week, rosterId, games).catch(() => null);
  if (survival) {
    return { status: 200, body: { ...base, displayName: ownName, headToHead: false, survival } };
  }

  const round = await multiWeekRound(league, week, rosterId, games);
  const priced = round?.display ?? await weekMarkets(leagueId, week, games);
  const market = priced?.markets.find(m => m.a.rosterId === rosterId || m.b.rosterId === rosterId);

  if (!market) {
    // No pairing and no survival picture either (a bye week, or a league Sleeper cannot price).
    // Said plainly rather than 404'd: the player IS in the league, and "not found" would be a lie.
    return { status: 200, body: { ...base, displayName: ownName, headToHead: false } };
  }

  const iAmA = market.a.rosterId === rosterId;
  const me = iAmA ? market.a : market.b;
  const them = iAmA ? market.b : market.a;
  const scored = me.distribution.banked > 0 || them.distribution.banked > 0;
  const anyPlaying = [...me.starters, ...them.starters].some(s => s.gameState === 'in');
  const weekStatus = statusFor(market.remainingMinutes, scored, anyPlaying);

  // In a two-week round the number that matters is the round's, from the round model /playoffs uses.
  const roundP = round && round.opponentId === them.rosterId ? round.p : null;

  return {
    status: 200,
    body: {
      ...base,
      displayName: me.displayName,
      headToHead: true,
      // The model's probability, unclamped — the same one the page shows, not the betting price.
      winProbability: roundP ?? (iAmA ? market.probA : 1 - market.probA),
      remainingMinutes: market.remainingMinutes,
      // The shown week's state; a two-week round's own is `round.status`.
      status: weekStatus,
      me: side(me, games),
      opponent: side(them, games),
      ...(round && roundP !== null ? { round: round.view } : {}),
    },
  };
}

type LeagueHead = { league_id: string; season: string; settings: { playoff_week_start?: number; playoff_round_type?: number; [key: string]: unknown } };

/**
 * This roster's multi-week playoff round, if the week asked for is in one, with the matchup model for
 * the week to show. Null for everything else (the regular season, one-week rounds, a week Sleeper
 * pairs differently from the next), which keeps the one-week path exactly as it was.
 *
 *  - the bracket's CURRENT round: the round /playoffs priced and simulated on (loadPlayoffs), so the
 *    chance is the same number /playoffs prints;
 *  - a round already played (an earlier two-week round, or the final once it is decided and
 *    /playoffs has stopped pricing): Sleeper's points summed over its weeks, settled.
 */
async function multiWeekRound(league: LeagueHead, week: number, rosterId: number, games: NflGamesResponse) {
  const start = Number(league.settings?.playoff_week_start ?? 0);
  const roundType = Number(league.settings?.playoff_round_type ?? 0);
  if (!start || week < start || roundType === 0) return null;

  // Which round this is, read from the brackets the way the This Week page reads them — before
  // anything expensive, so a one-week playoff round never runs the bracket simulation for nothing.
  const [winners, losers] = await Promise.all([
    SleeperService.getWinnersBracket(league.league_id).catch(() => null),
    SleeperService.getLosersBracket(league.league_id).catch(() => null),
  ]);
  const stage = classifyWeek({ settings: league.settings, week, rosterId, winners, losers, hasGame: true });
  // A game in neither bracket decides nothing, so there is no round to sum it into.
  if (stage.kind !== 'game' || stage.legs < 2 || stage.label === 'Playoff-week game') return null;
  const weeks = Array.from({ length: stage.legs }, (_, i) => week - stage.leg + 1 + i);

  const po = await loadPlayoffs(league.league_id).catch(() => null);
  const current = po?.status === 200 && po.round && po.round.weeks.join() === weeks.join() ? po.round : null;
  let round: CurrentRound | null = current;
  let picked = current ? roundFor(current, rosterId, week, stage.label) : null;
  if (!picked) {
    /*
     * Not a round /playoffs has a number for. One that is over is read off Sleeper's scores — over
     * by the calendar, or by the bracket already naming its winner, which can come before Sleeper's
     * week moves on. One still being played is priced here the same way, from the matchup model,
     * rather than shown as one week: that would put back the very bug this view exists to fix.
     */
    const nflWeek = Number((await SleeperService.getNflState().catch(() => null))?.week) || 0;
    const decided = po?.status === 409 || weeks.every(w => w < nflWeek) || bracketDecided(league, week, rosterId, winners ?? [], losers ?? []);
    round = decided
      ? await settledRound(league.league_id, weeks, winners ?? [])
      : await unpricedRound(league, weeks, nflWeek || week);
    picked = round ? roundFor(round, rosterId, week, stage.label) : null;
  }
  if (!round || !picked) return null;

  // The week shown: the very markets the round was priced on where it has them (this week and
  // later), the matchup model through the same 30-second window for an earlier week.
  const display = round.markets.get(week) ?? await weekMarkets(league.league_id, week, games).catch(() => null);
  return { ...picked, display };
}

/** The bracket has written a winner for this roster's game in the round this week belongs to. */
function bracketDecided(league: LeagueHead, week: number, rosterId: number, winners: BracketMatch[], losers: BracketMatch[]): boolean {
  const path = winnersPath(winners);
  if (path.length === 0) return false;
  const rounds = Math.max(...path.map(m => m.r));
  const r = roundWeeks(Number(league.settings.playoff_week_start), Number(league.settings.playoff_round_type ?? 0), rounds)
    .findIndex(ws => ws.includes(week)) + 1;
  return [...winners, ...losers].some(m => m.r === r && (m.t1 === rosterId || m.t2 === rosterId) && m.w != null);
}

/**
 * A round still being played when /playoffs cannot price it (Sleeper unavailable, a bracket it
 * refuses): settled weeks from Sleeper, this week and later ones from the matchup model. Null unless
 * every week to come priced — without the season model there is nothing honest to put in its place.
 */
async function unpricedRound(league: LeagueHead, weeks: number[], currentWeek: number): Promise<CurrentRound | null> {
  const past = weeks.filter(w => w < currentWeek);
  const rows = await Promise.all(past.map(w => SleeperService.getMatchups(league.league_id, w).catch(() => [])));
  const settled = new Map<string, number>();
  rows.forEach((rs, i) => {
    for (const r of rs) {
      const pts = r.custom_points ?? r.points;
      if (pts != null) settled.set(`${past[i]}:${r.roster_id}`, pts);
    }
  });
  const markets = new Map<number, MarketsResult | null>();
  await Promise.all(weeks.filter(w => w >= currentWeek).map(async w => {
    const g = await loadGames(league.season, w);
    markets.set(w, g?.ok ? await weekMarkets(league.league_id, w, g).catch(() => null) : null);
  }));
  const pairs = roundPairs([
    ...rows.map(pairsFromRows),
    ...[...markets.values()].map(m => (m?.markets ?? []).map(x => [x.a.rosterId, x.b.rosterId] as [number, number])),
  ]);
  // Only pairings every week to come actually priced.
  const priced = pairs.filter(([a]) => [...markets.values()].every(m => m?.markets.some(x => x.a.rosterId === a || x.b.rosterId === a)));
  if (priced.length === 0) return null;
  const sides = buildRoundSides({ weeks, currentWeek, settled, markets, pairs: priced, seasonMean: () => null });
  const odds = (a: number, b: number): number | null => {
    const x = sides.get(a);
    const y = sides.get(b);
    return x && y ? roundProbability(x, y) : null;
  };
  return { round: 0, rounds: 0, weeks, currentWeek, sides, pairs: priced, markets, odds };
}

/**
 * A round that is over, from Sleeper's scores: every week settled (a commissioner's correction where
 * there is one), the pairings that held throughout, and a dead heat to whoever the bracket says won.
 */
async function settledRound(leagueId: string, weeks: number[], winners: BracketMatch[]): Promise<CurrentRound> {
  const rows = await Promise.all(weeks.map(w => SleeperService.getMatchups(leagueId, w).catch(() => [])));
  const settled = new Map<string, number>();
  rows.forEach((rs, i) => {
    for (const r of rs) {
      const pts = r.custom_points ?? r.points;
      if (pts != null) settled.set(`${weeks[i]}:${r.roster_id}`, pts);
    }
  });
  const pairs = roundPairs(rows.map(pairsFromRows));
  const after = weeks[weeks.length - 1] + 1;
  const sides = buildRoundSides({ weeks, currentWeek: after, settled, markets: new Map(), pairs, seasonMean: () => null });
  const odds = (a: number, b: number): number | null => {
    const x = sides.get(a);
    const y = sides.get(b);
    if (!x || !y) return null;
    const m = winners.find(g => (g.t1 === a && g.t2 === b) || (g.t1 === b && g.t2 === a));
    return roundProbability(x, y, m?.w != null ? m.w === a : undefined);
  };
  return { round: 0, rounds: 0, weeks, currentWeek: after, sides, pairs, markets: new Map(), odds };
}

/**
 * A player's game in a few characters, the line Sleeper prints under each name: the opponent, then
 * the clock or the kickoff or the final.
 */
export function gameLine(
  team: string | null,
  games: NflGamesResponse,
): { opponent: string | null; gameDetail: string | null } {
  if (!team) return { opponent: null, gameDetail: null };
  const espn = espnTeamCode(team);
  const game = games.games.find(g => g.id === games.teamToGame[espn]);
  if (!game) return { opponent: null, gameDetail: 'BYE' };
  const opponent = game.teams.find(t => t !== espn) ?? null;
  const where = opponent ? `${game.home === espn ? 'vs' : '@'} ${opponent}` : '';

  let when: string;
  if (game.state === 'post') {
    const us = game.scores?.[espn] ?? 0;
    const them = opponent ? game.scores?.[opponent] ?? 0 : 0;
    when = `${us > them ? 'W' : us < them ? 'L' : 'T'} ${us}-${them}`;
  } else if (game.state === 'in') {
    when = game.shortDetail ?? game.detail;
  } else {
    // Kickoff in Eastern time, the zone the NFL schedules in: "Mon 8:15 PM".
    when = game.startsAt
      ? new Date(game.startsAt).toLocaleString('en-US', {
          timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', minute: '2-digit',
        }).replace(',', '')
      : game.detail;
  }
  return { opponent, gameDetail: [when, where].filter(Boolean).join(' ') };
}

/**
 * A live game's state for a badge: the clock as `Q3 3:40` (`OT 5:00`, `HALF`), whether this
 * player's team has the ball, whether it is in the red zone, and `vs PHI` / `@ SEA`. Null outside a
 * live game.
 */
export function liveGame(
  team: string | null,
  games: NflGamesResponse,
): { clock: string; hasBall: boolean; redZone: boolean; where: string } | null {
  if (!team) return null;
  const espn = espnTeamCode(team);
  const game = games.games.find(g => g.id === games.teamToGame[espn]);
  if (!game || game.state !== 'in') return null;
  const detail = (game.shortDetail ?? game.detail ?? '').toLowerCase();
  const clock = detail.includes('half')
    ? 'HALF'
    : detail.startsWith('end')
      ? `END ${game.period > 4 ? 'OT' : `Q${game.period}`}`
      : `${game.period > 4 ? 'OT' : `Q${game.period}`} ${game.clock}`;
  const hasBall = game.possession === espn;
  const opponent = game.teams.find(t => t !== espn);
  const where = opponent ? `${game.home === espn ? 'vs' : '@'} ${opponent}` : '';
  return { clock, hasBall, redZone: hasBall && game.redZone === true, where };
}

function slotOut(l: MarketSide['lineup'][number], games: NflGamesResponse) {
  return {
    slot: l.slot,
    playerId: l.playerId,
    name: l.name,
    position: l.position,
    team: l.team,
    points: l.points,
    projectedPoints: l.projectedPoints,
    expectedPoints: l.expectedPoints,
    gameState: l.gameState,
    ...gameLine(l.team, games),
    live: liveGame(l.team, games),
  };
}

function side(s: MarketSide, games: NflGamesResponse) {
  const best = s.bench?.[0];
  return {
    rosterId: s.rosterId,
    displayName: s.displayName,
    teamName: s.teamName ?? null,
    avatar: s.avatar ?? null,
    banked: s.distribution.banked,
    projected: s.distribution.mean,
    playersRemaining: s.playersRemaining,
    lineup: s.lineup.map(l => slotOut(l, games)),
    // The one bench player worth a line: the best by where they are heading (see buildBench).
    bestBench: best ? slotOut(best, games) : null,
    // What the model assumes beyond the lineup as set, so a projection that disagrees with
    // Sleeper's can be explained rather than just doubted.
    assumedPromotions: s.assumedPromotions.map(p => p.name),
    assumedStreams: s.assumedStreams.map(x => x.slot),
  };
}

type Roster = { roster_id: number; owner_id: string | null; co_owners?: string[] | null };
type User = { user_id: string; display_name: string; username?: string; metadata?: { team_name?: string } };

async function resolveRoster(
  params: URLSearchParams,
  rosters: Roster[],
  users: User[],
): Promise<number | null> {
  const byOwner = (userId: string) =>
    rosters.find(r => r.owner_id === userId || r.co_owners?.includes(userId))?.roster_id ?? null;

  const rosterParam = Number(params.get('rosterId'));
  if (Number.isInteger(rosterParam) && rosterParam > 0) {
    return rosters.some(r => r.roster_id === rosterParam) ? rosterParam : null;
  }

  const discordUserId = params.get('discordUserId');
  if (discordUserId) {
    const account = findAccountByDiscordId(discordUserId);
    return account ? byOwner(account.sleeper_user_id) : null;
  }

  const player = params.get('player')?.trim().toLowerCase();
  if (!player) return null;

  // League-local names first: display name and team name are what people actually call each other.
  const local = users.find(
    u =>
      u.display_name?.toLowerCase() === player
      || u.username?.toLowerCase() === player
      || u.metadata?.team_name?.toLowerCase() === player,
  );
  if (local) return byOwner(local.user_id);

  // Then a Sleeper USERNAME, which can differ from the display name a league shows.
  const user = await SleeperService.getUser(player).catch(() => null);
  return user?.user_id ? byOwner(user.user_id) : null;
}
