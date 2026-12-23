import { strict as assert } from 'node:assert';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { version } from '../package.json';
import { archive, DIST, executable, isWindows } from './release-target';
import { ROOT } from './repo';

const work = await mkdtemp(join(tmpdir(), 'runwire-smoke-'));
const installDir = join(work, 'bin');
const project = join(work, 'project');
const binary = join(installDir, executable);
const db = join(work, 'runwire.db');

const modifiesUserPath = isWindows && process.env.CI === 'true';

let corruptChecksum = false;
const downloads = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  fetch(req) {
    const name = new URL(req.url).pathname.slice(1);
    if (name !== archive && name !== `${archive}.sha256`)
      return new Response(null, { status: 404 });
    if (corruptChecksum && name.endsWith('.sha256')) return new Response('0'.repeat(64));
    return new Response(Bun.file(join(DIST, name)));
  },
});

async function run(command: string[], env: Record<string, string> = {}) {
  const child = Bun.spawn(command, {
    cwd: project,
    env: { ...process.env, ...env },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { code, stdout, stderr };
}

function install() {
  const command = isWindows
    ? ['powershell', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File']
    : ['sh'];
  return run([...command, join(ROOT, 'scripts', isWindows ? 'install.ps1' : 'install.sh')], {
    RUNWIRE_DOWNLOAD_URL: `http://127.0.0.1:${downloads.port}`,
    RUNWIRE_INSTALL_DIR: installDir,
    RUNWIRE_NO_MODIFY_PATH: modifiesUserPath ? '' : '1',
  });
}

async function removeWorkDirectory(): Promise<void> {
  let failure: unknown;
  for (let attempt = 0; attempt < 10; attempt += 1) {
    try {
      await rm(work, { recursive: true, force: true });
      return;
    } catch (error) {
      failure = error;
      await Bun.sleep(500);
    }
  }
  console.warn(`could not remove ${work}: ${failure}`);
}

async function readListeningUrl(stream: ReadableStream<Uint8Array>): Promise<string> {
  const decoder = new TextDecoder();
  let output = '';
  for await (const chunk of stream) {
    output += decoder.decode(chunk, { stream: true });
    const url = output.match(/listening on (http:\/\/\S+)\s/)?.[1];
    if (url !== undefined) return url;
  }
  throw new Error(`runwire serve exited before listening: ${output}`);
}

try {
  await mkdir(project);
  await writeFile(join(project, 'bunfig.toml'), 'preload = ["./preload.ts"]\n');
  await writeFile(join(project, 'preload.ts'), 'console.log("project code was executed");\n');

  corruptChecksum = true;
  const rejected = await install();
  assert.notEqual(rejected.code, 0, 'the installer accepted a wrong checksum');
  assert.match(rejected.stderr + rejected.stdout, /checksum/);
  assert.equal(await Bun.file(binary).exists(), false);

  corruptChecksum = false;
  for (const attempt of ['install', 'reinstall']) {
    const installed = await install();
    assert.equal(installed.code, 0, `${attempt} failed: ${installed.stderr}`);
  }

  if (modifiesUserPath) {
    const readPath = "[Environment]::GetEnvironmentVariable('Path', 'User')";
    const { stdout } = await run(['powershell', '-NoProfile', '-Command', readPath]);
    const entries = stdout.trim().split(';');
    assert.equal(entries.filter((entry) => entry === installDir).length, 1, stdout);
  }

  const reported = await run([binary, '--version']);
  assert.deepEqual(reported, { code: 0, stdout: `${version}\n`, stderr: '' });

  const home = join(ROOT, 'fixtures/claude-code/all/home');
  const imported = await run([binary, 'import', '--home', home, '--db', db]);
  assert.equal(imported.code, 0, imported.stderr);

  const serve = Bun.spawn([binary, 'serve', '--port', '0', '--db', db], {
    cwd: project,
    stdout: 'ignore',
    stderr: 'pipe',
  });
  try {
    const url = await readListeningUrl(serve.stderr);
    const page = await (await fetch(url)).text();
    const script = page.match(/src="(\/assets\/[^"]+\.js)"/)?.[1];
    assert.ok(script, 'the page has no script');
    assert.equal((await fetch(`${url}${script}`)).status, 200);
    const sessions = (await (await fetch(`${url}/api/sessions`)).json()) as { total: number };
    assert.ok(sessions.total > 0, 'no sessions were imported');
  } finally {
    serve.kill();
    await serve.exited;
  }
  console.log(`smoke test passed: ${archive} ${version}`);
} finally {
  await downloads.stop(true);
  await removeWorkDirectory();
}
