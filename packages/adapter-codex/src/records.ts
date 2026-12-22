import type { AdapterContext, Diagnostic } from '@runwire/core';
import { makeDiagnostic, project, readLinesRaw } from '@runwire/core';
import { codexAllowlist } from './allowlist';
import { asObject, outputText, type RawObject } from './raw';
import { createReceiptCollector, type LocatedReceipt } from './receipts';
import { type CodexRecord, codexRecordSchema } from './schema';
import { openRollout } from './zstd';

const MAX_LINE_BYTES = 64 * 1024 * 1024;

const KNOWN_TYPES = new Set([
  'session_meta',
  'turn_context',
  'response_item',
  'event_msg',
  'compacted',
  'inter_agent_communication_metadata',
  'world_state',
  'token_usage_record',
  'retained_context',
]);

export type ParsedRecord = { record: CodexRecord; line: number; failed?: boolean };

export type RolloutContent = {
  records: ParsedRecord[];
  receipts: LocatedReceipt[];
  diagnostics: Diagnostic[];
};

function normalizeSource(raw: unknown): unknown {
  const top = asObject(raw);
  const payload = asObject(top?.payload);
  if (top?.type !== 'session_meta' || typeof payload?.source !== 'string') return raw;
  return { ...top, payload: { ...payload, source: { kind: payload.source } } };
}

function textFailed(output: unknown): boolean | undefined {
  const text = outputText(output);
  if (text.startsWith('Script completed')) return false;
  if (text.startsWith('Script failed')) return true;
  if (text.startsWith('{')) {
    try {
      const code = asObject(asObject(JSON.parse(text))?.metadata)?.exit_code;
      return typeof code === 'number' ? code !== 0 : undefined;
    } catch {
      return undefined;
    }
  }
  const header = text.split('\nOutput:')[0]?.slice(0, 400) ?? '';
  if (!/^(Chunk ID:|Exit code:|Wall time:)/.test(header)) return undefined;
  const code = header.match(/^(?:Process exited with code|Exit code:) (-?\d+)$/m)?.[1];
  return code === undefined ? undefined : code !== '0';
}

function structuredFailure(top: RawObject): boolean | undefined {
  const payload = asObject(top.payload);
  if (!payload) return undefined;
  if (top.type === 'response_item') {
    const type = payload.type;
    return type === 'function_call_output' || type === 'custom_tool_call_output'
      ? textFailed(payload.output)
      : undefined;
  }
  if (payload.type === 'mcp_tool_call_end') {
    const result = asObject(payload.result);
    if (!result) return undefined;
    return 'Err' in result || asObject(result.Ok)?.isError === true;
  }
  const item = asObject(payload.item);
  if (item && item.error !== undefined && item.error !== null) return true;
  return undefined;
}

export async function readRollout(ctx: AdapterContext, path: string): Promise<RolloutContent> {
  const records: ParsedRecord[] = [];
  const diagnostics: Diagnostic[] = [];
  const receipts = createReceiptCollector();
  let unknownCount = 0;
  const lineResult = { truncated: false, oversizedLines: 0 };

  for await (const { line, lineNumber } of readLinesRaw(
    openRollout(ctx, path),
    lineResult,
    MAX_LINE_BYTES,
  )) {
    if (line.trim().length === 0) continue;

    let raw: unknown;
    try {
      raw = JSON.parse(line);
    } catch {
      diagnostics.push(
        makeDiagnostic('warn', 'malformed-json-line', 'Could not parse a line as JSON', {
          line: lineNumber,
        }),
      );
      continue;
    }

    const result = codexRecordSchema.safeParse(project(normalizeSource(raw), codexAllowlist));
    if (!result.success) {
      diagnostics.push(
        makeDiagnostic('warn', 'invalid-record', 'A record did not match the expected shape', {
          line: lineNumber,
        }),
      );
      continue;
    }

    const record = result.data;
    if (!KNOWN_TYPES.has(record.type)) unknownCount++;
    receipts.visit(raw, lineNumber);

    const top = raw as RawObject;
    records.push({ record, line: lineNumber, failed: structuredFailure(top) });
  }

  if (lineResult.oversizedLines > 0) {
    diagnostics.push(
      makeDiagnostic(
        'warn',
        'oversized-line',
        `${lineResult.oversizedLines} line(s) exceeded the size cap and were skipped`,
        { count: lineResult.oversizedLines },
      ),
    );
  }
  if (lineResult.truncated) {
    diagnostics.push(
      makeDiagnostic(
        'info',
        'source-truncated',
        'The final line had no trailing newline; the source may be incomplete',
      ),
    );
  }
  if (unknownCount > 0) {
    diagnostics.push(
      makeDiagnostic(
        'info',
        'unknown-record-type',
        `Saw ${unknownCount} record(s) of an unrecognized type`,
        { count: unknownCount },
      ),
    );
  }

  return {
    records,
    receipts: receipts.results(),
    diagnostics,
  };
}
