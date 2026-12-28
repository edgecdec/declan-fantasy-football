'use client';

import * as React from 'react';
import { Box, Tooltip, Typography } from '@mui/material';
import MatchupMeter from '@/components/betting/MatchupMeter';
import { MARKET_SIDE_COLORS } from '@/constants/colors';
import { formatProjection, formatScore, formatWinProbability } from '@/services/common/formatPoints';

/**
 * A head-to-head scoreboard: names flanking centred scores, mirrored inward.
 *
 * The previous layout put "You" and "Opponent" in separate table columns, which made the
 * reader join two numbers separated by other content to answer the only question they had.
 * Here the two scores sit against each other in the middle with the names turned inward, so
 * the comparison is a single glance and the gap between the numbers IS the margin.
 *
 * The probability bar sits directly beneath and spans the same width, so its split lines up
 * with the names above it — left segment under the left name. That is also why the bar draws
 * without its own inline labels: the names are already there, and the meter only shows an
 * inline label above a width threshold, so on a lopsided line one name would appear and the
 * other would not.
 */

type Props = {
  leftName: string;
  rightName: string;
  leftScore: number;
  rightScore: number;
  leftProjected: number;
  rightProjected: number;
  /** Probability the LEFT side wins. */
  leftWinProbability: number;
  /** Starters who can still score, per side. */
  leftToPlay?: number;
  rightToPlay?: number;
  /** Dims everything once the matchup is decided. */
  final?: boolean;
  /** Replaces the players-left caption, e.g. when this week is over but its round is not. */
  statusText?: string;
  /** Marks which side is the viewer, so a long list is scannable. */
  leftIsYou?: boolean;
  /** One small line under everything: a two-week round's legs, "wk14 185.4–162.1 · wk15 0.0–0.0". */
  footnote?: string | null;
};

function SideName({
  name, side, isYou, leading, color,
}: {
  name: string; side: 'left' | 'right'; isYou?: boolean; leading: boolean; color: string;
}) {
  const swatch = (
    // Ties the name to its segment of the bar below, so identity does not rest on which
    // side of the row you are on. Always on the inward edge, next to the score.
    <Box sx={{ width: 8, height: 8, borderRadius: '2px', bgcolor: color, flexShrink: 0 }} />
  );
  const label = (
    <Typography
      variant="body2"
      noWrap
      title={name}
      sx={{
        fontWeight: leading ? 700 : 400,
        color: leading ? 'text.primary' : 'text.secondary',
        overflow: 'hidden', textOverflow: 'ellipsis', minWidth: 0,
      }}
    >
      {isYou ? 'You' : name}
    </Typography>
  );

  return (
    <Box
      sx={{
        display: 'flex', alignItems: 'center', gap: 0.6, minWidth: 0,
        // Both sides hug the centre so the names sit against the scores rather than
        // drifting to the outer edges of a wide cell. Explicit child order rather than
        // row-reverse: with row-reverse the main axis flips, so `flex-start` aligns to the
        // RIGHT — which is what pushed the right-hand name away from the score.
        justifyContent: side === 'left' ? 'flex-end' : 'flex-start',
      }}
    >
      {side === 'left' ? <>{label}{swatch}</> : <>{swatch}{label}</>}
    </Box>
  );
}

export default function MatchupScoreboard({
  leftName, rightName, leftScore, rightScore, leftProjected, rightProjected,
  leftWinProbability, leftToPlay, rightToPlay, final = false, statusText, leftIsYou = false, footnote = null,
}: Props) {
  const margin = leftScore - rightScore;
  const leftLeading = margin > 0;
  const rightLeading = margin < 0;

  return (
    // 300 keeps a table row's bar a readable length; a phone row is narrower than that.
    <Box sx={{ opacity: final ? 0.7 : 1, minWidth: { xs: 0, sm: 300 }, maxWidth: 400, mx: 'auto' }}>
      <Box
        sx={{
          display: 'grid',
          // Names take the slack; the score block stays a fixed centred width so scores
          // line up vertically down the whole table rather than drifting with name length.
          // It may grow, never wrap: two three-digit scores (a late Sunday, or a two-week
          // round's aggregate) are wider than 104px, and wrapped they read as two rows.
          gridTemplateColumns: 'minmax(0, 1fr) minmax(104px, max-content) minmax(0, 1fr)',
          alignItems: 'center',
          columnGap: 1,
        }}
      >
        <SideName
          name={leftName} side="left" isYou={leftIsYou}
          leading={leftLeading} color={MARKET_SIDE_COLORS.a}
        />

        <Box sx={{ textAlign: 'center', lineHeight: 1.15 }}>
          <Typography component="div" variant="body1" sx={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
            <Box component="span" sx={{ fontWeight: leftLeading ? 700 : 500 }}>
              {formatScore(leftScore)}
            </Box>
            <Box component="span" sx={{ color: 'text.disabled', mx: 0.6 }}>–</Box>
            <Box component="span" sx={{ fontWeight: rightLeading ? 700 : 500 }}>
              {formatScore(rightScore)}
            </Box>
          </Typography>
          <Tooltip title="Projected final score for each side">
            <Typography
              variant="caption"
              color="text.secondary"
              sx={{ fontVariantNumeric: 'tabular-nums' }}
            >
              {formatProjection(leftProjected)} – {formatProjection(rightProjected)} proj
            </Typography>
          </Tooltip>
        </Box>

        <SideName
          name={rightName} side="right"
          leading={rightLeading} color={MARKET_SIDE_COLORS.b}
        />
      </Box>

      <Box sx={{ mt: 0.6 }}>
        <MatchupMeter
          probA={leftWinProbability}
          nameA={leftIsYou ? 'You' : leftName}
          nameB={rightName}
          muted={final}
          showLabels={false}
        />
      </Box>

      <Box
        sx={{
          display: 'grid', gridTemplateColumns: '1fr auto 1fr',
          columnGap: 1, mt: 0.3,
        }}
      >
        <Typography variant="caption" color="text.secondary" sx={{ textAlign: 'right' }}>
          {formatWinProbability(leftWinProbability, final)}
        </Typography>
        {/* Yet-to-play is the context that decides how to read a lead at all: 40 points up
            with nobody left is over, 40 up with eight to play is not. */}
        <Typography variant="caption" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>
          {final
            ? 'final'
            : statusText ?? (leftToPlay != null && rightToPlay != null
              ? `${leftToPlay} v ${rightToPlay} left to play`
              : '')}
        </Typography>
        <Typography variant="caption" color="text.secondary">
          {formatWinProbability(1 - leftWinProbability, final)}
        </Typography>
      </Box>
      {footnote && (
        <Typography
          variant="caption"
          color="text.disabled"
          component="div"
          sx={{ textAlign: 'center', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}
        >
          {footnote}
        </Typography>
      )}
    </Box>
  );
}
