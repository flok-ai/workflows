import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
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
  const read = t.mock.method(
    fs, 'readFile', async () => 'test-token\n',
  );
  const fetch = t.mock.method(
    globalThis, 'fetch', async () => new Response('private response', { status }),
  );
  const log = t.mock.method(
    console, 'log', () => {},
  );
  const error = t.mock.method(
    console, 'error', () => {},
  );
  t.mock.method(
    console, 'warn', () => {},
  );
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
  assert.equal(Object.hasOwn(body, 'pullRequest'), false);
  assert.equal(fetch.mock.callCount(), 1);
  assert.deepEqual(body.failures, []);
  assert.deepEqual(log.mock.calls[0].arguments, ['Run already reported']);
});

test('rejects malformed failure input before sending a request', async (t) => {
  const {
    read, fetch, error,
  } = mockReport(t);
  for (const failures of [
    'invalid private JSON',
    '{"message":"not a list"}',
    '[{}]',
  ]) {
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

for (const [
  description,
  cause,
  expected,
] of [
    [
      'a safe code',
      { code: 'ECONNREFUSED' },
      'Run report failed: ECONNREFUSED',
    ],
    [
      'a missing code',
      {},
      'Run report failed',
    ],
    [
      'an unsafe code',
      { code: 'ECONNREFUSED\nprivate cause' },
      'Run report failed',
    ],
  ]) {
  test('reports a fetch failure with ' + description + ' once', async (t) => {
    const { fetch, error } = mockReport(t);
    fetch.mock.mockImplementation(async () => {
      throw new TypeError('private request details', { cause });
    });
    assert.equal(await reportRun(env), 1);
    assert.equal(fetch.mock.callCount(), 1);
    assert.deepEqual(error.mock.calls[0].arguments, [expected]);
  });
}

test('reports a fetch timeout once', async (t) => {
  const { fetch, error } = mockReport(t);
  fetch.mock.mockImplementation(async () => {
    throw new DOMException('private timeout details', 'TimeoutError');
  });
  assert.equal(await reportRun(env), 1);
  assert.equal(fetch.mock.callCount(), 1);
  assert.deepEqual(error.mock.calls[0].arguments, ['Run report timed out']);
});

const title = 'Add run reporter context';
const description = 'Fetch and summarize the pull request.';
const brokerUrl = 'http://broker.test/v1/github-token';
const githubUrl = 'https://api.github.com/repos/example/repo/pulls/7';
const gatewayUrl = 'https://ai-gateway.vercel.sh/v1/chat/completions';
const model = 'anthropic/claude-haiku-5.5';

for (const scenario of [
  'success',
  'gateway failure',
  'GitHub failure',
]) {
  test('reports the original run outcome with PR enrichment on ' + scenario, async (t) => {
    const { fetch } = mockReport(t);
    t.mock.property(
      process, 'env', {
        ...process.env,
        TLDR_MODEL: model,
        TLDR_REGION: 'eu',
      },
    );
    fetch.mock.mockImplementation(async (url) => {
      switch (url) {
        case brokerUrl:
          return Response.json({ token: 'installation-token' });
        case githubUrl:
          return scenario === 'GitHub failure' ? new Response(null, { status: 404 }) : Response.json({
            number: 7,
            title,
            body: description,
          });
        case gatewayUrl:
          if (scenario === 'gateway failure') {
            throw new DOMException('unreachable', 'TimeoutError');
          }
          return Response.json({
            choices: [
              {
                finish_reason: 'stop',
                message: { content: 'First sentence. Second sentence. Third sentence.' },
              },
            ],
          });
        default:
          return new Response(null, { status: 200 });
      }
    });
    const failures = [
      {
        displayName: 'reviewer',
        templateName: 'reviewer',
        phase: 'Failed',
        message: 'Reviewer failed',
        podName: 'test-reviewer',
        finishedAt: null,
      },
    ];
    assert.equal(await reportRun({
      ...env,
      WORKFLOW_STATUS: 'Failed',
      WORKFLOW_FAILURES: JSON.stringify(failures),
      GH_TOKEN_BROKER_URL: brokerUrl,
    }), 0);

    const calls = fetch.mock.calls.map(call => call.arguments);
    assert.deepEqual(calls.map(([url]) => url), [
      brokerUrl,
      githubUrl,
      ...(scenario === 'GitHub failure' ? [] : [gatewayUrl]),
      'http://platform-services.platform.svc.cluster.local/api/runs/report',
    ]);
    assert.equal(calls[1][1].headers.Authorization, 'Bearer installation-token');
    const report = JSON.parse(calls.at(-1)[1].body);
    assert.equal(report.status, 'Failed');
    assert.equal(report.prUrl, env.PR_URL);
    assert.deepEqual(report.failures, failures);

    if (scenario === 'success') {
      const request = JSON.parse(calls[2][1].body);
      assert.equal(request.model, model);
      assert.equal(request.providerOptions.gateway.inferenceRegion.geoRegion, 'eu');
      assert.deepEqual(report.pullRequest, {
        title,
        tldr: 'First sentence. Second sentence.',
        tldrModel: model,
        tldrSourceHash: createHash('sha256').update(title + '\n' + description).digest('hex'),
      });
    } else if (scenario === 'gateway failure') {
      assert.deepEqual(report.pullRequest, {
        title,
        tldr: null,
        tldrModel: null,
        tldrSourceHash: null,
      });
    } else {
      assert.equal(Object.hasOwn(report, 'pullRequest'), false);
    }
  });
}
