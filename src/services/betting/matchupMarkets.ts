import { SleeperService, SleeperLeague, SleeperMatchup } from '@/services/sleeper/sleeperService';
import { calculateProjectedPoints } from '@/services/stats/lineupOptimizer';
import { applyDefenceModel, defenceProjectedPoints, type DefenceModel } from '@/services/betting/defenceModel';
import { loadDefenceHistory, loadDefenceModel } from '@/services/betting/defenceHistory';
import { isDefenceRow } from '@/services/stats/defenceProjection';
import {
  bestAvailableLineup,
  priceWithStreamContention,
  LineupCandidate,
  StreamedSlot,
} from '@/services/betting/bestLineup';
import { BENCH_SLOTS, eligiblePositions, fantasyPosition } from '@/services/stats/lineupSlots';
import { aliveInWeek, eliminatedWeeks } from '@/services/week/leagueFormat';
import playerData from '../../../data/sleeper_players.json';
import {
  StarterInput,
  PricedSides,
  isMarketOpen,
  matchupRemainingMinutes,
  priceSides,
  sideDistribution,
  winProbability,
  SideDistribution,
  REGULATION_MINUTES,
} from '@/services/betting/liveOdds';
import type { NflGamesResponse } from '@/app/api/betting/nfl-games/route';

/**
 * Builds priced head-to-head markets for a league week.
 *
 * Runs client-side deliberately: the projection-to-points conversion needs each
 * player's position and NFL team from data/sleeper_players.json, which is 22 MB
 * and already in the client bundle for the other pages. Parsing it in the Next
 * server process on a 1.9 GB box is not worth it. When wagers arrive, the server
 * will need to price authoritatively — that wants a slim player -> team/position
 * map generated at build time, not this whole file.
 */

type PlayerRow = {
  team?: string | null;
  position?: string | null;
  fantasy_positions?: string[] | null;
  first_name?: string | null;
  last_name?: string | null;
};

const PLAYERS = (playerData as unknown as { players: Record<string, PlayerRow> }).players;

/** Sleeper team codes that differ from ESPN's. */
const TEAM_ALIASES: Record<string, string> = { WAS: 'WSH', OAK: 'LV' };

/**
 * One starting slot as the manager ACTUALLY set it, in roster order.
 *
 * Kept separate from `starters` (the priced lineup) because the two answer different
 * questions. `starters` is what the model assumes will play, with bench promotions and
 * waiver streams substituted in to price the matchup fairly. This is what is really in the
 * lineup right now — which is what you want when you open a matchup to look at the players.
 */
export type LineupSlot = {
  slot: string;
  playerId: string | null;
  name: string | null;
  position: string | null;
  /** Points scored so far. */
  points: number;
  projectedPoints: number;
  gameState: 'pre' | 'in' | 'post' | 'unknown';
  /** NFL team code, when known. */
  team: string | null;
  /**
   * Where this slot is heading: the projection before kickoff, points banked plus the unplayed
   * share of the projection during the game, the points themselves once final. Comparing two
   * slots on this rather than on points alone keeps the comparison meaningful before kickoff,
   * when every slot is 0-0, and it converges to the real result at the whistle.
   */
  expectedPoints: number;
};

export type MarketSide = {
  rosterId: number;
  ownerId: string | null;
  displayName: string;
  teamName?: string;
  avatar?: string;
  distribution: SideDistribution;
  /**
   * The lineup actually priced, including assumed promotions and streams. Exposed so
   * callers can attribute a side's projection back to individual players — which is what
   * a rooting-interest view needs.
   */
  starters: StarterInput[];
  /** The lineup as actually set, in roster-slot order. */
  lineup: LineupSlot[];
  /** Everyone rostered but not starting, best first (see buildBench). */
  bench?: LineupSlot[];
  /** Starters still capable of scoring. */
  playersRemaining: number;
  /** Bench players the model assumes will be started before kickoff. */
  assumedPromotions: { playerId: string; name: string; projectedPoints: number }[];
  /** Slots filled from waivers, priced as an averaged tier rather than a name. */
  assumedStreams: {
    slot: string;
    projectedPoints: number;
    spread: number;
    optionNames: string[];
    /**
     * The rostered player the pickup is assumed to replace, when there was one. Absent
     * means the slot was empty, which is a different claim and reads differently.
     */
    replaces?: { name: string; projectedPoints: number };
  }[];
  /** Slots nobody could fill, which genuinely score nothing. */
  unfilledSlots: string[];
};

