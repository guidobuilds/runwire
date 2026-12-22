import { realpath } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { AdapterContext, Known, SessionBundle } from '@runwire/core';
import { makeDiagnostic } from '@runwire/core';
import { computeBundle, HARNESS_ID } from './compute';
import { resolveProject } from './project';
import { readRollout } from './records';

type ExtraHomes = (ctx: AdapterContext) => string[] | Promise<string[]>;

const ROLLOUT_FILE = /^rollout-.*?([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.jsonl(\.zst)?$/;

type Rollout = {
  uuid: string;
  path: string;
  compressed: boolean;
  sizeBytes: number;
  mtimeMs: number;
};

async function realLocation(path: string): Promise<string> {
  try {
    return await realpath(path);
  } catch {
    return resolve(path);
  }
}

async function sessionRoots(ctx: AdapterContext, extraHomes?: ExtraHomes): Promise<string[]> {
  const primary = ctx.env.CODEX_HOME || join(ctx.home, '.codex');
  const homes = [primary, ...((await extraHomes?.(ctx)) ?? [])];
  const roots = new Set<string>();
  for (const home of homes) {
    const sessions = join(home, 'sessions');
    if ((await ctx.fs.stat(sessions))?.isDirectory) roots.add(await realLocation(sessions));
  }
  return [...roots];
}

async function walk(ctx: AdapterContext, dir: string, out: Rollout[]): Promise<void> {
  const entries = [...(await ctx.fs.readdir(dir))].sort();
  for (const entry of entries) {
    const path = join(dir, entry);
    const stat = await ctx.fs.stat(path);
    if (!stat) continue;
    if (stat.isDirectory) {
      await walk(ctx, path, out);
      continue;
    }
    const match = entry.match(ROLLOUT_FILE);
    if (!match) continue;
    out.push({
      uuid: match[1] as string,
      path,
      compressed: match[2] !== undefined,
      sizeBytes: stat.sizeBytes,
      mtimeMs: stat.mtimeMs,
    });
  }
  if (!(await ctx.fs.stat(dir))?.isDirectory) {
    throw new Error(`enumerated directory vanished before its listing: ${dir}`);
  }
}

function prefer(a: Rollout, b: Rollout): number {
  if (a.compressed !== b.compressed) return a.compressed ? 1 : -1;
  if (a.sizeBytes !== b.sizeBytes) return b.sizeBytes - a.sizeBytes;
  return a.path.localeCompare(b.path);
}

function errorMessage(err: unknown): string {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === 'string'
    ? `Could not read the rollout (${code.slice(0, 60)})`
    : 'Could not read the rollout';
}

async function bundleFor(ctx: AdapterContext, rollout: Rollout): Promise<SessionBundle> {
  const source = { path: rollout.path, sizeBytes: rollout.sizeBytes, mtimeMs: rollout.mtimeMs };
  try {
    return await computeBundle({
      sessionUuid: rollout.uuid,
      source,
      content: await readRollout(ctx, rollout.path),
      resolveProject: (cwd, remote) => resolveProject({ cwd, remoteHint: remote }, { fs: ctx.fs }),
    });
  } catch (err) {
    const id = `${HARNESS_ID}:${rollout.uuid}`;
    return {
      project: { key: id, name: id, identity: 'cwd' },
      session: {
        id,
        harnessId: HARNESS_ID,
        projectKey: id,
        depth: 0,
        sourcePath: source.path,
        sourceSize: source.sizeBytes,
        sourceMtime: source.mtimeMs,
      },
      steps: [],
      diagnostics: [makeDiagnostic('error', 'source-read-failed', errorMessage(err))],
    };
  }
}

export function createDiscovery(extraHomes?: ExtraHomes) {
  return {
    async probe(ctx: AdapterContext) {
      const roots = await sessionRoots(ctx, extraHomes);
      return {
        installed: roots.length > 0,
        roots,
        notes: roots.length > 0 ? [] : ['no Codex sessions directory found'],
      };
    },

    async *discover(ctx: AdapterContext, known: Known): AsyncIterable<SessionBundle> {
      const found: Rollout[] = [];
      for (const root of await sessionRoots(ctx, extraHomes)) await walk(ctx, root, found);

      const chosen = new Map<string, Rollout>();
      for (const rollout of found) {
        const current = chosen.get(rollout.uuid);
        if (!current || prefer(rollout, current) < 0) chosen.set(rollout.uuid, rollout);
      }

      for (const rollout of [...chosen.values()].sort((a, b) => a.uuid.localeCompare(b.uuid))) {
        const previous = known.get(rollout.path);
        if (previous?.size === rollout.sizeBytes && previous.mtime === rollout.mtimeMs) continue;
        yield await bundleFor(ctx, rollout);
      }
    },
  };
}
