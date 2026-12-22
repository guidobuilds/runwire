const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const BARE_ID = new RegExp(`^(?:${UUID}|ses_[A-Za-z0-9]+)$`, 'i');
const JSONL_ID = new RegExp(`(${UUID}|ses_[A-Za-z0-9]+)\\.jsonl$`, 'i');
const RECORD_ID = /^[A-Za-z0-9_-]{1,80}$/;
const MESSAGE_TYPE = /^[a-z_]{1,40}$/;
const ZONELESS = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2}(?:\.\d+)?)$/;
const ZONED = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/;
const PROCESS_START = /^[A-Z][a-z]{2} ([A-Z][a-z]{2}) +(\d{1,2}) (\d{2}):(\d{2}):(\d{2}) (\d{4})$/;
const MONTHS = 'JanFebMarAprMayJunJulAugSepOctNovDec';

export function text(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

export function recordId(value: unknown): string | undefined {
  const id = text(value);
  return id !== undefined && RECORD_ID.test(id) ? id : undefined;
}

export function nativeIdFrom(value: unknown): string | undefined {
  const raw = text(value);
  if (raw === undefined) return undefined;
  if (BARE_ID.test(raw)) return raw;
  return JSONL_ID.exec(raw)?.[1];
}

export function messageTypeFrom(value: unknown): string | undefined {
  const type = text(value);
  return type !== undefined && MESSAGE_TYPE.test(type) ? type : undefined;
}

export function isoTime(value: unknown): string | undefined {
  const raw = text(value);
  if (raw === undefined) return undefined;
  const zoneless = ZONELESS.exec(raw);
  if (!zoneless && !ZONED.test(raw)) return undefined;
  const millis = Date.parse(zoneless ? `${zoneless[1]}T${zoneless[2]}Z` : raw);
  return Number.isNaN(millis) ? undefined : new Date(millis).toISOString();
}

export function processStartTime(value: unknown): string | undefined {
  const match = PROCESS_START.exec(text(value) ?? '');
  if (!match) return undefined;
  const [, month = '', day, hours, minutes, seconds, year] = match;
  const at = MONTHS.indexOf(month);
  if (at < 0 || at % 3 !== 0) return undefined;
  const millis = Date.UTC(
    Number(year),
    at / 3,
    Number(day),
    Number(hours),
    Number(minutes),
    Number(seconds),
  );
  return new Date(millis).toISOString();
}