export type MatchupMarket = {
  matchupId: number;
  a: MarketSide;
  b: MarketSide;
  /**
   * The model's probability that side A wins — unclamped, and the one to display.
   *
   * `pricing` carries a copy clamped to the quoting band, which is right for striking a price and
   * wrong for showing someone their odds of winning.
   */
  probA: number;
  pricing: PricedSides;
  /** Summed regulation minutes across distinct unfinished games. */
  remainingMinutes: number;
  open: boolean;
};

export type MarketsResult = {
  league: SleeperLeague;
  week: number;
  markets: MatchupMarket[];
  /**
   * The league-relative DEF model the week was priced with, or null when the DEF history could not
   * be loaded (DEFs then price on the repaired projection and the position shape). Carries the
   * level guard, for a UI that wants to flag a week whose DEF projections look off.
   */
  defenceModel: DefenceModel | null;
  /** True when the whole slate is done — every market settled. */
  allFinal: boolean;
};

function playerTeam(playerId: string): string | undefined {
  const team = PLAYERS[playerId]?.team;
  if (!team) return undefined;
  return TEAM_ALIASES[team] ?? team;
}

/** The fantasy position a player scores at — DB for a cornerback, which is what an IDP slot asks for. */
export function playerPosition(playerId: string): string | null {
  return fantasyPosition(PLAYERS[playerId]?.position);
}

/** True when Sleeper sets this league's lineups itself, from the whole roster. */
export function isBestBall(league: { settings?: Record<string, unknown> | null } | null | undefined): boolean {
  return league?.settings?.best_ball === 1;
}

export function playerName(playerId: string): string {
  const p = PLAYERS[playerId];
  if (!p) return playerId;
  return `${p.first_name ?? ''} ${p.last_name ?? ''}`.trim() || playerId;
}

/** One player's projection, points so far, and where his NFL game stands. */
function buildCandidate(
  playerId: string,
  actualPoints: number,
  projections: Record<string, Record<string, number>>,
  scoringSettings: Record<string, number>,
  games: NflGamesResponse,
  liveStats: Record<string, Record<string, number>>,
  defenceModel: DefenceModel | null,
): LineupCandidate {
  const team = playerTeam(playerId);
  const gameId = team ? games.teamToGame[team] : undefined;
  const game = gameId ? games.games.find(g => g.id === gameId) : undefined;
  const rawProjection = projections[playerId];
  const positions = eligiblePositions(PLAYERS[playerId]);
  const candidate: LineupCandidate = {
    playerId,
    position: playerPosition(playerId),
    ...(positions.length > 1 ? { positions } : {}),
    actualPoints,
    projectedPoints: calculateProjectedPoints(rawProjection, scoringSettings),
    // No game found (bye, free agent, unmapped code) means no upside left, and
    // the player must not be treated as swappable into an open slot.
    gameState: game ? game.state : 'unknown',
    remainingMinutes: game ? game.remainingMinutes : 0,
  };

  /*
   * A defence is priced by the league-relative DEF model (Sleeper's DEF projections double-count
   * kick-return yards, and the old shape was fitted on them), and a live one also has the
   * points-allowed bracket it has not yet earned replaced by the one its game is heading for. The
   * bracket correction goes on the expected REMAINDER, never on the banked score, so the live
   * scoreboard still matches Sleeper's to the cent.
   *
   * Shared with the betting pricing rather than reimplemented, because these two candidate
   * builders were already near-duplicates and a defence must not be worth different amounts on
   * two pages of the same site.
   */
  return applyDefenceModel(candidate, defenceModel, scoringSettings, liveStats[playerId], rawProjection)
    .candidate;
}

/**
 * The lineup we actually price for one side: locked players stay put, and every
 * still-open slot is filled with the best available not-yet-started player,
 * bench included. See bestAvailableLineup for why.
 */
