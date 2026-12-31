// Shared by the phase tests: a temporary workspace and a fake fetch that records requests.
import fs from 'node:fs/promises';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import timers from 'node:timers/promises';

export const platformUrl = 'http://platform-services.platform.svc.cluster.local/api';

export function workspace(t, files = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'phase-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  for (const [name, contents] of Object.entries(files)) {
    writeFileSync(join(directory, name), contents);
  }
  return {
    directory,
    read: (name) => readFileSync(join(directory, name), 'utf8'),
  };
}

// The projected token exists only in the pod. Every other file is read as usual.
export function mockPlatformToken(t) {
  const readFile = fs.readFile;
  t.mock.method(fs, 'readFile', async (path, ...args) => {
    return path === '/var/run/secrets/platform-services/token' ? 'platform-token\n' : readFile(path, ...args);
  });
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
}

export function captureLog(t) {
  const lines = [];
  for (const method of ['log', 'error', 'warn']) {
    t.mock.method(console, method, (line) => lines.push(line));
  }
  return lines;
}

// Replaces fetch, for platform-services, storage and GitHub alike. reply receives each
// request and returns its Response. Returns the requests sent, in order.
export function mockFetch(t, reply) {
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, options = {}) => {
    const request = {
      method: options.method ?? 'GET',
      url: String(url),
      headers: options.headers ?? {},
      body: options.body,
    };
    requests.push(request);
    return reply(request);
  });
  return requests;
}

// Makes retry pauses instant and records their lengths in seconds.
export function mockSleep(t) {
  const pauses = [];
  t.mock.method(timers, 'setTimeout', async (milliseconds) => {
    pauses.push(milliseconds / 1000);
  });
  syncBuiltinESMExports();
  return pauses;
}

// The method, URL and parsed body of each request, to compare in full.
export function sent(requests) {
  return requests.map(({ method, url, body }) => ({
    method,
    url,
    ...(body ? { body: JSON.parse(body) } : {}),
  }));
}
