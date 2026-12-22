import { createClaudeCodeAdapter } from '@runwire/adapter-claude-code';
import { createCodexAdapter } from '@runwire/adapter-codex';
import { createOpencodeAdapter } from '@runwire/adapter-opencode';
import { createGentleShellAdapter, createPiAdapter } from '@runwire/adapter-pi';
import type { HarnessAdapter } from '@runwire/core';
import { orcaCodexHomes } from '@runwire/orchestrator-orca';

export const adapters: HarnessAdapter[] = [
  createClaudeCodeAdapter(),
  createOpencodeAdapter(),
  createPiAdapter(),
  createGentleShellAdapter(),
  createCodexAdapter({ extraHomes: orcaCodexHomes }),
];
