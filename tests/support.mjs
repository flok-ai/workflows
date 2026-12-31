// Shared by the phase tests: a temporary workspace and a fake fetch that records requests.
import fs from 'node:fs/promises';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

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
