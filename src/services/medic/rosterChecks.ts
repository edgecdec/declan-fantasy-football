import { starterSlotLabel } from '@/services/stats/lineupSlots';

/**
 * Roster Medic's checks for one league: what the manager can still fix before the games lock.
 *
 * Pure, so it is testable without Sleeper or a browser. The page supplies the player database and
 * the NFL game state.
 */

export type IssueType = 'critical' | 'warning' | 'info';

export type MedicIssue = {
  id: string;
  leagueId: string;
  leagueName: string;
  leagueAvatar: string;
  type: IssueType;
  message: string;
  player?: unknown;
};

export type MedicLeague = {
  league_id: string;
  name: string;
  avatar?: string | null;
  roster_positions?: string[] | null;
  settings: Record<string, unknown>;
};

export type MedicRoster = {
  players: string[] | null;
  starters: string[] | null;
  reserve?: string[] | null;
  taxi?: string[] | null;
  settings?: Record<string, unknown> | null;
};

export type MedicPlayer = { first_name?: string; last_name?: string; injury_status?: string | null };

export type GameState = 'pre' | 'in' | 'post' | 'unknown';

/** Beyond this many empty slots in one lineup, they are summarised by slot rather than listed. */
export const MAX_LISTED_EMPTY_SLOTS = 3;
/** Names shown in a summarised issue before "and N more". */
const MAX_NAMES = 5;

const nameOf = (p: MedicPlayer) => `${p.first_name ?? ''} ${p.last_name ?? ''}`.trim();

function nameList(names: string[]): string {
  if (names.length <= MAX_NAMES) return names.join(', ');
  return `${names.slice(0, MAX_NAMES).join(', ')} and ${names.length - MAX_NAMES} more`;
}

