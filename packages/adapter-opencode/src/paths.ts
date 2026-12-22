import { join } from 'node:path';
import type { AdapterContext, SqliteReader } from '@runwire/core';

const ORIGIN_DBS = {
  current: { file: 'opencode.db', optional: false },
  legacy: { file: 'opencode-tui-v2.db', optional: false },
  openwork: { file: 'openwork-v1.db', optional: true },
} as const;

export type DbOrigin = keyof typeof ORIGIN_DBS;

export const OPENCODE_ORIGINS = Object.keys(ORIGIN_DBS) as [DbOrigin, ...DbOrigin[]];

const SOURCE_ID_PREFIX = new RegExp(`^opencode:(${OPENCODE_ORIGINS.join('|')}):`);

export function isOptionalOrigin(origin: DbOrigin): boolean {
  return ORIGIN_DBS[origin].optional;
}

export function sessionTableFor(
  origin: DbOrigin,
  tables: ReadonlySet<string>,
): 'session_v2' | 'session' | undefined {
  if (tables.has('session_v2')) return 'session_v2';
  if (tables.has('session') && !isOptionalOrigin(origin)) return 'session';
  return undefined;
}

export function opencodeDataDir(ctx: AdapterContext): string {
  return join(ctx.home, '.local', 'share', 'opencode');
}

export function opencodeDbPath(ctx: AdapterContext, origin: DbOrigin): string {
  return join(opencodeDataDir(ctx), ORIGIN_DBS[origin].file);
}

export function sourceIdFor(origin: DbOrigin, id: string): string {
  return `opencode:${origin}:${id}`;
}

export function sourceLocatorFor(ctx: AdapterContext, origin: DbOrigin): string {
  return opencodeDbPath(ctx, origin);
}

export type DbKind = 'current' | 'legacy' | 'not-opencode' | 'unreadable';

export async function detectDbKind(ctx: AdapterContext, origin: DbOrigin): Promise<DbKind> {
  const path = opencodeDbPath(ctx, origin);
  let stat: Awaited<ReturnType<AdapterContext['fs']['stat']>>;
  try {
    stat = await ctx.fs.stat(path);
  } catch (err) {
    if (!isOptionalOrigin(origin)) throw err;
    return 'unreadable';
  }
  if (!stat) return 'not-opencode';
  let reader: SqliteReader | undefined;
  try {
    reader = ctx.fs.openSqliteReadonly(path);
    const tables = reader.all<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table'",
    );
    const names = new Set(tables.map((t) => t.name));
    const table = sessionTableFor(origin, names);
    if (table === 'session_v2') return 'current';
    if (table === 'session') return 'legacy';
    return 'not-opencode';
  } catch {
    return 'unreadable';
  } finally {
    reader?.close();
  }
}

export function parseOriginFromSourceId(sourceId: string): DbOrigin | undefined {
  return SOURCE_ID_PREFIX.exec(sourceId)?.[1] as DbOrigin | undefined;
}

export function parseIdFromSourceId(sourceId: string): string | undefined {
  const prefix = SOURCE_ID_PREFIX.exec(sourceId)?.[0];
  return prefix === undefined ? undefined : sourceId.slice(prefix.length);
}
