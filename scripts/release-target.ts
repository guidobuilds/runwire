import { join, resolve } from 'node:path';

export const ROOT = resolve(import.meta.dir, '..');
export const DIST = join(ROOT, 'dist');

const SUPPORTED = ['darwin-arm64', 'darwin-x64', 'linux-arm64', 'linux-x64', 'windows-x64'];

const os = process.platform === 'win32' ? 'windows' : process.platform;

export const isWindows = os === 'windows';
export const target = `${os}-${process.arch}`;
export const executable = isWindows ? 'runwire.exe' : 'runwire';
export const archive = `runwire-${target}.${isWindows ? 'zip' : 'tar.gz'}`;

if (!SUPPORTED.includes(target)) {
  throw new Error(`unsupported release target ${target}; expected one of ${SUPPORTED.join(', ')}`);
}
