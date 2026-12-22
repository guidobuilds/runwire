import { describe, expect, it } from 'vitest';
import {
  FIELD_LABELS,
  formatCompact,
  formatCost,
  formatCurrency,
  formatDateTime,
  formatDuration,
  formatMinutes,
  formatNumber,
  formatRate,
  formatTime,
  formatTokens,
  GENERATED_FIELDS,
  PROMPT_FIELDS,
  plural,
  readableAgent,
  readableModel,
} from './format';

describe('formatCompact', () => {
  it('renders compact notation with at most 1 fraction digit', () => {
    expect(formatCompact(1200)).toBe('1.2K');
    expect(formatCompact(950)).toBe('950');
  });
});

describe('formatNumber', () => {
  it('renders a plain grouped number', () => {
    expect(formatNumber(1234567)).toBe('1,234,567');
    expect(formatNumber(0)).toBe('0');
  });
});

describe('formatTokens', () => {
  it.each([
    [null, '—'],
    [0, '0'],
    [482, '482'],
    [1000, '1k'],
    [6300, '6.3k'],
    [735_400, '735k'],
    [999_600, '1M'],
    [1_930_000, '1.93M'],
    [2_100_000_000, '2.1B'],
  ])('renders %s as %s', (value, text) => {
    expect(formatTokens(value)).toBe(text);
  });
});

describe('formatRate, formatMinutes, plural and formatCost', () => {
  it('keeps unknown apart from zero', () => {
    expect([formatRate(null), formatRate(0), formatRate(0.9834)]).toEqual(['—', '0.0%', '98.3%']);
    expect([null, 20_000, 2_580_000, 14_880_000].map(formatMinutes)).toEqual([
      '—',
      '<1m',
      '43m',
      '4h 8m',
    ]);
    expect([plural(1, 'call'), plural(1200, 'call')]).toEqual(['1 call', '1,200 calls']);
  });

  it('marks a cost that some sessions did not report as a minimum', () => {
    const cost = { costUsd: 0.42, reportedSessions: 1, totalSessions: 1 };
    expect(formatCost(cost)).toBe('$0.42');
    expect(formatCost({ ...cost, totalSessions: 3 })).toBe('≥ $0.42');
    expect(formatCost({ costUsd: null, reportedSessions: 0, totalSessions: 3 })).toBe('—');
  });
});

describe('formatDateTime', () => {
  it('renders — for null/invalid, else a locale date+time', () => {
    expect(formatDateTime(null)).toBe('—');
    expect(formatDateTime('not-a-date')).toBe('—');
    expect(formatDateTime('2026-09-01T10:00:00.000Z')).not.toBe('—');
  });
});

describe('formatTime', () => {
  it('renders a fixed HH:MM:SS shape, — for null/invalid', () => {
    expect(formatTime(null)).toBe('—');
    expect(formatTime('garbage')).toBe('—');
    expect(formatTime('2026-09-01T10:05:09.000Z')).toMatch(/^\d{2}:\d{2}:\d{2}$/);
  });
});

describe('events timestamps stay absolute (Events table excluded)', () => {
  it('formatTime keeps the fixed HH:MM:SS shape and formatDateTime stays absolute', () => {
    const iso = '2026-09-01T10:05:09.000Z';
    expect(formatTime(iso)).toMatch(/^\d{2}:\d{2}:\d{2}$/);
    expect(formatTime(iso)).not.toMatch(/ago|just now|in /);
    expect(formatDateTime(iso)).not.toMatch(/ago|just now|in /);
  });
});

describe('formatDuration', () => {
  it('renders —/Ns/Nm Ns/Nh Nm', () => {
    expect(formatDuration(null)).toBe('—');
    expect(formatDuration(45_000)).toBe('45s');
    expect(formatDuration(125_000)).toBe('2m 5s');
    expect(formatDuration(3_725_000)).toBe('1h 2m');
  });
});

describe('formatCurrency', () => {
  it('renders USD, — for null', () => {
    expect(formatCurrency(null)).toBe('—');
    expect(formatCurrency(0.42)).toContain('0.42');
  });
});

describe('readableModel', () => {
  it('maps reserved buckets, passes through everything else', () => {
    expect(readableModel('unknown')).toBe('Unknown model');
    expect(readableModel('other')).toBe('Other models');
    expect(readableModel('claude-sonnet-5')).toBe('claude-sonnet-5');
  });
});

describe('readableAgent', () => {
  it('title-cases kebab/snake slugs', () => {
    expect(readableAgent('general-purpose')).toBe('General Purpose');
    expect(readableAgent('main')).toBe('Main');
    expect(readableAgent('forge_worker_leaf')).toBe('Forge Worker Leaf');
  });
});

describe('timeline fields', () => {
  it('labels every selectable field once', () => {
    const fields = [...PROMPT_FIELDS, ...GENERATED_FIELDS];
    expect([...fields].sort()).toEqual(Object.keys(FIELD_LABELS).sort());
  });
});
