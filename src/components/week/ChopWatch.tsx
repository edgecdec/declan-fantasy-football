'use client';

import * as React from 'react';
import { Alert, Box, Chip, Link, Typography } from '@mui/material';
import DataTable, { type Column } from '@/components/common/DataTable';
import type { ChopResponse, ChopTeam } from '@/lib/betting/chopTypes';
import { chopFooter, chopHeadline, isResult, meLine, pointsText, stateLabel } from '@/lib/betting/chopText';
import { pctText } from '@/lib/betting/playoffOdds';
import { leagueUrl } from '@/services/common/leagueLinks';

/**
 * Chop watch: one guillotine league's chop line for /week — every roster still in, most likely
 * chop first, with its live score, expected final and players left, and the bubble marked.
 *
 * Self-contained: it reads /api/week/chop, the same cached numbers as the bot's /chop, and polls
 * while games are on. Works whether the reader is alive, chopped or not in the league at all;
 * their row is highlighted when `myRosterId` is given.
 *
 * `week` defaults to the next chop. A past week shows its final scores and who was chopped; a
 * later week shows the simulation's chances for it.
 */

type Props = {
  leagueId: string;
  /** The reader's roster in this league, chopped or not. */
  myRosterId?: number | null;
  /** Defaults to the week of the next chop. */
  week?: number | null;
  /** How often to refresh while games are live. */
  refreshMs?: number;
};

export type ChopLoad = { data: ChopResponse; error?: undefined } | { data?: undefined; error: string };

const LIVE_REFRESH_MS = 30_000;

const TAG: Record<NonNullable<ChopTeam['tag']>, { label: string; color: 'error' | 'warning' }> = {
  block: { label: 'On the block', color: 'error' },
  bubble: { label: 'Bubble', color: 'warning' },
  chopped: { label: 'Chopped', color: 'error' },
};

function pct(p: number | null, decided: boolean): string {
  if (p === null) return '—';
  if (decided) return p >= 1 ? '100%' : '0%';
  return `${pctText(p)}%`;
}

/** One league to watch: whose roster to mark, and which week. */
export type ChopQuery = { leagueId: string; myRosterId?: number | null };

async function fetchChop(q: ChopQuery, week: number | null, signal?: AbortSignal): Promise<ChopLoad> {
  const params = new URLSearchParams({ leagueId: q.leagueId });
  if (q.myRosterId !== null && q.myRosterId !== undefined) params.set('rosterId', String(q.myRosterId));
  if (week) params.set('week', String(week));
  try {
    const res = await fetch(`/api/week/chop?${params}`, { signal });
    const body = (await res.json()) as ChopResponse | { ok: false; error: string };
    return body.ok ? { data: body } : { error: body.error };
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    return { error: 'Could not load the chop odds.' };
  }
}

/**
 * Chop odds for several leagues at once, keyed by league id, refreshed while any of them is live.
 * One hook for a list, so a table of leagues does not need one component per row to fetch.
 */
export function useChopOdds(queries: ChopQuery[], week: number | null = null, refreshMs = LIVE_REFRESH_MS): Map<string, ChopLoad> {
  const [loads, setLoads] = React.useState<Map<string, ChopLoad>>(new Map());
  // A stable key, so a new array with the same leagues does not refetch.
  const key = queries.map(q => `${q.leagueId}:${q.myRosterId ?? ''}`).join(',');
  const fetchAll = React.useCallback(async (signal?: AbortSignal) => {
    const list = key ? key.split(',').map(k => {
      const [leagueId, r] = k.split(':');
      return { leagueId, myRosterId: r ? Number(r) : null };
    }) : [];
    try {
      const results = await Promise.all(list.map(async q => [q.leagueId, await fetchChop(q, week, signal)] as const));
      setLoads(new Map(results));
    } catch {
      // Aborted: the component moved on to other leagues or another week.
    }
  }, [key, week]);

  React.useEffect(() => {
    const ac = new AbortController();
    void fetchAll(ac.signal);
    return () => ac.abort();
  }, [fetchAll]);

  const live = [...loads.values()].some(l => l.data?.state === 'live');
  React.useEffect(() => {
    if (!live) return;
    const id = setInterval(() => { void fetchAll(); }, refreshMs);
    return () => clearInterval(id);
  }, [live, refreshMs, fetchAll]);

  return loads;
}

export default function ChopWatch({ leagueId, myRosterId = null, week = null, refreshMs = LIVE_REFRESH_MS }: Props) {
  const queries = React.useMemo(() => [{ leagueId, myRosterId }], [leagueId, myRosterId]);
  const load = useChopOdds(queries, week, refreshMs).get(leagueId);
  if (!load) return <Typography variant="body2" color="text.secondary">Loading chop odds…</Typography>;
  if (load.error !== undefined) return <Alert severity="info" variant="outlined">{load.error}</Alert>;
  return <ChopWatchTable data={load.data} />;
}

