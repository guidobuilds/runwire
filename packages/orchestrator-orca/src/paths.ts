import { join } from 'node:path';
import type { AdapterContext, FsStat } from '@runwire/core';

export function orcaDataDir(ctx: AdapterContext): string {
  const override = ctx.env.ORCA_USER_DATA_PATH;
  if (override) return override;
  if (ctx.platform === 'darwin') return join(ctx.home, 'Library', 'Application Support', 'orca');
  if (ctx.platform === 'win32') {
    return join(ctx.env.APPDATA || join(ctx.home, 'AppData', 'Roaming'), 'orca');
  }
  return join(ctx.env.XDG_CONFIG_HOME || join(ctx.home, '.config'), 'orca');
}

export function orcaDbPaths(ctx: AdapterContext) {
  const dir = orcaDataDir(ctx);
  return {
    orchestration: join(dir, 'orchestration.db'),
    sessions: join(dir, 'agent-session-domain.db'),
    lastStatus: join(dir, 'agent-hooks', 'last-status.db'),
  };
}

export async function statIfPresent(
  ctx: AdapterContext,
  path: string,
): Promise<FsStat | undefined> {
  try {
    return await ctx.fs.stat(path);
  } catch {
    return undefined;
  }
}

export async function orcaCodexHomes(ctx: AdapterContext): Promise<string[]> {
  const root = join(orcaDataDir(ctx), 'codex-runtime-home');
  let names: string[];
  try {
    names = await ctx.fs.readdir(root);
  } catch {
    return [];
  }
  const homes: string[] = [];
  for (const name of [...names].sort()) {
    const home = join(root, name);
    if ((await statIfPresent(ctx, join(home, 'sessions')))?.isDirectory) homes.push(home);
  }
  return homes;
}
