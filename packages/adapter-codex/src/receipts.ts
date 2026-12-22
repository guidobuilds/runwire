import type { DispatchReceipt } from '@runwire/core';
import { asObject, asString, outputText, type RawObject, toIso } from './raw';

const DISPATCH_COMMAND = /orchestration\s+(?:worker-start|dispatch)(?![\w-])/;
const DISPATCH_ID = /"dispatchId"\s*:\s*"(ctx_[0-9a-f]+)"/g;
const PLAIN_RECEIPT = /(?<![\w-])dispatchId=(ctx_[0-9a-f]+)\s+taskId=task_\w+\s+runId=run_\w+/g;
const MAX_UNESCAPE_LEVELS = 3;
const MAX_OPENING_BRACES = 40;
const CALL_TYPES = new Set(['function_call', 'custom_tool_call', 'local_shell_call']);
const OUTPUT_TYPES = new Set(['function_call_output', 'custom_tool_call_output']);

function closingBrace(text: string, open: number): number | undefined {
  let depth = 0;
  let quoted = false;
  for (let i = open; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '\\') i++;
      else if (c === '"') quoted = false;
      continue;
    }
    if (c === '"') quoted = true;
    else if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return undefined;
}

function isReceiptObject(candidate: string, dispatchId: string): boolean {
  try {
    const parsed = asObject(JSON.parse(candidate));
    return (
      parsed?.dispatchId === dispatchId &&
      typeof parsed.taskId === 'string' &&
      typeof parsed.runId === 'string'
    );
  } catch {
    return false;
  }
}

function enclosedByReceipt(text: string, at: number, dispatchId: string): boolean {
  let open = text.lastIndexOf('{', at);
  for (let tries = 0; open >= 0 && tries < MAX_OPENING_BRACES; tries++) {
    const close = closingBrace(text, open);
    if (close !== undefined && close > at) {
      if (isReceiptObject(text.slice(open, close + 1), dispatchId)) return true;
    }
    if (open === 0) break;
    open = text.lastIndexOf('{', open - 1);
  }
  return false;
}

