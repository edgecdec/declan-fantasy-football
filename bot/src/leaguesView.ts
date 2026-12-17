import type { APIEmbed } from 'discord.js';
import {
  matchesFormat, matchesStatus, ordinal, phaseGroup, traitsText,
  type FormatFilter, type LeagueListRow, type LeaguesResponse, type StatusFilter,
} from '@/lib/betting/leagueList';

/**
 * /leagues as Discord messages: a readable list with each league's id in a code span, then one code
 * block of `name · id` lines that copies cleanly. Pure, so it is testable without a gateway.
 */

const COLOR = 0x5865f2;
/** Discord allows 4096 characters in an embed description and 6000 across a message's embeds. */
const MAX_DESCRIPTION = 3900;
export const MAX_MESSAGE_CHARS = 5800;

export type LeaguesFilters = { status: StatusFilter; format: FormatFilter | null };

export function filterLeagues(rows: LeagueListRow[], f: LeaguesFilters): LeagueListRow[] {
  return rows.filter(r => matchesStatus(r, f.status) && matchesFormat(r, f.format));
}

function rowLines(r: LeagueListRow, playerLabel: string | null): string[] {
  const standing = r.record ? ` · ${r.record}${r.seed ? `, ${ordinal(r.seed)}` : ''}` : '';
  const holder = playerLabel && r.holder ? ` · ${playerLabel}: **${clean(r.holder)}**` : '';
  return [
    `**${clean(r.name)}** \`${r.leagueId}\``,
    `${traitsText(r.traits)} — ${r.phaseText}${standing}${holder}`,
  ];
}

/** Names go inside bold, so the characters that would restyle the line are dropped. */
function clean(name: string): string {
  return name.replace(/[`*_~|]/g, '').replace(/\s+/g, ' ').trim() || '(unnamed)';
}

/** In a code block only a backtick can break out, so the name is otherwise kept as Sleeper has it. */
function verbatim(name: string): string {
  return name.replace(/`/g, "'").replace(/\s+/g, ' ').trim() || '(unnamed)';
}

/** Split lines into descriptions no longer than `max`, never cutting a line. */
function pack(lines: string[], max: number): string[] {
  const out: string[] = [];
  let cur = '';
  for (const line of lines) {
    if (cur && cur.length + 1 + line.length > max) {
      out.push(cur);
      cur = '';
    }
    cur = cur ? `${cur}\n${line}` : line;
  }
  if (cur) out.push(cur);
  return out;
}

/**
 * The embeds, in order: the grouped list (as many as it needs), then the ids block. A message can
 * hold several; `messages` splits them so none goes past Discord's per-message total.
 */
export function renderLeagues(data: LeaguesResponse, f: LeaguesFilters): APIEmbed[] {
  const rows = filterLeagues(data.leagues, f);
  const scope = [f.status !== 'all' ? f.status : null, f.format].filter(Boolean).join(', ');
  const title = `${data.user.displayName} — ${rows.length} league${rows.length === 1 ? '' : 's'}, ${data.season}${scope ? ` (${scope})` : ''}`;
  if (rows.length === 0) {
    return [{ title, color: COLOR, description: data.leagues.length ? 'None match those filters.' : 'No leagues this season.' }];
  }

  const playerLabel = data.player ? clean(data.player.name) : null;
  const lines: string[] = [];
  let group = '';
  for (const r of rows) {
    const g = phaseGroup(r.phase);
    if (g !== group) {
      lines.push(`${lines.length ? '\n' : ''}__${g}__`);
      group = g;
    }
    lines.push(...rowLines(r, playerLabel));
  }
  const list = pack(lines, MAX_DESCRIPTION);
  const ids = pack(rows.map(r => `${verbatim(r.name)} · ${r.leagueId}`), MAX_DESCRIPTION - 8).map(b => `\`\`\`\n${b}\n\`\`\``);

  const who = data.player
    ? `${data.player.name}${data.player.position ? ` (${[data.player.position, data.player.team].filter(Boolean).join(', ')})` : ''}`
    : null;
  return [
    ...list.map((description, i) => ({
      ...(i === 0 ? { title } : {}),
      color: COLOR,
      description,
      ...(i === 0 && who ? { footer: { text: `who has ${who} in each: you, a manager, on waivers, or FA` } } : {}),
    })),
    ...ids.map((description, i) => ({ ...(i === 0 ? { title: 'League ids' } : {}), color: COLOR, description })),
  ];
}

const embedChars = (e: APIEmbed) => (e.title?.length ?? 0) + (e.description?.length ?? 0) + (e.footer?.text.length ?? 0);

/** The embeds in messages Discord will accept: at most 10 each, and under the character total. */
export function messages(embeds: APIEmbed[]): APIEmbed[][] {
  const out: APIEmbed[][] = [];
  let cur: APIEmbed[] = [];
  let size = 0;
  for (const e of embeds) {
    const n = embedChars(e);
    if (cur.length && (cur.length === 10 || size + n > MAX_MESSAGE_CHARS)) {
      out.push(cur);
      cur = [];
      size = 0;
    }
    cur.push(e);
    size += n;
  }
  if (cur.length) out.push(cur);
  return out;
}

export type IndexPlayer = { n: string; p: string | null; t: string | null };

/**
 * Players for the `player` autocomplete, best first: names starting with what was typed, then
 * players on a team (a retired namesake rarely is), then by name. At most 25, Discord's cap.
 */
export function searchPlayers(index: Record<string, IndexPlayer>, typed: string, limit = 25): { id: string; label: string }[] {
  const q = typed.trim().toLowerCase();
  if (q.length < 2) return [];
  const hits: { id: string; p: IndexPlayer; starts: boolean }[] = [];
  for (const [id, p] of Object.entries(index)) {
    const name = p.n.toLowerCase();
    if (!name.includes(q)) continue;
    hits.push({ id, p, starts: name.startsWith(q) || name.split(' ').some(w => w.startsWith(q)) });
  }
  hits.sort((a, b) => Number(b.starts) - Number(a.starts) || Number(!!b.p.t) - Number(!!a.p.t) || a.p.n.localeCompare(b.p.n));
  return hits.slice(0, limit).map(h => ({ id: h.id, label: playerLabel(h.p) }));
}

export function playerLabel(p: IndexPlayer): string {
  const tag = [p.p, p.t ?? 'FA'].filter(Boolean).join(', ');
  return `${p.n} (${tag})`.slice(0, 100);
}

/**
 * The player id for what was submitted: an id picked from the autocomplete, or a name typed in full
 * without picking (the one on a team, if there are namesakes). Null when nothing matches.
 */
export function resolvePlayer(index: Record<string, IndexPlayer>, raw: string): string | null {
  const v = raw.trim();
  if (!v) return null;
  if (index[v]) return v;
  const q = v.toLowerCase();
  const named = Object.entries(index).filter(([, p]) => p.n.toLowerCase() === q);
  if (named.length === 0) return null;
  named.sort(([, a], [, b]) => Number(!!b.t) - Number(!!a.t));
  return named[0][0];
}
