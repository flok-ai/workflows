import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { test } from 'node:test';

test('Foreman sends the strict platform-services run registration body', async (t) => {
  Object.assign(process.env, {
    WORKFLOW_TYPE: 'initial-release',
    TASK_REPOSITORY: 'owner/repo',
    TASK_ISSUE: '26',
    PLANNER_MODEL: 'example/planner',
    CODER_MODEL: 'example/coder',
    REVIEWER_MODEL: 'example/reviewer',
    CODER_FIX_MODEL: 'example/coder-fix',
  });
  t.mock.method(fs, 'readFile', async () => 'test-token');
  const write = Promise.withResolvers();
  t.mock.method(fs, 'writeFile', async (...args) => write.resolve(args));
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });

  const runId = 'e06b544d-c52e-42ad-9f2f-f98289199492';
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ runId }, { status: 201 }));
  t.mock.method(console, 'log', () => {});

  await import('../scripts/foreman.ts');
  assert.deepEqual(await write.promise, ['/tmp/foreman-run-id', runId, { mode: 0o600 }]);

  assert.equal(fetch.mock.callCount(), 1);
  const [url, request] = fetch.mock.calls[0].arguments;
  assert.equal(url, 'http://platform-services.platform.svc.cluster.local/api/runs');
  assert.equal(request.method, 'POST');
  assert.equal(request.headers.Authorization, 'Bearer test-token');
  assert.deepEqual(JSON.parse(request.body), {
    workflowType: 'initial-release',
    repository: 'owner/repo',
    issueNumber: 26,
    stepModels: {
      planner: 'example/planner',
      coder: 'example/coder',
      reviewer: 'example/reviewer',
      'coder-fix': 'example/coder-fix',
    },
  });
});
