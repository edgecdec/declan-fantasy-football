import type { WeekStage } from '@/services/week/weekSections';

/**
 * /leagues — a Sleeper user's leagues with their ids, as the bot lists them: the shape the site
 * sends, and the pure pieces (format traits, phase, order, filters) worked out from it.
 *
 * Imports only weekSections' types, so the bot can load it at runtime.
 */

/** Where a league stands for this manager, most at stake first. */
export type LeaguePhase =
  | 'final' | 'semi' | 'quarter' | 'bye'
  | 'regular' | 'predraft'
  | 'champion' | 'consolation' | 'eliminated' | 'over';

/** The /week order: playoff games first, then the regular season, then everything else. */
export const PHASE_ORDER: LeaguePhase[] = [
  'final', 'semi', 'quarter', 'bye', 'regular', 'predraft', 'champion', 'consolation', 'eliminated', 'over',
];

/** Phases still playing for something: the title, or a season that has not been decided. */
const ACTIVE: ReadonlySet<LeaguePhase> = new Set(['final', 'semi', 'quarter', 'bye', 'regular', 'predraft']);
/** Out of the running while the season goes on: knocked out, chopped, or in a consolation game. */
const OUT: ReadonlySet<LeaguePhase> = new Set(['consolation', 'eliminated']);

export type LeagueKind = 'redraft' | 'dynasty' | 'keeper' | 'guillotine';

export type LeagueTraits = {
  kind: LeagueKind;
  bestBall: boolean;
  superflex: boolean;
  idp: boolean;
  /** Points per reception: 1, 0.5, 0 … */
  ppr: number;
  teams: number;
};

export type LeagueListRow = {
  leagueId: string;
  name: string;
  traits: LeagueTraits;
  phase: LeaguePhase;
  /** "Semifinal, leg 2 of 2", "on bye; next game week 16", "chopped in week 13", "season over — 3rd". */
  phaseText: string;
  /** Regular-season record, "9-5" or "9-4-1"; null where a league has none (guillotine, pre-draft). */
  record: string | null;
  /** Standings place by record then points for: the playoff seed once the regular season is over. */
  seed: number | null;
  /** Who has the asked-for player here: "you", a manager's name, "FA", "on waivers", "not drafted". */
  holder?: string;
};

export type LeaguesResponse = {
  user: { userId: string; displayName: string };
  season: string;
  player: { id: string; name: string; position: string | null; team: string | null } | null;
  leagues: LeagueListRow[];
};

/** The minimum of a Sleeper league the traits are read from. */
export type TraitSource = {
  total_rosters?: number;
  settings?: { type?: number; best_ball?: number; num_teams?: number; [key: string]: unknown };
  roster_positions?: string[];
  scoring_settings?: Record<string, number>;
};

const IDP_SLOTS = new Set(['DL', 'LB', 'DB', 'IDP_FLEX', 'DE', 'DT', 'CB', 'S']);
const KIND_BY_TYPE: Record<number, LeagueKind> = { 1: 'keeper', 2: 'dynasty', 3: 'guillotine' };

export function leagueTraits(league: TraitSource): LeagueTraits {
  const slots = league.roster_positions ?? [];
  return {
    kind: KIND_BY_TYPE[Number(league.settings?.type ?? 0)] ?? 'redraft',
    bestBall: Number(league.settings?.best_ball ?? 0) === 1,
    superflex: slots.includes('SUPER_FLEX'),
    idp: slots.some(s => IDP_SLOTS.has(s)),
    ppr: Number(league.scoring_settings?.rec ?? 0),
    teams: Number(league.total_rosters ?? league.settings?.num_teams ?? 0),
  };
}

function pprText(ppr: number): string {
  if (ppr === 1) return 'PPR';
  if (ppr === 0) return 'standard';
  return `${ppr} PPR`;
}

/** "dynasty · best ball · superflex · IDP · 0.5 PPR · 12 teams". */
export function traitsText(t: LeagueTraits): string {
  return [
    t.kind,
    t.bestBall ? 'best ball' : null,
    t.superflex ? 'superflex' : null,
    t.idp ? 'IDP' : null,
    pprText(t.ppr),
    t.teams ? `${t.teams} teams` : null,
  ].filter(Boolean).join(' · ');
}

export function ordinal(n: number): string {
  const s = n % 100 >= 11 && n % 100 <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th';
  return `${n}${s}`;
}

export function recordText(wins: number, losses: number, ties: number): string {
  return ties ? `${wins}-${losses}-${ties}` : `${wins}-${losses}`;
}

/**
 * The phase of a league that is under way, from the week's stage as /week classifies it.
 * A finished season is decided from the bracket instead (`finishedPhase`), since there is no
 * current week to classify.
 */