export function checkLeague(args: {
  league: MedicLeague;
  roster: MedicRoster;
  players: Record<string, MedicPlayer | undefined>;
  stateOf: (playerId: string) => GameState;
  /** False once every game of the week is final: an empty slot can no longer be filled. */
  anyGameLeft: boolean;
}): { issues: MedicIssue[]; locked: number } {
  const { league, roster, players, stateOf, anyGameLeft } = args;
  const issues: MedicIssue[] = [];
  let locked = 0;
  const base = {
    leagueId: league.league_id,
    leagueName: league.name,
    leagueAvatar: league.avatar || '',
  };

  // Chopped out of a guillotine league: the roster has been emptied and there is nothing to manage.
  if (Number(roster.settings?.eliminated) > 0) return { issues, locked };

  // A. Empty roster spots
  const maxRoster = Number(league.settings.max_roster_size) || 0;
  const totalPlayers = roster.players?.length || 0;
  const taxiCount = roster.taxi?.length || 0;
  const reserveCount = roster.reserve?.length || 0;
  const activeCount = totalPlayers - taxiCount - reserveCount;
  if (maxRoster > 0 && activeCount < maxRoster) {
    const open = maxRoster - activeCount;
    issues.push({
      ...base,
      id: `open-${league.league_id}`,
      type: 'info',
      message: `You have ${open} open roster spot${open > 1 ? 's' : ''}.`,
    });
  }

  // B. IR. Only as many moves as there are open IR slots: with two slots, telling a manager to move
  // twelve players there is twelve instructions of which ten cannot be followed.
  const maxIr = Number(league.settings.reserve_slots) || 0;
  const openIr = maxIr - reserveCount;
  if (maxIr > 0 && openIr > 0) {
    const eligibleStatus = ['IR', 'PUP'];
    if (league.settings.reserve_allow_out === 1) eligibleStatus.push('Out');
    if (league.settings.reserve_allow_doubtful === 1) eligibleStatus.push('Doubtful');
    if (league.settings.reserve_allow_sus === 1) eligibleStatus.push('Sus');

    const candidates = (roster.players || [])
      .filter(pid => !roster.reserve?.includes(pid) && !roster.taxi?.includes(pid))
      .map(pid => ({ pid, info: players[pid] }))
      .filter((c): c is { pid: string; info: MedicPlayer } =>
        !!c.info?.injury_status && eligibleStatus.includes(c.info.injury_status));

    if (candidates.length <= openIr) {
      for (const { pid, info } of candidates) {
        issues.push({
          ...base,
          id: `ir-${league.league_id}-${pid}`,
          type: 'warning',
          message: `Move ${nameOf(info)} (${info.injury_status}) to IR.`,
          player: info,
        });
      }
    } else {
      issues.push({
        ...base,
        id: `ir-${league.league_id}`,
        type: 'warning',
        message: `${candidates.length} players qualify for IR and you have ${openIr} open IR slot${openIr > 1 ? 's' : ''}: `
          + `${nameList(candidates.map(c => nameOf(c.info)))}.`,
      });
    }
  }

  // C. Starters. Not in best ball, where Sleeper picks every lineup from the actual scores: an empty
  // or inactive "starter" there is not the manager's to fix, and a 280-slot best-ball league listed
  // one critical issue per slot.
  if (Number(league.settings.best_ball) === 1 || !roster.starters) return { issues, locked };

  const emptyIndexes = roster.starters.flatMap((pid, i) => (pid === '0' ? [i] : []));
  // A lineup nobody has touched is ONE issue: ten identical criticals from one league would bury
  // the single actionable empty slot in another.
  const wholeLineupUnset = emptyIndexes.length > 1 && emptyIndexes.length === roster.starters.length;
  if (!anyGameLeft) {
    // Every game is final, so no empty slot can be filled any more.
    locked += wholeLineupUnset ? 1 : emptyIndexes.length;
  } else if (wholeLineupUnset) {
    issues.push({
      ...base,
      id: `start-unset-${league.league_id}`,
      type: 'critical',
      message: `Lineup not set — none of the ${emptyIndexes.length} starting slots are filled.`,
    });
  } else if (emptyIndexes.length > MAX_LISTED_EMPTY_SLOTS) {
    // Many holes: one issue that says where they are, rather than a screenful of the same line.
    const bySlot = new Map<string, number>();
    for (const i of emptyIndexes) {
      const slot = starterSlotLabel(league.roster_positions, i) ?? 'unknown';
      bySlot.set(slot, (bySlot.get(slot) ?? 0) + 1);
    }
    const where = [...bySlot].map(([slot, n]) => (n > 1 ? `${slot} ×${n}` : slot)).join(', ');
    issues.push({
      ...base,
      id: `start-empty-${league.league_id}`,
      type: 'critical',
      message: `${emptyIndexes.length} empty starting slots — ${where}.`,
    });
  } else {
    for (const i of emptyIndexes) {
      // Name the slot: "Empty starter slot detected!" said a lineup was broken but not where.
      const slot = starterSlotLabel(league.roster_positions, i);
      issues.push({
        ...base,
        id: `start-empty-${league.league_id}-${i}`,
        type: 'critical',
        message: slot
          ? `Empty ${slot} slot — nothing is set to start there.`
          : 'Empty starter slot — the league does not report which one.',
      });
    }
  }

  for (const pid of roster.starters) {
    if (pid === '0') continue;
    const info = players[pid];
    if (!info?.injury_status || !['Out', 'IR', 'PUP', 'Doubtful'].includes(info.injury_status)) continue;
    // Only while the player could still be benched. Once his game is under way or over, an
    // inactive starter is a result rather than something to fix.
    const state = stateOf(pid);
    if (state === 'in' || state === 'post') {
      locked++;
      continue;
    }
    issues.push({
      ...base,
      id: `start-inj-${league.league_id}-${pid}`,
      type: 'critical',
      message: `Starting ${nameOf(info)} is ${info.injury_status}.`,
      player: info,
    });
  }

  return { issues, locked };
}
