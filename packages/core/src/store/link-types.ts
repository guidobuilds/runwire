import type { SessionLinkKind } from '../contract/links';

export type SessionLinkStatus = 'linked' | 'pending' | 'unresolved';

export type ApiLinkPeer = {
  id: string;
  name: string;
  harness: { id: string; displayName: string };
  startedAt: string | null;
};

export type ApiLauncher = ApiLinkPeer & { source: string; at: string; stepSeq: number | null };

export type ApiPeerActivity = {
  peer: ApiLinkPeer;
  count: number;
  firstAt: string;
  lastAt: string;
};

export type ApiMessagePeer = {
  peer: ApiLinkPeer;
  sent: number;
  received: number;
  firstAt: string;
  lastAt: string;
};

export type ApiLinkGroup<T> = { total: number; items: T[] };

export type ApiSessionLinks = {
  launchedBy: ApiLauncher | null;
  launched: ApiLinkGroup<ApiPeerActivity>;
  assignedBy: ApiLinkGroup<ApiPeerActivity>;
  assigned: ApiLinkGroup<ApiPeerActivity>;
  messages: ApiLinkGroup<ApiMessagePeer>;
};

export type LinkCoverageRow = {
  source: string;
  kind: SessionLinkKind;
  status: SessionLinkStatus;
  reason: string | null;
  count: number;
};
