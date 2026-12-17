import { roundWeeks, winnersPath, type BracketMatch } from '@/lib/betting/playoffBracket';
import { finishPlace, ordinal, standingsPlace } from '@/lib/betting/leagueList';
import type {
  HistoryGame, HistoryPerson, HistorySeason, HistorySeasonRow, LeagueHistoryData,
} from '@/lib/history/historyTypes';

/**
 * A league's whole history as one list of games, from Sleeper's per-season data.
 *
 * Every season is its own Sleeper league, chained by `previous_league_id`; managers are matched
 * across them by user id, so a renamed team is still the same rival. What counts as a game:
 *
 * - **Regular season**: the two rosters that share a `matchup_id` in a week. A week's game against
 *   the league median (`league_average_match`) has no opponent and is never one, though Sleeper's
 *   own record includes it.
 * - **Playoffs**: the winners bracket, decided by the bracket. A two-week round is one game, scored
 *   on aggregate. Games off the championship path are placement games, and the losers bracket is
 *   consolation; both are kept, labelled, so a view can leave them out of a headline record.
 * - **Guillotine** seasons have no opponents at all, so they contribute no games.
 *
 * Only finished games: a regular-season week once it is in the past, a bracket game once Sleeper
 * has recorded its winner. Commissioner corrections (`custom_points`) win over `points`.
 */

const GUILLOTINE = 3;

export type MatchupLike = { roster_id: number; matchup_id: number | null; points?: number | null; custom_points?: number | null };

export type RosterLike = {
  roster_id: number;
  owner_id?: string | null;
  settings?: {
    wins?: number; losses?: number; ties?: number; fpts?: number; fpts_decimal?: number; eliminated?: number | null;
  };
};

export type SeasonLeague = {
  league_id: string;
  name: string;
  season: string;
  status?: string;
  settings?: {
    type?: number;
    playoff_week_start?: number;
    playoff_round_type?: number;
    league_average_match?: number;
    [key: string]: unknown;
  };
};

export type SeasonInput = {
  league: SeasonLeague;
  rosters: RosterLike[];
  rosterToOwner: Record<number, string>;
  ownerNames: Record<string, string>;
  avatars?: Record<string, string | null>;
  winnersBracket: BracketMatch[];
  losersBracket: BracketMatch[];
  matchups: Map<number, MatchupLike[]>;
  /** The last week whose games are over. Everything up to it counts. */
  throughWeek: number;
};

const score = (m: MatchupLike | undefined) => (m ? (m.custom_points ?? m.points ?? 0) : 0);
/** One side scored nothing: nobody played that side, whatever the standings say. */
const forfeited = (pa: number, pb: number) => (pa === 0) !== (pb === 0);
const round2 = (n: number) => Math.round(n * 100) / 100;

/** Rounds in a bracket, counted from its games. */
export function bracketRounds(bracket: BracketMatch[]): number {
  return bracket.reduce((n, m) => Math.max(n, m.r), 0);
}

/** The weeks a season needs fetched: the regular season, then each playoff round's weeks. */
export function seasonWeeks(league: SeasonLeague, rounds: number, throughWeek: number): number[] {
  const start = league.settings?.playoff_week_start ?? 0;
  const regularEnd = start > 0 ? start - 1 : 18;
  const playoff = start > 0 ? roundWeeks(start, league.settings?.playoff_round_type ?? 0, rounds).flat() : [];
  const last = Math.min(throughWeek, Math.max(regularEnd, ...playoff));
  return Array.from({ length: Math.max(0, last) }, (_, i) => i + 1);
}

function roundLabel(r: number, rounds: number): string {
  const fromEnd = rounds - r;
  if (fromEnd === 0) return 'final';
  if (fromEnd === 1) return 'semifinal';
  if (fromEnd === 2) return 'quarterfinal';
  return `round ${r}`;
}