function unescapeOnce(text: string): string {
  return text.replace(/\\(["\\/nrt])/g, (_, c: string) =>
    c === 'n' ? '\n' : c === 't' ? '\t' : c === 'r' ? '\r' : c,
  );
}

export function findDispatchIds(output: string): string[] {
  const found = new Set<string>();
  let text = output;
  for (let level = 0; level <= MAX_UNESCAPE_LEVELS; level++) {
    for (const match of text.matchAll(DISPATCH_ID)) {
      const id = match[1] as string;
      if (!found.has(id) && enclosedByReceipt(text, match.index, id)) found.add(id);
    }
    for (const match of text.matchAll(PLAIN_RECEIPT)) found.add(match[1] as string);
    const next = unescapeOnce(text);
    if (next === text) break;
    text = next;
  }
  return [...found];
}

export type LocatedReceipt = DispatchReceipt & { line: number };

type Call = { callId: string; at?: string; line: number; launches: boolean; custom: boolean };

function commandText(value: unknown): string {
  if (Array.isArray(value)) return value.filter((v) => typeof v === 'string').join(' ');
  return asString(value) ?? '';
}

function parseArguments(payload: RawObject): RawObject | undefined {
  const raw = asString(payload.arguments);
  if (raw === undefined) return undefined;
  try {
    return asObject(JSON.parse(raw));
  } catch {
    return undefined;
  }
}

function callCommand(payload: RawObject): string {
  if (payload.type === 'custom_tool_call') return asString(payload.input) ?? '';
  if (payload.type === 'local_shell_call') return commandText(asObject(payload.action)?.command);
  const args = parseArguments(payload);
  return commandText(args?.cmd ?? args?.command);
}

function durationMs(value: unknown): number | undefined {
  const d = asObject(value);
  if (typeof d?.secs !== 'number') return undefined;
  return d.secs * 1000 + (typeof d.nanos === 'number' ? d.nanos / 1e6 : 0);
}

export function createReceiptCollector() {
  const calls = new Map<string, Call>();
  const polls = new Map<string, string>();
  const running = new Map<string, string>();
  const openScripts = new Set<string>();
  const direct = new Map<string, LocatedReceipt>();
  const fromEvents = new Map<string, LocatedReceipt>();

  function record(
    target: Map<string, LocatedReceipt>,
    output: string,
    call: { callId?: string; at?: string; line: number },
    returnedAt: string | undefined,
  ): void {
    for (const dispatchId of findDispatchIds(output)) {
      if (target.has(dispatchId)) continue;
      target.set(dispatchId, {
        source: 'orca',
        dispatchId,
        callId: call.callId,
        calledAt: call.at,
        returnedAt,
        line: call.line,
      });
    }
  }

  function pollTarget(payload: RawObject): string | undefined {
    if (payload.type === 'custom_tool_call') {
      const input = asString(payload.input) ?? '';
      const session = input.includes('write_stdin')
        ? input.match(/session_id["']?\s*:\s*["']?(\d+)/)?.[1]
        : undefined;
      return session === undefined ? undefined : running.get(`session:${session}`);
    }
    const args = parseArguments(payload);
    if (payload.name === 'write_stdin') return running.get(`session:${args?.session_id}`);
    if (payload.name === 'wait') return running.get(`cell:${args?.cell_id}`);
    return undefined;
  }

  function onCall(payload: RawObject, at: string | undefined, line: number): void {
    const callId = asString(payload.call_id);
    if (!callId) return;
    const origin = pollTarget(payload);
    if (origin !== undefined) polls.set(callId, origin);
    const custom = payload.type === 'custom_tool_call';
    calls.set(callId, {
      callId,
      at,
      line,
      custom,
      launches: DISPATCH_COMMAND.test(callCommand(payload)),
    });
    if (custom) openScripts.add(callId);
  }

  function onOutput(payload: RawObject, at: string | undefined): void {
    const callId = asString(payload.call_id);
    if (!callId) return;
    openScripts.delete(callId);
    const call = calls.get(polls.get(callId) ?? callId);
    if (!call?.launches) return;
    const output = outputText(payload.output);
    const header = output.slice(0, 400);
    const cell = header.match(/Script running with cell ID (\w+)/)?.[1];
    if (cell) running.set(`cell:${cell}`, call.callId);
    const session =
      header.match(/Process running with session ID (\d+)/)?.[1] ??
      (call.custom ? output.match(/\\?"session_id\\?"\s*:\s*(\d+)/)?.[1] : undefined);
    if (session) running.set(`session:${session}`, call.callId);
    record(direct, output, call, at);
  }

  function onExecEvent(event: RawObject, id: unknown, at: string | undefined, line: number): void {
    if (!DISPATCH_COMMAND.test(commandText(event.command))) return;
    const eventId = asString(id);
    const known = eventId ? calls.get(eventId) : undefined;
    const outer = known ?? calls.get([...openScripts].at(-1) ?? '');
    const elapsed = durationMs(event.duration);
    const startedAt =
      at && elapsed !== undefined ? new Date(Date.parse(at) - elapsed).toISOString() : at;
    record(
      fromEvents,
      asString(event.aggregated_output) ?? '',
      { callId: outer?.callId ?? eventId, at: outer?.at ?? startedAt, line: outer?.line ?? line },
      at,
    );
  }

  return {
    visit(raw: unknown, line: number): void {
      const top = asObject(raw);
      const payload = asObject(top?.payload);
      if (!top || !payload) return;
      const at = toIso(top.timestamp);
      const type = asString(payload.type) ?? '';
      if (top.type === 'response_item') {
        if (CALL_TYPES.has(type)) onCall(payload, at, line);
        else if (OUTPUT_TYPES.has(type)) onOutput(payload, at);
      } else if (top.type === 'event_msg') {
        if (type === 'exec_command_end') onExecEvent(payload, payload.call_id, at, line);
        const item = asObject(payload.item);
        if (type === 'item_completed' && item?.type === 'CommandExecution') {
          onExecEvent(item, item.id, at, line);
        }
      }
    },
    results(): LocatedReceipt[] {
      const merged = new Map(fromEvents);
      for (const [id, receipt] of direct) merged.set(id, receipt);
      return [...merged.values()];
    },
  };
}
