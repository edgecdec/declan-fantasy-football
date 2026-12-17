'use client';

import * as React from 'react';
import { Paper, Typography, Avatar, Box } from '@mui/material';
import DataTable, { type Column } from '@/components/common/DataTable';
import { ALL_ROWS } from '@/components/common/tableSort';
import { LeagueBenchmarkResult, OFFENCE_POSITIONS } from '@/services/stats/positionalBenchmarks';

const RAINBOW_BG = 'linear-gradient(90deg, red, orange, yellow, green, dodgerblue, blueviolet, red)';

type ManagerRow = {
  userId: string;
  displayName: string;
  avatar: string;
  /** Efficiency diff vs league avg per position */
  posDiff: Record<string, number>;
  /** Total efficiency diff across all positions */
  totalDiff: number;
};

function buildRows(result: LeagueBenchmarkResult, positions: string[]): ManagerRow[] {
  return Object.entries(result.allRosterStats).map(([userId, posStats]) => {
    const meta = result.rosterMeta[userId];
    let totalDiff = 0;
    const posDiff: Record<string, number> = {};
    for (const pos of positions) {
      const user = posStats[pos]?.avgPointsPerStarter || 0;
      const league = result.leagueAverageStats[pos]?.avgPointsPerStarter || 0;
      const diff = user - league;
      posDiff[pos] = diff;
      totalDiff += diff;
    }
    return {
      userId,
      displayName: meta?.displayName || 'Unknown',
      avatar: meta?.avatar || '',
      posDiff,
      totalDiff,
    };
  });
}

const colorForDiff = (diff: number) => diff > 0 ? 'success.main' : diff < 0 ? 'error.main' : 'text.secondary';
const signed = (n: number) => `${n > 0 ? '+' : ''}${n.toFixed(1)}`;

export default function LeagueEfficiencyTable({
  result, currentUserId,
}: {
  result: LeagueBenchmarkResult;
  currentUserId?: string;
}) {
  // The league's own positions: an IDP league adds DL, LB and DB.
  const positions = result.positions ?? OFFENCE_POSITIONS;
  const rows = React.useMemo(() => buildRows(result, positions), [result, positions]);

  const columns = React.useMemo<Column<ManagerRow>[]>(() => [
    {
      id: 'displayName',
      label: 'Manager',
      render: row => (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <Avatar src={row.avatar ? `https://sleepercdn.com/avatars/${row.avatar}` : undefined} sx={{ width: 24, height: 24 }}>
            {row.displayName[0]}
          </Avatar>
          {row.displayName}
        </Box>
      ),
    },
    ...positions.map<Column<ManagerRow>>(pos => ({
      id: `posDiff.${pos}`,
      label: pos,
      numeric: true,
      render: row => (
        <Box component="span" sx={{ color: colorForDiff(row.posDiff[pos]), fontWeight: 600 }}>
          {signed(row.posDiff[pos])}
        </Box>
      ),
    })),
    {
      id: 'totalDiff',
      label: 'Total',
      numeric: true,
      render: row => (
        <Box component="span" sx={{ color: colorForDiff(row.totalDiff), fontWeight: 700 }}>
          {signed(row.totalDiff)}
        </Box>
      ),
    },
  ], [positions]);

  return (
    <Paper sx={{ p: 2 }}>
      <Typography variant="h6" sx={{ mb: 2 }}>Positional Efficiency vs League Average (per starter)</Typography>
      <DataTable
        data={rows}
        columns={columns}
        keyField="userId"
        defaultSortBy="totalDiff"
        defaultSortOrder="desc"
        // One row per manager: a league fits on one page, and paging it would hide the bottom of the table.
        defaultRowsPerPage={ALL_ROWS}
        minWidth={positions.length > 6 ? 900 : 600}
        rowSx={row => row.userId === currentUserId ? {
          backgroundImage: RAINBOW_BG,
          backgroundSize: '400% 100%',
          animation: 'rainbowSlide 3.5s linear infinite',
          '@keyframes rainbowSlide': { '0%': { backgroundPosition: '0% 50%' }, '100%': { backgroundPosition: '400% 50%' } },
          '& .MuiTableCell-root': { bgcolor: 'transparent', fontWeight: 700 },
        } : undefined}
      />
    </Paper>
  );
}
