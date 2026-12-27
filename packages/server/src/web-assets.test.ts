import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStore } from '@runwire/core';
import { createServer } from './createServer';

let parent: string;
let webRoot: string;
let base: string;
let stop: () => void;

beforeAll(async () => {
  parent = await mkdtemp(join(tmpdir(), 'runwire-web-'));
  webRoot = join(parent, 'dist');
  await mkdir(join(webRoot, 'assets'), { recursive: true });
  await writeFile(join(parent, 'outside.txt'), 'outside');
  await writeFile(join(webRoot, 'index.html'), '<title>Runwire</title>');
  await writeFile(join(webRoot, 'favicon.svg'), '<svg/>');
  await writeFile(join(webRoot, 'assets', 'index-abc.js'), 'export {};');
  const store = openStore(':memory:');
  const server = createServer({ db: store.db, host: '127.0.0.1', port: 0, webRoot });
  base = `http://127.0.0.1:${server.port}`;
  stop = () => {
    server.stop(true);
    store.close();
  };
});

afterAll(async () => {
  stop();
  await rm(parent, { recursive: true, force: true });
});

describe('createServer webRoot', () => {
  test('serves the page at / and at client-side routes', async () => {
    for (const path of ['/', '/sessions/fake%3Aroot.1%2Fchild', '/api-docs']) {
      const res = await fetch(`${base}${path}`);
      expect(res.status, path).toBe(200);
      expect(res.headers.get('content-type'), path).toContain('text/html');
      expect(res.headers.get('cache-control'), path).toBe('no-cache');
      expect(res.headers.get('x-frame-options'), path).toBe('DENY');
      expect(await res.text(), path).toBe('<title>Runwire</title>');
    }
  });

  test('serves files with their own type and caches only hashed ones', async () => {
    const icon = await fetch(`${base}/favicon.svg`);
    expect(icon.headers.get('content-type')).toContain('image/svg+xml');
    expect(icon.headers.get('cache-control')).toBe('no-cache');

    const script = await fetch(`${base}/assets/index-abc.js`);
    expect(script.headers.get('content-type')).toContain('javascript');
    expect(script.headers.get('cache-control')).toContain('immutable');
  });

  test('a missing hashed asset and an unknown API path stay JSON 404s', async () => {
    for (const path of ['/assets/index-old.js', '/api/nope', '/api/']) {
      const res = await fetch(`${base}${path}`);
      expect(res.status, path).toBe(404);
      expect(await res.json(), path).toEqual({ error: 'not found' });
    }
  });

  test('never serves a file outside webRoot', async () => {
    for (const path of [
      '/..%2Foutside.txt',
      '/%2e%2e/outside.txt',
      '/assets/..%2F..%2Foutside.txt',
    ]) {
      expect(await (await fetch(`${base}${path}`)).text(), path).not.toBe('outside');
    }
  });

  test('refuses writes to the page', async () => {
    const res = await fetch(`${base}/`, { method: 'POST' });
    expect(res.status).toBe(405);
    expect(res.headers.get('allow')).toBe('GET, HEAD');
  });

  test('fails at startup when the page is missing', () => {
    const store = openStore(':memory:');
    try {
      expect(() =>
        createServer({
          db: store.db,
          host: '127.0.0.1',
          port: 0,
          webRoot: join(webRoot, 'assets'),
        }),
      ).toThrow(/web assets not found/);
    } finally {
      store.close();
    }
  });
});
