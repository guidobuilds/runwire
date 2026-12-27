import { readdirSync } from 'node:fs';
import { join } from 'node:path';

const INDEX_PATH = '/index.html';
const HASHED_PREFIX = '/assets/';

const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
};

export type WebAssets = (path: string) => Response | undefined;

export function createWebAssets(root: string): WebAssets {
  const files = new Map<string, string>();
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const file = join(entry.parentPath, entry.name);
    files.set(file.slice(root.length).replaceAll('\\', '/'), file);
  }
  const index = files.get(INDEX_PATH);
  if (index === undefined) throw new Error(`web assets not found in ${root}`);

  return (path) => {
    const hashed = path.startsWith(HASHED_PREFIX);
    const file = files.get(path) ?? (hashed ? undefined : index);
    if (file === undefined) return undefined;
    return new Response(Bun.file(file), {
      headers: {
        ...SECURITY_HEADERS,
        'cache-control': hashed ? 'public, max-age=31536000, immutable' : 'no-cache',
      },
    });
  };
}
