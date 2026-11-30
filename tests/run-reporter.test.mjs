import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { test } from 'node:test';
import { reportRun } from '../scripts/run-reporter.ts';

const env = {
  WORKFLOW_STATUS: 'Succeeded',
  WORKFLOW_DURATION: '734.2',
  WORKFLOW_FAILURES: 'null',
  PR_URL: 'https://github.com/example/repo/pull/7',
};

function mockReport(t, status = 200) {
  const read = t.mock.method(fs, 'readFile', async () => 'test-token\n');
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('private response', { status }));
  const log = t.mock.method(console, 'log', () => {});
  const error = t.mock.method(console, 'error', () => {});
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  return {
    read,
    fetch,
    log,
    error,
  };
}

test('reports a successful workflow with the PR URL and an empty failure list', async (t) => {
  const { read, fetch } = mockReport(t);
  assert.equal(await reportRun(env), 0);

  assert.deepEqual(read.mock.calls[0].arguments, ['/var/run/secrets/platform-services/token', 'utf8']);
  const [url, request] = fetch.mock.calls[0].arguments;
  assert.equal(url, 'http://platform-services.platform.svc.cluster.local/api/runs/report');
  assert.equal(request.method, 'POST');
  assert.equal(request.headers.Authorization, 'Bearer test-token');
  assert.deepEqual(JSON.parse(request.body), {
    status: 'Succeeded',
    durationSeconds: 734.2,
    prUrl: env.PR_URL,
    failures: [],
  });
});

test('accepts 409 and reports an unresolved PR URL as null', async (t) => {
  const { fetch, log } = mockReport(t, 409);
  assert.equal(await reportRun({
    ...env,
    WORKFLOW_STATUS: 'Failed',
    WORKFLOW_FAILURES: '',
    PR_URL: '{{workflow.outputs.parameters.pr-url}}',
  }), 0);
  const body = JSON.parse(fetch.mock.calls[0].arguments[1].body);
  assert.equal(body.prUrl, null);
  assert.deepEqual(body.failures, []);
  assert.deepEqual(log.mock.calls[0].arguments, ['Run already reported']);
});

test('rejects malformed failure input before sending a request', async (t) => {
  const { read, fetch, error } = mockReport(t);
  for (const failures of ['invalid private JSON', '{"message":"not a list"}', '[{}]']) {
    assert.equal(await reportRun({
      ...env,
      WORKFLOW_FAILURES: failures,
    }), 1);
  }
  assert.equal(fetch.mock.callCount(), 0);
  assert.equal(read.mock.callCount(), 0);
  assert.deepEqual(error.mock.calls[0].arguments, ['Invalid workflow report inputs']);
});

test('keeps the first 50 failures and truncates their messages', async (t) => {
  const { fetch } = mockReport(t);
  const failures = Array.from({ length: 51 }, (_, i) => ({
    displayName: 'step-' + i,
    templateName: 'planner',
    phase: 'Failed',
    message: '"error"\n' + 'x'.repeat(2000),
    podName: 'test-planner',
    finishedAt: '2026-11-30T10:12:03Z',
  }));
  assert.equal(await reportRun({
    ...env,
    WORKFLOW_STATUS: 'Failed',
    WORKFLOW_FAILURES: JSON.stringify(JSON.stringify(failures)),
    PR_URL: '',
  }), 0);
  assert.deepEqual(JSON.parse(fetch.mock.calls[0].arguments[1].body).failures, failures.slice(0, 50).map((failure) => ({
    ...failure,
    message: failure.message.slice(0, 2000),
  })));
});

test('returns nonzero on a failed report and logs only the status', async (t) => {
  const { error } = mockReport(t, 500);
  assert.equal(await reportRun(env), 1);
  assert.deepEqual(error.mock.calls[0].arguments, ['Run report returned HTTP 500']);
});