function buildStarters(
  matchup: SleeperMatchup,
  rosterPositions: string[],
  projections: Record<string, Record<string, number>>,
  scoringSettings: Record<string, number>,
  games: NflGamesResponse,
  liveStats: Record<string, Record<string, number>>,
  freeAgents: LineupCandidate[],
  streamsByPosition: Map<string, number>,
  defenceModel: DefenceModel | null,
  /** Best ball: Sleeper picks from the whole roster, so IR and taxi are the only ones left out. */
  bestBall: { reserve: Set<string> } | null = null,
): {
  starters: StarterInput[];
  promoted: LineupCandidate[];
  streamed: StreamedSlot[];
  unfilledSlots: string[];
  /** Best ball: the player in each starting slot of the optimal lineup. */
  seatIds?: (string | null)[];
} {
  const starterIds = matchup.starters ?? [];
  const starterPoints = matchup.starters_points ?? [];
  const playersPoints = matchup.players_points ?? {};

  const current = starterIds.map((pid, i) =>
    !pid || pid === '0'
      ? null
      : buildCandidate(
          pid, starterPoints[i] ?? 0, projections, scoringSettings, games, liveStats, defenceModel,
        ),
  );

  const startingSet = new Set(starterIds.filter(p => p && p !== '0'));
  const bench = (matchup.players ?? [])
    .filter(pid => pid && pid !== '0' && !startingSet.has(pid) && !bestBall?.reserve.has(pid))
    .map(pid => buildCandidate(
      pid, playersPoints[pid] ?? 0, projections, scoringSettings, games, liveStats, defenceModel,
    ));

  const best = bestAvailableLineup(
    rosterPositions, current, bench, freeAgents, streamsByPosition, { bestBall: bestBall !== null },
  );

  return {
    starters: best.starters.map(c => ({
      playerId: c.playerId,
      position: c.position,
      actualPoints: c.actualPoints,
      projectedPoints: c.projectedPoints,
      gameState: c.gameState,
      remainingMinutes: c.remainingMinutes,
      extraSd: c.extraSd,
      extraVariance: c.extraVariance,
      meanAdjustment: c.meanAdjustment,
      moments: c.moments,
    })),
    promoted: best.promoted,
    streamed: best.streamed,
    unfilledSlots: best.unfilledSlots,
    ...(best.seats ? { seatIds: best.seats.map(c => c?.playerId ?? null) } : {}),
  };
}

/**
 * The lineup exactly as Sleeper reports it, aligned to the league's starting slots.
 *
 * `starters` and `starters_points` are positionally aligned to the non-bench entries of
 * `roster_positions`, which is what makes the slot labels trustworthy here — the priced
 * lineup cannot be used for this, because it returns locked players first and then fills
 * open slots, so its order carries no slot meaning.
 */
function buildLineup(
  matchup: SleeperMatchup,
  rosterPositions: string[],
  projections: Record<string, Record<string, number>>,
  scoringSettings: Record<string, number>,
  games: NflGamesResponse,
  defenceModel: DefenceModel | null,
): LineupSlot[] {
  const startingSlots = rosterPositions.filter(s => !BENCH_SLOTS.has(s));
  const ids = matchup.starters ?? [];
  const pts = matchup.starters_points ?? [];

  return startingSlots.map((slot, i) =>
    lineupEntry(slot, ids[i], pts[i] ?? 0, projections, scoringSettings, games, defenceModel),
  );
}

/** One player as a lineup row: points, projection, game state, and where the slot is heading. */
function lineupEntry(
  slot: string,
  pid: string | undefined,
  points: number,
  projections: Record<string, Record<string, number>>,
  scoringSettings: Record<string, number>,
  games: NflGamesResponse,
  defenceModel: DefenceModel | null,
): LineupSlot {
  if (!pid || pid === '0') {
    return {
      slot, playerId: null, name: null, position: null, points: 0, projectedPoints: 0,
      gameState: 'unknown' as const, team: null, expectedPoints: 0,
    };
  }
  const team = playerTeam(pid);
  const gameId = team ? games.teamToGame[team] : undefined;
  const game = gameId ? games.games.find(g => g.id === gameId) : undefined;
  // A defence shows the projection the model priced it from, so the lineup and the price agree.
  const projectedPoints = defenceModel && isDefenceRow(projections[pid])
    ? defenceProjectedPoints(projections[pid], defenceModel)
    : calculateProjectedPoints(projections[pid], scoringSettings);
  const unplayed =
    !game || game.state === 'post'
      ? 0
      : game.state === 'pre'
        ? 1
        : Math.min(1, Math.max(0, game.remainingMinutes / REGULATION_MINUTES));
  return {
    slot,
    playerId: pid,
    name: playerName(pid),
    position: playerPosition(pid),
    points,
    projectedPoints,
    gameState: game ? game.state : ('unknown' as const),
    team: PLAYERS[pid]?.team ?? null,
    // Before kickoff the projection IS the expectation; banked points only count once the game
    // has started, so a pre-game 0 does not drag it down.
    expectedPoints: game?.state === 'pre' ? projectedPoints : points + Math.max(0, projectedPoints) * unplayed,
  };
}