/** One season's finished games. */
export function seasonGames(s: SeasonInput): HistoryGame[] {
  if (s.league.settings?.type === GUILLOTINE) return [];
  const season = s.league.season;
  const owner = (rid: number | null | undefined) => (rid == null ? null : s.rosterToOwner[rid] ?? `roster:${rid}`);
  const start = s.league.settings?.playoff_week_start ?? 0;
  const regularEnd = Math.min(start > 0 ? start - 1 : 18, s.throughWeek);
  const games: HistoryGame[] = [];

  for (let week = 1; week <= regularEnd; week++) {
    const byMatchup = new Map<number, MatchupLike[]>();
    for (const m of s.matchups.get(week) ?? []) {
      if (m.matchup_id == null) continue;
      const list = byMatchup.get(m.matchup_id) ?? [];
      list.push(m);
      byMatchup.set(m.matchup_id, list);
    }
    for (const pair of byMatchup.values()) {
      if (pair.length !== 2) continue;
      const [x, y] = pair;
      const pa = round2(score(x)), pb = round2(score(y));
      // A week nobody scored in was not played: a bye week, or a season abandoned early.
      if (pa === 0 && pb === 0) continue;
      const a = owner(x.roster_id)!, b = owner(y.roster_id)!;
      const kind = forfeited(pa, pb) ? 'forfeit' : 'regular';
      games.push({ season, week, weeks: 1, kind, label: `wk${week}`, a, b, pa, pb, winner: pa > pb ? a : pb > pa ? b : null });
    }
  }

  if (start <= 0) return games;
  const rounds = bracketRounds(s.winnersBracket);
  const weeksOf = roundWeeks(start, s.league.settings?.playoff_round_type ?? 0, Math.max(rounds, bracketRounds(s.losersBracket)));
  const path = new Set(winnersPath(s.winnersBracket).map(m => m.m));
  const total = (rid: number, weeks: number[]) =>
    round2(weeks.reduce((t, w) => t + score((s.matchups.get(w) ?? []).find(m => m.roster_id === rid)), 0));

  const add = (m: BracketMatch, losers: boolean) => {
    if (m.t1 == null || m.t2 == null) return;
    const weeks = weeksOf[m.r - 1];
    if (!weeks || weeks[weeks.length - 1] > s.throughWeek) return;
    const a = owner(m.t1)!, b = owner(m.t2)!;
    const pa = total(m.t1, weeks), pb = total(m.t2, weeks);
    let kind: HistoryGame['kind'];
    let label: string;
    let winner: string | null;
    if (losers) {
      // A toilet bowl advances the lower score, so the bracket's `w` is not who won the game.
      if (pa === 0 && pb === 0) return;
      kind = 'consolation';
      label = m.p ? `consolation ${ordinal(m.p)}-place game` : 'consolation';
      winner = pa > pb ? a : pb > pa ? b : null;
    } else {
      if (m.w == null) return;
      const onPath = path.has(m.m);
      label = onPath ? roundLabel(m.r, rounds) : m.p ? `${ordinal(m.p)}-place game` : 'placement game';
      kind = forfeited(pa, pb) ? 'forfeit' : onPath ? 'playoff' : 'placement';
      // The bracket decides: on a tie Sleeper advances the higher seed.
      winner = owner(m.w);
    }
    games.push({ season, week: weeks[0], weeks: weeks.length, kind, label, a, b, pa, pb, winner });
  };
  for (const m of s.winnersBracket) add(m, false);
  for (const m of s.losersBracket) add(m, true);
  return games;
}