/** The table on its own, for a caller that already has the response. */
export function ChopWatchTable({ data }: { data: ChopResponse }) {
  const result = isResult(data);
  const upcoming = data.state === 'upcoming';
  const decided = result || data.state === 'final';
  const me = meLine(data);
  const myId = data.me?.rosterId ?? null;
  const last = data.chopped[0];

  const columns: Column<ChopTeam>[] = [
    {
      id: 'name',
      label: 'Team',
      render: t => (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
          <Typography variant="body2" sx={{ fontWeight: t.rosterId === myId ? 700 : 500 }}>{t.name}</Typography>
          {t.rosterId === myId ? <Chip size="small" label="You" color="primary" variant="outlined" /> : null}
          {t.tag ? <Chip size="small" label={TAG[t.tag].label} color={TAG[t.tag].color} /> : null}
        </Box>
      ),
    },
    {
      id: 'pChop',
      label: result ? 'Chopped' : `Chop wk${data.week}`,
      numeric: true,
      tooltip: result
        ? 'The roster with the lowest score this week.'
        : 'Chance of the lowest score this week: live scores plus a projection of what is still to play.',
      render: t => (result ? (t.pChop >= 1 ? 'Yes' : '') : pct(t.pChop, decided)),
    },
    ...(upcoming ? [] : [{
      id: 'banked',
      label: result ? 'Score' : 'Live',
      numeric: true,
      render: (t: ChopTeam) => pointsText(t.banked),
    } satisfies Column<ChopTeam>]),
    ...(result ? [] : [{
      id: 'projected',
      label: 'Proj',
      numeric: true,
      tooltip: upcoming ? 'A full-week projection for the current best lineup.' : 'Expected final score: banked plus what is still to come.',
      render: (t: ChopTeam) => pointsText(t.projected),
    } satisfies Column<ChopTeam>]),
    ...(result || upcoming ? [] : [{
      id: 'playersLeft',
      label: 'Left',
      numeric: true,
      tooltip: 'Starters whose games have not finished.',
      render: (t: ChopTeam) => `${t.playersLeft}/${t.playersTotal}`,
    } satisfies Column<ChopTeam>]),
    ...(data.nextWeek !== null && data.teams.some(t => t.pChopNext !== null) ? [{
      id: 'pChopNext',
      label: `Wk${data.nextWeek}`,
      numeric: true,
      tooltip: `Chance of being chopped in week ${data.nextWeek}, from here.`,
      sortValue: (t: ChopTeam) => t.pChopNext ?? -1,
      render: (t: ChopTeam) => pct(t.pChopNext, false),
    } satisfies Column<ChopTeam>] : []),
    ...(result ? [] : [{
      id: 'win',
      label: 'Win',
      numeric: true,
      tooltip: 'Chance of being the last one standing.',
      sortValue: (t: ChopTeam) => t.win ?? -1,
      render: (t: ChopTeam) => pct(t.win, data.alive === 1),
    } satisfies Column<ChopTeam>]),
  ];

  return (
    <Box>
      <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 1, flexWrap: 'wrap', mb: 0.5 }}>
        <Link href={leagueUrl(data.league.leagueId)} target="_blank" rel="noopener noreferrer" variant="subtitle1" sx={{ fontWeight: 700 }}>
          {data.league.name}
        </Link>
        <Chip size="small" label={`Week ${data.week} · ${stateLabel(data).toLowerCase()}`} color={data.state === 'live' ? 'success' : 'default'} variant="outlined" />
        <Typography variant="body2" color="text.secondary">
          {`${data.alive} of ${data.teamsTotal} ${result ? 'played' : 'left'} · ${chopHeadline(data)}`}
        </Typography>
      </Box>
      {me ? <Typography variant="body2" sx={{ mb: 1, fontWeight: 600 }} color={data.me?.alive ? 'primary' : 'text.secondary'}>{me}</Typography> : null}
      <DataTable
        data={data.teams}
        columns={columns}
        keyField={t => String(t.rosterId)}
        defaultSortBy="pChop"
        defaultSortOrder="desc"
        defaultRowsPerPage={25}
        minWidth={520}
        rowSx={t => (t.rosterId === myId ? { bgcolor: 'action.selected' } : undefined)}
        // On a phone, the team and its tags, then its numbers on one line that wraps.
        mobileRow={t => (
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.25 }}>
            {columns[0].render?.(t)}
            <Box sx={{ display: 'flex', columnGap: 1.5, rowGap: 0, flexWrap: 'wrap', fontVariantNumeric: 'tabular-nums' }}>
              {columns.slice(1).map(c => (
                <Typography key={c.id} variant="caption" color="text.secondary" component="span">
                  {c.label}{' '}
                  <Box component="span" sx={{ color: 'text.primary', fontWeight: 600 }}>{c.render?.(t)}</Box>
                </Typography>
              ))}
            </Box>
          </Box>
        )}
      />
      <Typography variant="caption" color="text.secondary" component="div">
        {chopFooter(data)}
        {last ? ` · chopped so far ${data.chopped.length}, last ${last.name} in week ${last.week}` : ''}
        {data.bestBall ? ' · best ball' : ''}
      </Typography>
    </Box>
  );
}
