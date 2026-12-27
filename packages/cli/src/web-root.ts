import { join } from 'node:path';

export function embeddedWebRoot(): string | undefined {
  return Bun.isStandaloneExecutable ? join(import.meta.dir, 'dist') : undefined;
}
