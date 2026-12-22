import {
  type AdapterContext,
  type Diagnostic,
  type LinkSource,
  makeDiagnostic,
} from '@runwire/core';
import { toLinks } from './links';
import { orcaDbPaths, statIfPresent } from './paths';
import {
  type OrcaData,
  readOrchestration,
  readPanes,
  readSessions,
  type Tally,
  withDb,
} from './read';

async function probe(ctx: AdapterContext): Promise<{ installed: boolean; notes: string[] }> {
  const installed = (await statIfPresent(ctx, orcaDbPaths(ctx).orchestration)) !== undefined;
  return { installed, notes: installed ? ['orchestration database found'] : [] };
}

function diagnosticsFor(tally: Tally): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  if (tally.unsupported) {
    diagnostics.push(
      makeDiagnostic('warn', 'orca-schema-unsupported', 'Orca data has an unsupported schema'),
    );
  }
  if (tally.failed) {
    diagnostics.push(makeDiagnostic('warn', 'orca-read-failed', 'Orca data could not be read'));
  }
  if (tally.malformed > 0) {
    diagnostics.push(
      makeDiagnostic('warn', 'orca-malformed-row', 'malformed Orca rows were skipped', {
        count: tally.malformed,
      }),
    );
  }
  return diagnostics;
}

async function read(ctx: AdapterContext) {
  const paths = orcaDbPaths(ctx);
  if (!(await statIfPresent(ctx, paths.orchestration))) return { links: [], diagnostics: [] };
  const data: OrcaData = {
    dispatches: [],
    messages: [],
    resources: [],
    sessions: new Map(),
    panes: new Map(),
  };
  const tally: Tally = { malformed: 0, unsupported: false, failed: false };
  withDb(ctx, paths.orchestration, tally, (db) => readOrchestration(db, data, tally));
  if (await statIfPresent(ctx, paths.sessions)) {
    withDb(ctx, paths.sessions, tally, (db) => readSessions(db, data, tally));
  }
  if (await statIfPresent(ctx, paths.lastStatus)) {
    withDb(ctx, paths.lastStatus, tally, (db) => readPanes(db, data, tally));
  }
  return { links: toLinks(data), diagnostics: diagnosticsFor(tally) };
}

export function createOrcaLinkSource(): LinkSource {
  return { id: 'orca', displayName: 'Orca', probe, read };
}
