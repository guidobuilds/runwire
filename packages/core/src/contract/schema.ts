import { z } from 'zod';
import type { Diagnostic, DispatchReceipt, Project, Session, SessionBundle, Step } from './types';

const nonNegInt = () => z.number().int().nonnegative();
const nonNegNumber = () => z.number().nonnegative();
const diagnosticMessage = () =>
  z
    .string()
    .max(200)
    .refine((s) => !s.includes('\n'), { message: 'must not contain newlines' });

export const ProjectSchema = z
  .object({
    key: z.string(),
    name: z.string(),
    repoRoot: z.string().optional(),
    worktree: z.string().optional(),
    identity: z.enum(['remote', 'repo-root', 'cwd']),
  })
  .strict() satisfies z.ZodType<Project>;

export const SessionSchema = z
  .object({
    id: z.string(),
    harnessId: z.string(),
    projectKey: z.string(),
    parentId: z.string().optional(),
    relation: z.enum(['subagent', 'teammate', 'fork']).optional(),
    depth: nonNegInt(),
    agentType: z.string().optional(),
    spawnCallId: z.string().optional(),
    title: z.string().optional(),
    cwd: z.string().optional(),
    gitBranch: z.string().optional(),
    gitCommit: z.string().optional(),
    startedAt: z.iso.datetime().optional(),
    endedAt: z.iso.datetime().optional(),
    durationMs: nonNegInt().optional(),
    modelPrimary: z.string().optional(),
    modelPrimaryProvider: z.string().optional(),
    modelChanges: nonNegInt().optional(),
    modePrimary: z.string().optional(),
    modeChanges: nonNegInt().optional(),
    effort: z.string().optional(),
    uncachedInput: nonNegInt().optional(),
    cachedInput: nonNegInt().optional(),
    cacheWrite: nonNegInt().optional(),
    output: nonNegInt().optional(),
    reasoningOutput: nonNegInt().optional(),
    turns: nonNegInt().optional(),
    apiCalls: nonNegInt().optional(),
    toolCalls: nonNegInt().optional(),
    compactions: nonNegInt().optional(),
    costUsd: nonNegNumber().optional(),
    initiatorKind: z.enum(['human', 'machine', 'unknown']).optional(),
    initiatorSurface: z.string().optional(),
    initiatorAutomation: z.string().optional(),
    resumed: z.boolean().optional(),
    forkedFrom: z.string().optional(),
    harnessVersionFirst: z.string().optional(),
    harnessVersionLast: z.string().optional(),
    sourceId: z.string().optional(),
    sourceLocator: z.string().optional(),
    sourcePath: z.string(),
    sourceSize: nonNegInt(),
    sourceMtime: nonNegNumber(),
  })
  .strict() satisfies z.ZodType<Session>;

export const ToolCategorySchema = z.enum([
  'read',
  'write',
  'exec',
  'search',
  'plan',
  'agent',
  'web',
  'mcp',
  'skill',
  'other',
]);

export const StepSchema = z
  .object({
    sessionId: z.string(),
    seq: nonNegInt(),
    at: z.iso.datetime().optional(),
    kind: z.enum(['call', 'tool', 'turn', 'harness', 'compaction', 'model-change', 'mode-change']),
    model: z.string().optional(),
    modelProvider: z.string().optional(),
    toolCategory: ToolCategorySchema.optional(),
    toolName: z.string().optional(),
    mcpServer: z.string().min(1).optional(),
    mcpTool: z.string().min(1).optional(),
    callId: z.string().optional(),
    skillName: z.string().optional(),
    childId: z.string().optional(),
    durationMs: nonNegInt().optional(),
    error: z.boolean().optional(),
    uncachedInput: nonNegInt().optional(),
    cachedInput: nonNegInt().optional(),
    cacheWrite: nonNegInt().optional(),
    output: nonNegInt().optional(),
    reasoningOutput: nonNegInt().optional(),
    compactionTrigger: z.string().optional(),
    preTokens: nonNegInt().optional(),
    postTokens: nonNegInt().optional(),
    fromValue: z.string().optional(),
    toValue: z.string().optional(),
  })
  .strict()
  .superRefine((step, ctx) => {
    const hasServer = step.mcpServer !== undefined;
    const hasTool = step.mcpTool !== undefined;
    if (!hasServer && !hasTool) return;
    if (hasServer !== hasTool) {
      ctx.addIssue({
        code: 'custom',
        path: ['mcpServer'],
        message: 'mcpServer and mcpTool must both be present',
      });
      return;
    }
    if (step.kind !== 'tool' || step.toolCategory !== 'mcp') {
      ctx.addIssue({
        code: 'custom',
        path: ['mcpServer'],
        message: 'MCP identity is only valid on a tool step of category mcp',
      });
    }
  }) satisfies z.ZodType<Step>;

export const DiagnosticSchema = z
  .object({
    level: z.enum(['info', 'warn', 'error']),
    code: z.string(),
    message: diagnosticMessage(),
    line: nonNegInt().optional(),
    count: nonNegInt().optional(),
  })
  .strict() satisfies z.ZodType<Diagnostic>;

export const DispatchReceiptSchema = z
  .object({
    source: z.literal('orca'),
    dispatchId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
    callId: z.string().max(200).optional(),
    calledAt: z.iso.datetime().optional(),
    returnedAt: z.iso.datetime().optional(),
  })
  .strict() satisfies z.ZodType<DispatchReceipt>;

export const SessionBundleSchema = z
  .object({
    project: ProjectSchema,
    session: SessionSchema,
    steps: z.array(StepSchema),
    diagnostics: z.array(DiagnosticSchema),
    dispatchReceipts: z.array(DispatchReceiptSchema).optional(),
  })
  .strict() satisfies z.ZodType<SessionBundle>;

export type ValidateBundleResult =
  | { ok: true; bundle: SessionBundle }
  | { ok: false; issues: string[] };

function formatIssue(issue: z.core.$ZodIssue): string {
  const path = issue.path.join('.');
  const base = `${path}: ${issue.code}`;
  if (issue.code === 'unrecognized_keys') {
    return `${base} (${issue.keys.join(', ')})`;
  }
  return base;
}

export function validateBundle(input: unknown): ValidateBundleResult {
  const result = SessionBundleSchema.safeParse(input);
  if (result.success) {
    return { ok: true, bundle: result.data };
  }
  return { ok: false, issues: result.error.issues.map(formatIssue) };
}
