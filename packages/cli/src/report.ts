import type { ImportReport } from '@runwire/core';

export function formatReport(report: ImportReport): string {
  const lines: string[] = [];
  for (const [id, r] of Object.entries(report.perAdapter)) {
    let line = `${id}: discovered=${r.discovered} imported=${r.imported} skipped=${r.skipped} removed=${r.removed} failed=${r.failed}`;
    if (r.error) line += ` error=${JSON.stringify(r.error)}`;
    if (r.notes && r.notes.length > 0) line += ` notes=${JSON.stringify(r.notes)}`;
    lines.push(line);
  }
  for (const [id, r] of Object.entries(report.perLinkSource ?? {})) {
    if (!r.installed && r.error === undefined) continue;
    let line = `${id}: links=${r.read} failed=${r.failed}`;
    if (r.error) line += ` error=${JSON.stringify(r.error)}`;
    for (const d of r.diagnostics) line += ` ${d.code}=${d.count}`;
    lines.push(line);
  }
  for (const row of report.links ?? []) {
    const reason = row.reason === null ? '' : ` reason=${row.reason}`;
    lines.push(`  ${row.source} ${row.kind} ${row.status}: ${row.count}${reason}`);
  }
  lines.push(`durationMs=${report.durationMs}`);
  return lines.join('\n');
}
