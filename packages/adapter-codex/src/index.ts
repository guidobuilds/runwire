import type { AdapterContext, Capability, HarnessAdapter } from '@runwire/core';
import { codexAllowlist } from './allowlist';
import { createDiscovery } from './discover';

export { codexAllowlist } from './allowlist';

const CAPABILITIES: readonly Capability[] = [
  'usage.perCall',
  'usage.cumulative',
  'usage.reasoning',
  'timing',
  'model',
  'mode',
  'effort',
  'version',
  'turns',
  'toolCalls',
  'compactions',
  'subagents',
  'git',
  'initiator',
  'steps.errors',
  'steps.toolDurations',
];

export type CodexAdapterOptions = {
  extraHomes?: (ctx: AdapterContext) => string[] | Promise<string[]>;
};

export function createCodexAdapter(opts: CodexAdapterOptions = {}): HarnessAdapter {
  const { probe, discover } = createDiscovery(opts.extraHomes);
  return {
    id: 'codex',
    displayName: 'Codex',
    adapterVersion: '1.0.0',
    capabilities: CAPABILITIES,
    allowlist: codexAllowlist,
    probe,
    discover,
  };
}
