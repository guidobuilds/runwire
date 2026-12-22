import type { AdapterContext } from '../adapter/types';
import type { Diagnostic } from './types';

export type SessionLinkKind = 'launch' | 'assignment' | 'message';
export type SessionLinkSide = 'from' | 'to';

export type SessionLinkEndpoint = {
  nativeId?: string;
  identityMayHaveChanged?: boolean;
  sameAs?: { linkId: string; side: SessionLinkSide };
  missingReason?: string;
};

export type SessionLinkRecord = {
  id: string;
  kind: SessionLinkKind;
  at: string;
  from: SessionLinkEndpoint;
  to: SessionLinkEndpoint;
  dispatchId?: string;
  messageType?: string;
};

export type LinkSourceResult = { links: SessionLinkRecord[]; diagnostics: Diagnostic[] };

export interface LinkSource {
  id: string;
  displayName: string;
  probe(ctx: AdapterContext): Promise<{ installed: boolean; notes: string[] }>;
  read(ctx: AdapterContext): Promise<LinkSourceResult>;
}
