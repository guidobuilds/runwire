import type { SessionLinkEndpoint } from '@runwire/core';
import type { Dispatch, OrcaData } from './read';

export type Party = { key: string; sid?: string; pane?: string };

export function partyFrom(sid: string | undefined, pane: string | undefined): Party | undefined {
  if (sid !== undefined) return { key: `session:${sid}`, sid };
  if (pane !== undefined) return { key: `pane:${pane}`, pane };
  return undefined;
}

export function creatorOf(dispatch: Dispatch): Party | undefined {
  return partyFrom(dispatch.creatorSid, dispatch.creatorPane);
}

export function assigneeOf(dispatch: Dispatch): Party | undefined {
  return partyFrom(dispatch.assigneeSid, dispatch.assigneePane);
}

function identified(nativeId: string, changed: boolean): SessionLinkEndpoint {
  return changed ? { nativeId, identityMayHaveChanged: true } : { nativeId };
}

export function fromSessionRecord(data: OrcaData, sid: string): SessionLinkEndpoint {
  const record = data.sessions.get(sid);
  if (!record) return { missingReason: 'orca-record-missing' };
  if (record.nativeId === undefined) return { missingReason: 'no-native-session' };
  return identified(record.nativeId, record.changed);
}

export function fromPane(data: OrcaData, pane: string, at: string): SessionLinkEndpoint {
  const eligible = (data.panes.get(pane) ?? []).filter(
    (status) => status.startedAt === undefined || status.startedAt <= at,
  );
  const bounded = eligible.filter((s) => s.startedAt !== undefined && s.sessionMatches);
  const candidates = bounded.length > 0 ? bounded : eligible;
  const [first] = candidates;
  if (!first) return { missingReason: 'terminal-only' };
  const ambiguous = new Set(candidates.map((s) => s.nativeId)).size > 1;
  return identified(first.nativeId, ambiguous || bounded.length === 0);
}

function fromResources(data: OrcaData, dispatch: Dispatch): SessionLinkEndpoint | undefined {
  const found: { nativeId: string; owned: boolean; certain: boolean }[] = [];
  for (const resource of data.resources) {
    if (!resource.dispatchIds.has(dispatch.id)) continue;
    const owned = resource.owner === dispatch.id;
    const known = dispatch.incarnation !== undefined && resource.incarnation !== undefined;
    if (!owned && known && dispatch.incarnation !== resource.incarnation) continue;
    found.push({ nativeId: resource.nativeId, owned, certain: owned || known });
  }
  const best = found.find((f) => f.owned) ?? found[0];
  if (!best) return undefined;
  const ambiguous = new Set(found.map((f) => f.nativeId)).size > 1;
  return identified(best.nativeId, ambiguous || !best.certain);
}

export function creatorEndpoint(data: OrcaData, dispatch: Dispatch): SessionLinkEndpoint {
  const party = creatorOf(dispatch);
  if (party?.sid !== undefined) return fromSessionRecord(data, party.sid);
  if (party?.pane !== undefined) return fromPane(data, party.pane, dispatch.at);
  return { missingReason: 'unknown-handle' };
}

export function assigneeEndpoint(data: OrcaData, dispatch: Dispatch): SessionLinkEndpoint {
  const party = assigneeOf(dispatch);
  if (party?.sid !== undefined) return fromSessionRecord(data, party.sid);
  const resumed = fromResources(data, dispatch);
  if (resumed) return resumed;
  if (party?.pane !== undefined) return fromPane(data, party.pane, dispatch.at);
  return { missingReason: 'unknown-handle' };
}