/**
 * The bench as lineup rows (slot `BN`), best first by where each is heading — the same
 * expected-points measure the slot edge uses, so "best bench" means the same thing before kickoff
 * (best projection) as after (most points). IR and taxi players (`notBench`) are left out: they could
 * not have been started, so "best bench" must not name one.
 */
function buildBench(
  matchup: SleeperMatchup,
  notBench: Set<string>,
  projections: Record<string, Record<string, number>>,
  scoringSettings: Record<string, number>,
  games: NflGamesResponse,
  defenceModel: DefenceModel | null,
): LineupSlot[] {
  const starters = new Set(matchup.starters ?? []);
  return (matchup.players ?? [])
    .filter(pid => pid && pid !== '0' && !starters.has(pid) && !notBench.has(pid))
    .map(pid => lineupEntry('BN', pid, matchup.players_points?.[pid] ?? 0, projections, scoringSettings, games, defenceModel))
    .sort((a, b) => b.expectedPoints - a.expectedPoints);
}

/**
 * Everyone who is not on any roster in the league — the waiver pool.
 *
 * A manager who carries no kicker all week and grabs one right before kickoff would
 * otherwise be priced as scoring zero in that slot, and one starting a projected-4
 * tight end with eight better ones unrostered would be priced as if he will not
 * notice. Both are decisions a manager really makes, at any position, so the pool is
 * every position; `bestAvailableLineup` applies the edge threshold that decides when
 * taking one is plausible.
 *
 * Still limited to players carrying a real projection for the week, which is what
 * keeps it a waiver pool rather than the whole player database.
 */
function buildFreeAgentPool(
  rosters: { players: string[] | null }[],
  projections: Record<string, Record<string, number>>,
  scoringSettings: Record<string, number>,
  games: NflGamesResponse,
  defenceModel: DefenceModel | null,
): LineupCandidate[] {
  const rostered = new Set<string>();
  for (const r of rosters) {
    for (const pid of r.players ?? []) rostered.add(pid);
  }

  const pool: LineupCandidate[] = [];
  for (const [playerId] of Object.entries(PLAYERS)) {
    if (rostered.has(playerId)) continue;
    if (!projections[playerId]) continue;
    // A free agent has no live game of its own in this pool (actualPoints 0), so an empty stats
    // object is honest rather than a shortcut.
    const c = buildCandidate(playerId, 0, projections, scoringSettings, games, {}, defenceModel);
    if (c.projectedPoints > 0) pool.push(c);
  }
  return pool;
}

/** Each roster's IR and taxi players: rostered, but unable to score. */
function reserveSets(
  rosters: { roster_id: number; reserve?: string[] | null; taxi?: string[] | null }[],
): Map<number, Set<string>> {
  return new Map(rosters.map(r => [r.roster_id, new Set([...(r.reserve ?? []), ...(r.taxi ?? [])])]));
}

/**
 * Every roster's best available lineup for a week, keyed by roster id — with no pairing.
 *
 * The same machinery buildMatchupMarkets prices with (bench promotions, waiver streams, contention
 * across the whole league), for formats where every roster has its own matchup_id: chopped,
 * guillotine, survivor. Those used to be priced off the lineup AS SET, so a bye-week or OUT starter
 * counted as zero for the elimination odds even with a healthy player on the bench.
 *
 * A roster with no starters (already eliminated) is left out. Null when the league or the week's
 * data cannot be loaded, so a caller can fall back to the lineup as set.
 */