/** One season's standings, champion and finishing places. */
export function seasonSummary(s: SeasonInput): HistorySeason {
  const guillotine = s.league.settings?.type === GUILLOTINE;
  const owner = (rid: number) => s.rosterToOwner[rid] ?? `roster:${rid}`;
  const inBracket = new Set(s.winnersBracket.flatMap(m => [m.t1, m.t2]).filter((x): x is number => x != null));
  const hasBracket = inBracket.size > 0;
  const final = s.winnersBracket.find(m => m.p === 1);
  const complete = s.league.status === 'complete';

  let champion = final?.w != null ? owner(final.w) : null;
  let runnerUp = final?.l != null ? owner(final.l) : null;
  if (guillotine && complete) {
    // The last roster standing, and the last one chopped.
    const alive = s.rosters.filter(r => !r.settings?.eliminated);
    champion = alive.length === 1 ? owner(alive[0].roster_id) : null;
    const lastOut = [...s.rosters].filter(r => r.settings?.eliminated).sort((a, b) => (b.settings!.eliminated ?? 0) - (a.settings!.eliminated ?? 0))[0];
    runnerUp = lastOut ? owner(lastOut.roster_id) : null;
  }

  const rows: HistorySeasonRow[] = s.rosters.map(r => ({
    owner: owner(r.roster_id),
    rosterId: r.roster_id,
    record: { w: r.settings?.wins ?? 0, l: r.settings?.losses ?? 0, t: r.settings?.ties ?? 0 },
    pf: round2((r.settings?.fpts ?? 0) + (r.settings?.fpts_decimal ?? 0) / 100),
    place: standingsPlace(s.rosters, r.roster_id) ?? s.rosters.length,
    finish: guillotine ? null : finishPlace(s.winnersBracket.map(m => ({ w: m.w, l: m.l, p: m.p ?? undefined })), r.roster_id),
    playoffs: guillotine || !hasBracket ? null : inBracket.has(r.roster_id),
    chopped: r.settings?.eliminated ?? null,
  }));

  return {
    season: s.league.season,
    leagueId: s.league.league_id,
    name: s.league.name,
    guillotine,
    median: s.league.settings?.league_average_match === 1,
    complete,
    champion,
    runnerUp,
    rows,
  };
}

/**
 * One season, reduced to what /history keeps: its summary, its finished games and who was in it.
 * Small (tens of KB), and for a finished season final, so it is what gets cached per season.
 */
export type SeasonHistory = {
  summary: HistorySeason;
  games: HistoryGame[];
  /** Every owner key in the season, with that season's name (null for an orphan) and avatar. */
  owners: Record<string, { name: string | null; avatar: string | null }>;
};

export function compactSeason(s: SeasonInput): SeasonHistory {
  const owners: SeasonHistory['owners'] = {};
  for (const id of Object.values(s.rosterToOwner)) {
    owners[id] = { name: s.ownerNames[id] || null, avatar: s.avatars?.[id] ?? null };
  }
  return { summary: seasonSummary(s), games: seasonGames(s), owners };
}

/**
 * Seasons into one history, oldest first. Several leagues' seasons can be merged the same way (the
 * cross-league views do), which is why games sort by league after season and week.
 */
export function mergeSeasons(seasons: SeasonHistory[]): LeagueHistoryData {
  const ordered = [...seasons].sort((a, b) => a.summary.season.localeCompare(b.summary.season));
  const people: Record<string, HistoryPerson> = {};
  const aliases: Record<string, string[]> = {};
  for (const s of ordered) {
    for (const [id, o] of Object.entries(s.owners)) {
      // Later seasons overwrite: the name a manager goes by now.
      if (o.name) {
        people[id] = { userId: id, name: o.name, avatar: o.avatar ?? people[id]?.avatar ?? null };
        const list = (aliases[id] ??= []);
        if (!list.includes(o.name.toLowerCase())) list.push(o.name.toLowerCase());
      } else if (!people[id]) {
        people[id] = { userId: id, name: 'orphan team', avatar: null };
      }
    }
  }
  const games = ordered.flatMap(s => s.games)
    .sort((x, y) => x.season.localeCompare(y.season) || x.week - y.week || (x.league ?? '').localeCompare(y.league ?? ''));
  const latest = ordered[ordered.length - 1];
  return {
    leagueId: latest?.summary.leagueId ?? '',
    name: latest?.summary.name ?? '',
    seasons: ordered.map(s => s.summary),
    games,
    people,
    aliases,
  };
}

/** The league's history from its seasons, oldest first. */
export function buildHistory(seasons: SeasonInput[]): LeagueHistoryData {
  return mergeSeasons(seasons.map(compactSeason));
}
