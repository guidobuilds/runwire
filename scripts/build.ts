import { cp, mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { $ } from 'bun';
import { archive, DIST, executable, isWindows, target } from './release-target';
import { ROOT } from './repo';

const staging = join(DIST, target);

async function thirdPartyLicenses(): Promise<string> {
  const web = await Bun.file(join(ROOT, 'packages/web/dist/THIRD-PARTY-LICENSES.md')).text();
  const unlisted = [
    ['zod', 'packages/core/node_modules/zod/LICENSE'],
    ['Geist font', 'packages/web/node_modules/@fontsource-variable/geist/LICENSE'],
  ] as const;
  const sections = await Promise.all(
    unlisted.map(
      async ([name, path]) => `## ${name}\n\n${await Bun.file(join(ROOT, path)).text()}`,
    ),
  );
  const runtime = '## Bun\n\nhttps://github.com/oven-sh/bun/blob/main/LICENSE.md\n';
  return [web, ...sections, runtime].join('\n');
}

await rm(staging, { recursive: true, force: true });
await mkdir(staging, { recursive: true });

await $`bun run build`.cwd(join(ROOT, 'packages/web'));

await Bun.build({
  entrypoints: [join(ROOT, 'packages/cli/src/index.ts')],
  compile: {
    outfile: join(staging, executable),
    assets: [join(ROOT, 'packages/web/dist')],
    autoloadDotenv: false,
    autoloadBunfig: false,
  },
  format: 'esm',
  minify: true,
  sourcemap: 'linked',
  bytecode: true,
});

const licenses = ['LICENSE', 'THIRD-PARTY-LICENSES.md'];
await cp(join(ROOT, 'LICENSE'), join(staging, 'LICENSE'));
await Bun.write(join(staging, 'THIRD-PARTY-LICENSES.md'), await thirdPartyLicenses());

const archivePath = join(DIST, archive);
await rm(archivePath, { force: true });
if (isWindows) {
  const tar = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe');
  await $`${tar} -a -c -f ${archivePath} -C ${staging} ${executable} ${licenses}`;
} else {
  await $`tar -czf ${archivePath} -C ${staging} ${executable} ${licenses}`;
}

const digest = new Bun.CryptoHasher('sha256')
  .update(await Bun.file(archivePath).arrayBuffer())
  .digest('hex');
await Bun.write(`${archivePath}.sha256`, `${digest}  ${archive}\n`);

console.log(`${archivePath}\n${digest}`);
