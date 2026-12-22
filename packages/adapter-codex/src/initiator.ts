import type { InitiatorKind } from '@runwire/core';

const SURFACES: Record<string, string> = {
  'codex-tui': 'cli',
  codex_cli_rs: 'cli',
  'Codex Desktop': 'desktop',
  codex_work_desktop: 'desktop',
  codex_vscode: 'vscode',
  codex_exec: 'exec',
  codex_sdk_ts: 'sdk-ts',
};

const HUMAN_SURFACES = new Set(['cli', 'desktop', 'vscode']);
const MACHINE_SURFACES = new Set(['exec', 'sdk-ts']);

export type CodexInitiator = { kind: InitiatorKind; surface: string; automation?: string };

export function classifyInitiator(signals: {
  originator?: string;
  sourceKind?: string;
  subagent: boolean;
}): CodexInitiator | undefined {
  const { originator, sourceKind, subagent } = signals;
  if (!originator && !sourceKind && !subagent) return undefined;
  const surface =
    (originator ? SURFACES[originator] : undefined) ??
    originator
      ?.toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .slice(0, 40) ??
    'unknown';
  if (subagent) return { kind: 'machine', surface, automation: 'subagent-dispatch' };
  if (sourceKind === 'exec' || MACHINE_SURFACES.has(surface)) {
    return { kind: 'machine', surface, automation: 'sdk' };
  }
  if (HUMAN_SURFACES.has(surface) || sourceKind === 'cli') {
    return { kind: 'human', surface };
  }
  return { kind: 'unknown', surface };
}