export function stagePhase(stage: WeekStage): { phase: LeaguePhase; text: string } {
  if (stage.kind === 'bye') return { phase: 'bye', text: stage.label };
  if (stage.kind === 'out') return { phase: stage.label === 'season over' ? 'over' : 'eliminated', text: stage.label };
  const legs = stage.legs > 1 ? `, leg ${stage.leg} of ${stage.legs}` : '';
  if (stage.section === 'regular') {
    return { phase: 'regular', text: stage.label === 'Regular season' ? 'regular season' : stage.label };
  }
  return { phase: stage.section, text: `${stage.label}${legs}` };
}

/** Where a manager finished, from the winners bracket's placement games: 1 is the title. */
export function finishPlace(
  bracket: { w: number | null; l: number | null; p?: number }[] | null,
  rosterId: number | null,
): number | null {
  if (!bracket || rosterId === null) return null;
  for (const m of bracket) {
    if (!m.p) continue;
    if (m.w === rosterId) return m.p;
    if (m.l === rosterId) return m.p + 1;
  }
  return null;
}

/** A finished season: champion, or over with the place where there was a game to decide it. */
export function finishedPhase(place: number | null, madePlayoffs: boolean): { phase: LeaguePhase; text: string } {
  if (place === 1) return { phase: 'champion', text: 'champion' };
  if (place !== null) return { phase: 'over', text: `season over — ${ordinal(place)}` };
  return { phase: 'over', text: madePlayoffs ? 'season over' : 'season over — missed the playoffs' };
}

/** Standings place by record (a tie counts half), then points for: Sleeper's default tiebreak. */
export function standingsPlace(
  rosters: { roster_id: number; settings?: { wins?: number; losses?: number; ties?: number; fpts?: number; fpts_decimal?: number } }[],
  rosterId: number,
): number | null {
  const score = (r: (typeof rosters)[number]) => (r.settings?.wins ?? 0) + (r.settings?.ties ?? 0) / 2;
  const pf = (r: (typeof rosters)[number]) => (r.settings?.fpts ?? 0) + (r.settings?.fpts_decimal ?? 0) / 100;
  const order = [...rosters].sort((a, b) => score(b) - score(a) || pf(b) - pf(a) || a.roster_id - b.roster_id);
  const i = order.findIndex(r => r.roster_id === rosterId);
  return i >= 0 ? i + 1 : null;
}

export function sortLeagues(rows: LeagueListRow[]): LeagueListRow[] {
  const rank = (p: LeaguePhase) => PHASE_ORDER.indexOf(p);
  return [...rows].sort((a, b) => rank(a.phase) - rank(b.phase) || a.name.localeCompare(b.name));
}

export type StatusFilter = 'all' | 'active' | 'eliminated';
export type FormatFilter = LeagueKind | 'bestball' | 'superflex' | 'idp';

export function matchesStatus(row: Pick<LeagueListRow, 'phase'>, status: StatusFilter): boolean {
  if (status === 'active') return ACTIVE.has(row.phase);
  if (status === 'eliminated') return OUT.has(row.phase);
  return true;
}

export function matchesFormat(row: Pick<LeagueListRow, 'traits'>, format: FormatFilter | null): boolean {
  if (!format) return true;
  if (format === 'bestball') return row.traits.bestBall;
  if (format === 'superflex') return row.traits.superflex;
  if (format === 'idp') return row.traits.idp;
  return row.traits.kind === format;
}

/** Headings for the bot's list, in the same order as PHASE_ORDER. */
export function phaseGroup(phase: LeaguePhase): string {
  if (phase === 'final' || phase === 'semi' || phase === 'quarter' || phase === 'bye') return 'Playoffs';
  if (phase === 'regular') return 'Regular season';
  if (phase === 'predraft') return 'Not started';
  if (phase === 'champion' || phase === 'over') return 'Finished';
  return 'Out & consolation';
}

/**
 * Who has a player in a league, from its rosters: "you", the manager's name, or nobody. Nobody is
 * then "on waivers" if he was dropped inside the league's waiver window, else a free agent; in a
 * league that has not drafted, "not drafted".
 */
export function holderOf(args: {
  playerId: string;
  rosters: { roster_id: number; owner_id: string | null; players: string[] | null }[];
  myRosterId: number | null;
  nameOf: (ownerId: string | null, rosterId: number) => string;
  drafted: boolean;
  /** When he was last dropped here, ms, or null. */
  droppedAt: number | null;
  waiverMs: number;
  now: number;
}): string {
  if (!args.drafted) return 'not drafted';
  const holder = args.rosters.find(r => (r.players ?? []).includes(args.playerId));
  if (holder) return holder.roster_id === args.myRosterId ? 'you' : args.nameOf(holder.owner_id, holder.roster_id);
  if (args.droppedAt !== null && args.now - args.droppedAt < args.waiverMs) return 'on waivers';
  return 'FA';
}