export async function bestLineupsByRoster(
  leagueId: string,
  week: number,
  games: NflGamesResponse,
): Promise<Map<number, StarterInput[]> | null> {
  const league = await SleeperService.getLeague(leagueId);
  const scoringSettings = league?.scoring_settings;
  const rosterPositions = league?.roster_positions;
  if (!league || !scoringSettings || !rosterPositions) return null;

  const [matchups, projections, liveStats, rosters] = await Promise.all([
    SleeperService.getMatchups(leagueId, week, { skipCache: true }),
    SleeperService.getWeeklyProjections(league.season, week),
    SleeperService.getWeeklyStats(league.season, week),
    SleeperService.getRosters(leagueId),
    loadDefenceHistory(league.season, week).catch(() => null),
  ]);
  if (!matchups?.length) return null;

  const defenceModel = await loadDefenceModel({
    season: league.season, week, scoring: scoringSettings, projections, label: leagueId,
  });
  const chopped = eliminatedWeeks(rosters as { roster_id: number; settings?: Record<string, unknown> }[]);
  const live = matchups.filter(m => aliveInWeek(m, week, chopped.get(m.roster_id)));
  const bestBall = isBestBall(league);
  const reserveByRoster = reserveSets(rosters);
  // Best ball takes nobody off waivers, so the pool would be built for nothing.
  const freeAgents = bestBall
    ? []
    : buildFreeAgentPool(rosters, projections, scoringSettings, games, defenceModel);
  const lineups = priceWithStreamContention(demand =>
    live.map(m =>
      buildStarters(
        m, rosterPositions, projections, scoringSettings, games, liveStats, freeAgents, demand,
        defenceModel,
        bestBall ? { reserve: reserveByRoster.get(m.roster_id) ?? new Set() } : null,
      ),
    ),
  );
  return new Map(live.map((m, i) => [m.roster_id, lineups[i].starters]));
}

/**
 * Fetches everything a league week's markets need and prices them.
 *
 * `week` should be the week currently being played, so callers pass
 * `nflState.week` directly rather than using completedWeekCount(), which
 * deliberately excludes the in-progress week.
 */
