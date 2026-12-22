import type { LinkSource } from '@runwire/core';
import { createOrcaLinkSource } from '@runwire/orchestrator-orca';

export const linkSources: LinkSource[] = [createOrcaLinkSource()];
