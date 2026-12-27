import type { FindingKind } from './findings';
import type { LayerId } from './layers';
import {
  CacheBreakMark,
  CompactionMark,
  ContextMark,
  FailureMark,
  LaunchMark,
  PauseMark,
  SkillMark,
  TierMark,
} from './marks';

export const FINDING_MARKS: Record<FindingKind, React.ReactNode> = {
  'cache-breaks': <CacheBreakMark />,
  failures: <FailureMark />,
  context: <ContextMark />,
  'high-tier': <TierMark tier="high" />,
};

export const LAYER_MARKS: Record<LayerId, React.ReactNode> = {
  context: <ContextMark />,
  launches: <LaunchMark />,
  compactions: <CompactionMark />,
  'model-changes': <TierMark tier="mid" />,
  pauses: <PauseMark />,
  skills: <SkillMark />,
};
