import type { DispatchReceipt } from '@runwire/core';

const SHELL_TOOLS = new Set(['Bash', 'PowerShell']);
const CALL_PATTERN = /orchestration(?:\s|\\)+(?:worker-start|dispatch)(?![\w-])/;
const DISPATCH_ID = 'ctx_[0-9a-f]{1,60}(?![0-9a-f])';
const JSON_DISPATCH_ID = new RegExp(`"dispatchId\\\\*"\\s*:\\s*\\\\*"(${DISPATCH_ID})`, 'g');
const JSON_TASK_ID = /"taskId\\*"\s*:\s*\\*"task_\w/;
const JSON_RUN_ID = /"runId\\*"\s*:\s*\\*"run_\w/;
const TEXT_RECEIPT = new RegExp(
  `(?<!\\w)dispatchId=(${DISPATCH_ID}) +taskId=task_\\w+ +runId=run_\\w`,
  'g',
);
const MAX_CALL_ID_LENGTH = 200;

export type DispatchReceiptCollector = {
  observe(line: string, raw: unknown): void;
  receipts(): DispatchReceipt[];
};

type RawObject = Record<string, unknown>;

function isObject(value: unknown): value is RawObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function contentBlocks(raw: RawObject): RawObject[] {
  const content = isObject(raw.message) ? raw.message.content : undefined;
  return Array.isArray(content) ? content.filter(isObject) : [];
}

function resultText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((block) => (isObject(block) && typeof block.text === 'string' ? block.text : ''))
    .join('\n');
}

function enclosingObject(text: string, start: number, end: number): string {
  const from = Math.max(text.lastIndexOf('{', start), text.lastIndexOf('}', start));
  let to = end;
  while (to < text.length && text[to] !== '{' && text[to] !== '}') to++;
  return text.slice(from + 1, to);
}

function dispatchIds(text: string): string[] {
  const ids: string[] = [];
  for (const match of text.matchAll(JSON_DISPATCH_ID)) {
    const object = enclosingObject(text, match.index, match.index + match[0].length);
    if (match[1] && JSON_TASK_ID.test(object) && JSON_RUN_ID.test(object)) ids.push(match[1]);
  }
  for (const match of text.matchAll(TEXT_RECEIPT)) {
    if (match[1]) ids.push(match[1]);
  }
  return ids;
}

function isoTimestamp(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined;
}

export function createDispatchReceiptCollector(): DispatchReceiptCollector {
  const pendingCalls = new Map<string, string | undefined>();
  const found = new Map<string, DispatchReceipt>();

  return {
    observe(line, raw) {
      const mayCall = line.includes('orchestration');
      const mayReturn = pendingCalls.size > 0 && line.includes('dispatchId');
      if ((!mayCall && !mayReturn) || !isObject(raw)) return;

      for (const block of contentBlocks(raw)) {
        if (block.type === 'tool_use') {
          const { id, name, input } = block;
          if (typeof id !== 'string' || typeof name !== 'string' || !SHELL_TOOLS.has(name))
            continue;
          if (!isObject(input) || typeof input.command !== 'string') continue;
          if (CALL_PATTERN.test(input.command)) pendingCalls.set(id, isoTimestamp(raw.timestamp));
        } else if (block.type === 'tool_result') {
          const callId = block.tool_use_id;
          if (typeof callId !== 'string' || !pendingCalls.has(callId)) continue;
          const calledAt = pendingCalls.get(callId);
          const returnedAt = isoTimestamp(raw.timestamp);
          pendingCalls.delete(callId);
          for (const dispatchId of dispatchIds(resultText(block.content))) {
            if (found.has(dispatchId)) continue;
            found.set(dispatchId, {
              source: 'orca',
              dispatchId,
              ...(callId.length <= MAX_CALL_ID_LENGTH ? { callId } : {}),
              ...(calledAt ? { calledAt } : {}),
              ...(returnedAt ? { returnedAt } : {}),
            });
          }
        }
      }
    },
    receipts: () => [...found.values()],
  };
}