export async function buildMatchupMarkets(
  leagueId: string,
  week: number,
  /**
   * Pre-fetched NFL game state. Supply it when pricing several leagues at once: the
   * scoreboard is identical for all of them, so fetching it per league is N round trips
   * for one answer.
   */
  sharedGames?: NflGamesResponse,
): Promise<MarketsResult | null> {
  const league = await SleeperService.getLeague(leagueId);
  if (!league) return null;

  const scoringSettings = league.scoring_settings;
  const rosterPositions = league.roster_positions;
  if (!scoringSettings || !rosterPositions) return null;

  const [matchups, projections, liveStats, rosters, users, gamesRes] = await Promise.all([
    SleeperService.getMatchups(leagueId, week, { skipCache: true }),
    SleeperService.getWeeklyProjections(league.season, week),
    // A defence's points and yards allowed so far, which the matchup feed does not carry.
    SleeperService.getWeeklyStats(league.season, week),
    SleeperService.getRosters(leagueId),
    SleeperService.getLeagueUsers(leagueId),
    sharedGames
      ? Promise.resolve(sharedGames)
      // The week being priced, explicitly. ESPN's default lags Sleeper's calendar, and taking it
      // priced week 2's lineups against week 1's finished games — a flat 50/50 on everything.
      : fetch(`/api/betting/nfl-games?season=${league.season}&week=${week}`)
          .then(r => r.json() as Promise<NflGamesResponse>),
    // Warms the memoised DEF history (shared by every league on the page) alongside the rest.
    loadDefenceHistory(league.season, week).catch(() => null),
  ]);

  if (!gamesRes?.ok) return null;

  const defenceModel = await loadDefenceModel({
    season: league.season, week, scoring: scoringSettings, projections, label: leagueId,
  });

  const ownerByRoster = new Map(rosters.map(r => [r.roster_id, r.owner_id ?? null]));
  const reserveByRoster = reserveSets(rosters);
  const userById = new Map(users.map(u => [u.user_id, u]));

  const pairs = new Map<number, SleeperMatchup[]>();
  for (const m of matchups) {
    if (m.matchup_id == null) continue;
    const list = pairs.get(m.matchup_id) ?? [];
    list.push(m);
    pairs.set(m.matchup_id, list);
  }

  const bestBall = isBestBall(league);
  const freeAgents = bestBall
    ? []
    : buildFreeAgentPool(rosters, projections, scoringSettings, gamesRes, defenceModel);

  /*
   * Every side is built together, repeatedly, until waiver contention settles — how thin the
   * tier is depends on how many teams in the LEAGUE want that position, so no side can be
   * priced in isolation. Doing it one matchup at a time with a running counter made the
   * answer depend on the order Sleeper returned the matchups.
   */
  const playablePairs = [...pairs.entries()].filter(([, sides]) => sides.length === 2);
  const orderedSides = playablePairs.flatMap(([, sides]) => sides);
  const lineups = priceWithStreamContention(demand =>
    orderedSides.map(m =>
      buildStarters(
        m, rosterPositions, projections, scoringSettings, gamesRes, liveStats, freeAgents, demand,
        defenceModel,
        bestBall ? { reserve: reserveByRoster.get(m.roster_id) ?? new Set() } : null,
      ),
    ),
  );
  const lineupByRoster = new Map(orderedSides.map((m, i) => [m.roster_id, lineups[i]]));

  const buildSide = (
    m: SleeperMatchup,
    starters: StarterInput[],
    promoted: LineupCandidate[],
    streamed: StreamedSlot[],
    unfilledSlots: string[],
    seatIds?: (string | null)[],
  ): MarketSide => {
    const ownerId = ownerByRoster.get(m.roster_id) ?? null;
    /*
     * Best ball shows the optimal lineup it priced, slot by slot. Sleeper fills its own lineup only
     * as games finish, so before kickoff the lineup as set is mostly empty and a slot comparison of
     * it contradicts the projection above it. There is no bench either: nobody chooses who starts.
     */
    const shown: SleeperMatchup = seatIds
      ? {
          ...m,
          starters: seatIds.map(id => id ?? '0'),
          starters_points: seatIds.map(id => (id ? m.players_points?.[id] ?? 0 : 0)),
        }
      : m;
    const user = ownerId ? userById.get(ownerId) : undefined;
    return {
      rosterId: m.roster_id,
      ownerId,
      displayName: user?.display_name ?? `Roster ${m.roster_id}`,
      teamName: user?.metadata?.team_name,
      avatar: user?.avatar ?? undefined,
      distribution: sideDistribution(starters),
      starters,
      lineup: buildLineup(shown, rosterPositions, projections, scoringSettings, gamesRes, defenceModel),
      ...(seatIds
        ? {}
        : { bench: buildBench(m, reserveByRoster.get(m.roster_id) ?? new Set(), projections, scoringSettings, gamesRes, defenceModel) }),
      playersRemaining: starters.filter(s => s.gameState === 'pre' || s.gameState === 'in').length,
      assumedPromotions: promoted.map(c => ({
        playerId: c.playerId,
        name: playerName(c.playerId),
        projectedPoints: c.projectedPoints,
      })),
      assumedStreams: streamed.map(s => ({
        slot: s.slot,
        projectedPoints: s.projectedPoints,
        spread: s.spread,
        optionNames: s.options.map(o => playerName(o.playerId)),
        ...(s.replaces
          ? {
              replaces: {
                name: playerName(s.replaces.playerId),
                projectedPoints: s.replaces.projectedPoints,
              },
            }
          : {}),
      })),
      unfilledSlots,
    };
  };

  const markets: MatchupMarket[] = [];

  for (const [matchupId, sides] of playablePairs) {
    const lineupA = lineupByRoster.get(sides[0].roster_id)!;
    const lineupB = lineupByRoster.get(sides[1].roster_id)!;
    const startersA = lineupA.starters;
    const startersB = lineupB.starters;

    const a = buildSide(sides[0], startersA, lineupA.promoted, lineupA.streamed, lineupA.unfilledSlots, lineupA.seatIds);
    const b = buildSide(sides[1], startersB, lineupB.promoted, lineupB.streamed, lineupB.unfilledSlots, lineupB.seatIds);

    const probA = winProbability(a.distribution, b.distribution);
    const remaining = matchupRemainingMinutes(
      [...startersA, ...startersB],
      pid => {
        const team = playerTeam(pid);
        return team ? gamesRes.teamToGame[team] : undefined;
      },
    );

    markets.push({
      matchupId,
      a,
      b,
      // The model's belief, kept alongside the price. The price is struck from a clamped copy, so a
      // consumer that wants the real probability must not read it off `pricing`.
      probA,
      pricing: priceSides(probA),
      remainingMinutes: remaining,
      open: isMarketOpen(remaining, probA),
    });
  }

  markets.sort((x, y) => x.matchupId - y.matchupId);

  return {
    league,
    week,
    markets,
    defenceModel,
    allFinal: markets.length > 0 && markets.every(m => m.remainingMinutes === 0),
  };
}
