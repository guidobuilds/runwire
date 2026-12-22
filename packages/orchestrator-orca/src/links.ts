import type { SessionLinkEndpoint, SessionLinkRecord, SessionLinkSide } from '@runwire/core';
import {
  assigneeEndpoint,
  assigneeOf,
  creatorEndpoint,
  creatorOf,
  fromPane,
  fromSessionRecord,
  type Party,
  partyFrom,
} from './identity';
import type { Dispatch, Message, OrcaData } from './read';
import { messageTypeFrom } from './values';

const SESSION_PREFIXES = ['orca_session_id:', 'orca_session:'];
const DISPATCH_PREFIX = 'dispatch:';
const RUN_PREFIX = 'run:';

type Anchor = { dispatch: Dispatch; side: SessionLinkSide };

type Address =
  | { party: Party; anchor?: Anchor; missing?: undefined }
  | { party?: undefined; anchor?: Anchor; missing: string };

type Index = {
  byId: Map<string, Dispatch>;
  byParty: Map<string, Anchor[]>;
  byRun: Map<string, Dispatch[]>;
  byHandle: Map<string, Map<string, Party>>;
};

function push<T>(map: Map<string, T[]>, key: string, value: T): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

function byTime(a: { at: string; order: number }, b: { at: string; order: number }): number {
  if (a.at === b.at) return a.order - b.order;
  return a.at < b.at ? -1 : 1;
}

const dispatchLinkId = (dispatch: Dispatch) => `orca:dispatch:${dispatch.id}`;

function indexDispatches(sorted: Dispatch[]): Index {
  const index: Index = {
    byId: new Map(),
    byParty: new Map(),
    byRun: new Map(),
    byHandle: new Map(),
  };
  for (const dispatch of sorted) {
    index.byId.set(dispatch.id, dispatch);
    if (dispatch.runId !== undefined) push(index.byRun, dispatch.runId, dispatch);
    const sides = [
      ['from', creatorOf(dispatch), dispatch.creatorHandle],
      ['to', assigneeOf(dispatch), dispatch.assigneeHandle],
    ] as const;
    for (const [side, party, handle] of sides) {
      if (!party) continue;
      push(index.byParty, party.key, { dispatch, side });
      if (handle === undefined) continue;
      const parties = index.byHandle.get(handle) ?? new Map<string, Party>();
      index.byHandle.set(handle, parties.set(party.key, party));
    }
  }
  return index;
}

function sideOf(dispatch: Dispatch, party: Party): SessionLinkSide | undefined {
  if (creatorOf(dispatch)?.key === party.key) return 'from';
  if (assigneeOf(dispatch)?.key === party.key) return 'to';
  return undefined;
}

function anchorFor(index: Index, party: Party, message: Message): Anchor | undefined {
  const provenance = index.byId.get(message.dispatchId ?? '');
  const side = provenance && sideOf(provenance, party);
  if (provenance && side) return { dispatch: provenance, side };
  return index.byParty.get(party.key)?.findLast((a) => a.dispatch.at <= message.at);
}

function handleParty(
  index: Index,
  handle: string,
  message: Message,
  senderPane: string | undefined,
): Party | undefined {
  const provenance = index.byId.get(message.dispatchId ?? '');
  if (provenance?.assigneeHandle === handle) return assigneeOf(provenance);
  if (provenance?.creatorHandle === handle) return creatorOf(provenance);
  const parties = index.byHandle.get(handle);
  if (parties?.size === 1) return parties.values().next().value;
  return partyFrom(undefined, senderPane);
}

function address(
  index: Index,
  handle: string,
  message: Message,
  senderPane: string | undefined,
): Address {
  if (handle.startsWith('@')) return { missing: 'group-recipient' };
  if (handle.startsWith(RUN_PREFIX)) {
    const runId = handle.slice(RUN_PREFIX.length);
    const dispatch =
      index.byId.get(message.dispatchId ?? '') ??
      index.byRun.get(runId)?.findLast((d) => d.at <= message.at);
    const party = dispatch && creatorOf(dispatch);
    if (!dispatch || !party) return { missing: 'ambiguous-coordinator' };
    return { party, anchor: { dispatch, side: 'from' } };
  }
  if (handle.startsWith(DISPATCH_PREFIX)) {
    const dispatch = index.byId.get(handle.slice(DISPATCH_PREFIX.length));
    if (!dispatch) return { missing: 'unknown-handle' };
    const anchor: Anchor = { dispatch, side: 'to' };
    const party = assigneeOf(dispatch);
    return party ? { party, anchor } : { missing: 'unknown-handle', anchor };
  }
  const prefix = SESSION_PREFIXES.find((p) => handle.startsWith(p));
  const party = prefix
    ? partyFrom(handle.slice(prefix.length) || undefined, undefined)
    : handleParty(index, handle, message, senderPane);
  if (!party) return { missing: 'unknown-handle' };
  return { party, anchor: anchorFor(index, party, message) };
}

function messageEndpoint(data: OrcaData, target: Address, at: string): SessionLinkEndpoint {
  const { party, anchor } = target;
  const sameAs = anchor && { linkId: dispatchLinkId(anchor.dispatch), side: anchor.side };
  if (!party) return sameAs ? { sameAs } : { missingReason: target.missing };
  if (!sameAs) {
    return party.sid !== undefined
      ? fromSessionRecord(data, party.sid)
      : fromPane(data, party.pane ?? '', at);
  }
  if (party.sid === undefined) return { sameAs };
  const { missingReason: _, ...known } = fromSessionRecord(data, party.sid);
  return { ...known, sameAs };
}

function dispatchLinks(data: OrcaData, sorted: Dispatch[]): SessionLinkRecord[] {
  const workers = new Set<string>();
  return sorted.map((dispatch) => {
    const worker = assigneeOf(dispatch)?.key ?? `dispatch:${dispatch.id}`;
    const first = !workers.has(worker);
    workers.add(worker);
    return {
      id: dispatchLinkId(dispatch),
      kind: first && dispatch.launchReason && !dispatch.followUp ? 'launch' : 'assignment',
      at: dispatch.at,
      from: creatorEndpoint(data, dispatch),
      to: assigneeEndpoint(data, dispatch),
      dispatchId: dispatch.id,
    };
  });
}

export function toLinks(data: OrcaData): SessionLinkRecord[] {
  const sorted = [...data.dispatches].sort(byTime);
  const links = dispatchLinks(data, sorted);
  const index = indexDispatches(sorted);
  for (const message of [...data.messages].sort(byTime)) {
    const from = address(index, message.from, message, message.senderPane);
    const to = address(index, message.to, message, undefined);
    if (from.party && from.party.key === to.party?.key) continue;
    const messageType = messageTypeFrom(message.type);
    links.push({
      id: `orca:message:${message.id}`,
      kind: 'message',
      at: message.at,
      from: messageEndpoint(data, from, message.at),
      to: messageEndpoint(data, to, message.at),
      ...(messageType === undefined ? {} : { messageType }),
    });
  }
  return links;
}
