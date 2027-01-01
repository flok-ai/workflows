import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { test } from 'node:test';
import { postStep } from '../steps/shared/post.ts';
import { reportStep } from '../steps/shared/report-step.ts';

const startedAt = '2026-01-01T00:00:00Z';
const transcript = Buffer.from('{"accumulated_usage":{"input_tokens":4,"output_tokens":2,"cache_write_input_tokens":0}}');
const sasUrl = 'https://example.test/transcript?secret=fake';
const api = 'http://platform-services.platform.svc.cluster.local/api';

function mockReport(t, {
  failedExport = false, exported = transcript, summary, branch, assessment, request, startFile,
}) {
  let tokenReads = 0;
  const goose = t.mock.method(
    childProcess, 'execFileSync', (command) => {
      if (command === 'git') {
        if (branch === undefined) {
          throw new Error('No checkout');
        }
        return branch;
      }
      if (failedExport) {
        throw new Error(sasUrl);
      }
    },
  );
  t.mock.method(
    fs, 'readFile', async (path) => {
      if (path === '/workspace/.step-started-at') {
        if (startFile === undefined) {
          throw new Error('No recorded start time');
        }
        return startFile;
      }
      if (path === '/workspace/summary.md') {
        if (summary === undefined) {
          throw new Error('No summary');
        }
        return summary;
      }
      if (path === '/workspace/assessment.json') {
        if (assessment === undefined) {
          throw new Error('No assessment');
        }
        return assessment;
      }
      if (path === '/workspace/transcript.json') {
        return exported;
      }
      assert.equal(path, '/var/run/secrets/platform-services/token');
      return 'token-' + ++tokenReads;
    },
  );
  const fetch = t.mock.method(
    globalThis, 'fetch', request,
  );
  const log = t.mock.method(
    console, 'log', () => {},
  );
  const timeout = t.mock.method(AbortSignal, 'timeout');
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  return {
    goose,
    fetch,
    log,
    timeout,
  };
}

test('shared post uses the recorded start time and preserves role and exit code', async (t) => {
  const { fetch } = mockReport(t, {
    failedExport: true,
    startFile: startedAt + '\n',
    branch: 'agent/7-test-retry\n',
    request: async () => Response.json({}),
  });
  await postStep(
    '/workspace', 143, 'coder',
  );
  const body = JSON.parse(fetch.mock.calls[0].arguments[1].body);
  assert.equal(body.startedAt, startedAt);
  assert.equal(body.exitCode, 143);
  assert.equal(body.branch, 'agent/7-test-retry');
});

test('shared post reports a missing timestamp before sending a request', async (t) => {
  const { fetch } = mockReport(t, { request: async () => Response.json({}) });
  await assert.rejects(postStep('/workspace', 1), { message: 'Step start timestamp unavailable' });
  assert.equal(fetch.mock.calls.length, 0);
});

for (const [exitCode, timeoutMs] of [[0, 60_000], [143, 4000]]) {
  test('exports the transcript and reports usage for exit code ' + exitCode, async (t) => {
    const responses = [
      Response.json({
        id: 'artifact',
        upload: { url: sasUrl },
      }, { status: 201 }),
      new Response(null, { status: 201 }),
      Response.json({ state: 'uploaded' }),
      Response.json({ stepId: 'step-id' }),
    ];
    const {
      goose, fetch, timeout,
    } = mockReport(t, { request: async () => responses.shift() });
    await reportStep(startedAt, exitCode);
    assert.equal(goose.mock.calls[0].arguments[2].timeout, timeoutMs);
    assert.deepEqual(timeout.mock.calls.map(({ arguments: args }) => args[0]), Array(4).fill(timeoutMs));

    assert.deepEqual(goose.mock.calls[0].arguments.slice(0, 2), [
      'goose',
      [
        'session',
        'export',
        '--name',
        'step',
        '--format',
        'json',
        '-o',
        '/workspace/transcript.json',
      ],
    ]);
    const calls = fetch.mock.calls.map(({ arguments: [url, options] }) => [
      url,
      options.method,
      options.headers.Authorization,
    ]);
    assert.deepEqual(calls, [
      [
        api + '/artifacts',
        'POST',
        'Bearer token-1',
      ],
      [
        sasUrl,
        'PUT',
        undefined,
      ],
      [
        api + '/artifacts/artifact',
        'PUT',
        'Bearer token-2',
      ],
      [
        api + '/steps/report',
        'POST',
        'Bearer token-3',
      ],
    ]);
    const [
      register,
      upload,
      confirm,
      report,
    ] = fetch.mock.calls.map(({ arguments: [, options] }) => options);
    assert.deepEqual(JSON.parse(register.body), {
      name: 'transcript',
      contentType: 'application/json',
    });
    assert.equal(upload.headers['x-ms-blob-type'], 'BlockBlob');
    assert.equal(upload.body, transcript);
    assert.deepEqual(JSON.parse(confirm.body), {
      state: 'uploaded',
      sizeBytes: transcript.length,
      sha256: 'a6c7b6a601ce13c041d83046f0e9ba9526d6c17e0825843f49916f88ce79987c',
    });

    const { finishedAt, ...body } = JSON.parse(report.body);
    assert.ok(Date.parse(finishedAt) >= Date.parse(startedAt));
    assert.deepEqual(body, {
      startedAt,
      exitCode,
      usage: {
        inputTokens: 4,
        outputTokens: 2,
        cacheReadInputTokens: null,
        cacheWriteInputTokens: 0,
      },
      stopSignal: null,
      summary: null,
    });
  });
}

test('failed export skips upload and sends null usage, accepting a 409', async (t) => {
  const { fetch, log } = mockReport(t, {
    failedExport: true,
    request: async () => new Response(null, { status: 409 }),
  });
  await reportStep(startedAt, 78);

  assert.equal(fetch.mock.callCount(), 1);
  const [url, options] = fetch.mock.calls[0].arguments;
  assert.equal(url, api + '/steps/report');
  assert.equal(JSON.parse(options.body).usage, null);
  assert.equal(JSON.parse(options.body).stopSignal, null);
  assert.equal(JSON.parse(options.body).exitCode, 78);
  assert.deepEqual(log.mock.calls.map(({ arguments: args }) => args[0]), ['Transcript export failed', 'Step report recorded']);
});

const creditsNotification = {
  type: 'systemNotification',
  notificationType: 'creditsExhausted',
};
const turnLimitError = {
  type: 'error',
  kind: 'resourceExhausted',
};

const stopCases = [
  // Minimal transcript fixtures based on the reviewer and planner runs in #45.
  [
    'reviewer credits exhaustion',
    2,
    [{ content: [creditsNotification] }],
    'credits_exhausted',
  ],
  [
    'planner turn limit',
    1,
    [{ content: [turnLimitError] }],
    'turn_limit_reached',
  ],
  [
    'context limit',
    1,
    [
      {
        content: [
          {
            type: 'error',
            kind: 'contextLengthExceeded',
          },
        ],
      },
    ],
    'context_exceeded',
  ],
  [
    'authentication',
    1,
    [
      {
        content: [
          {
            type: 'error',
            kind: 'authentication',
          },
        ],
      },
    ],
    'auth_failed',
  ],
  [
    'generic error',
    1,
    [
      {
        content: [
          {
            type: 'error',
            kind: 'other',
            message: "I've reached the maximum number of actions",
          },
        ],
      },
    ],
    null,
  ],
  [
    'empty conversation',
    1,
    [],
    null,
  ],
  [
    'missing conversation',
    1,
    undefined,
    null,
  ],
  [
    'signal in an earlier message',
    1,
    [{ content: [creditsNotification] }, { content: [{ type: 'text' }] }],
    null,
  ],
  [
    'signal after a text block on exit 0',
    0,
    [{ content: [{ type: 'text' }, turnLimitError] }],
    'turn_limit_reached',
  ],
];

for (const [
  label,
  exitCode,
  conversation,
  expected,
] of stopCases) {
  test('reports the stop signal for ' + label, async (t) => {
    const exported = Buffer.from(JSON.stringify({
      conversation,
      accumulated_usage: { input_tokens: 4 },
    }));
    const { fetch } = mockReport(t, {
      exported,
      request: async (url) => new Response(null, { status: url.endsWith('/steps/report') ? 200 : 500 }),
    });
    await reportStep(startedAt, exitCode);

    const [url, options] = fetch.mock.calls.at(-1).arguments;
    assert.equal(url, api + '/steps/report');
    const body = JSON.parse(options.body);
    assert.equal(body.exitCode, exitCode);
    assert.equal(body.stopSignal, expected);
    assert.equal(body.usage.inputTokens, 4);
  });
}

test('malformed transcript JSON still sends a step report', async (t) => {
  const { fetch } = mockReport(t, {
    exported: Buffer.from('{'),
    request: async () => new Response(null, { status: 200 }),
  });
  await reportStep(startedAt, 1);

  assert.equal(fetch.mock.callCount(), 1);
  const [url, options] = fetch.mock.calls[0].arguments;
  assert.equal(url, api + '/steps/report');
  const body = JSON.parse(options.body);
  assert.equal(body.usage, null);
  assert.equal(body.stopSignal, null);
});

test('network failures in upload and report resolve without leaking request details', async (t) => {
  const { fetch, log } = mockReport(t, {
    request: async () => {
      throw new Error(sasUrl);
    },
  });
  await reportStep(startedAt, 1);

  assert.equal(fetch.mock.callCount(), 2);
  assert.equal(fetch.mock.calls[1].arguments[0], api + '/steps/report');
  assert.equal(JSON.parse(fetch.mock.calls[1].arguments[1].body).usage.inputTokens, 4);
  assert.deepEqual(log.mock.calls.map(({ arguments: args }) => args[0]), ['Transcript upload failed', 'Step report failed']);
});

for (const [
  label,
  summary,
  expected,
] of [
    [
      'normal summary',
      'What happened: implemented the change.\nUnclear or unresolved: none',
      'What happened: implemented the change.\nUnclear or unresolved: none',
    ],
    [
      'overlong summary',
      'x'.repeat(2000),
      'x'.repeat(1500),
    ],
    [
      'empty summary',
      ' \n',
      null,
    ],
    [
      'missing summary',
      undefined,
      null,
    ],
  ]) {
  test('reports ' + label + ' even when the agent fails', async (t) => {
    const { fetch } = mockReport(t, {
      failedExport: true,
      summary,
      request: async () => new Response(null, { status: 200 }),
    });
    await reportStep(startedAt, 1);
    const body = JSON.parse(fetch.mock.calls[0].arguments[1].body);
    assert.equal(body.summary, expected);
    assert.equal(body.exitCode, 1);
    assert.equal(Object.hasOwn(body, 'branch'), false);
  });
}

for (const [
  label,
  branch,
  expected,
] of [
    [
      'pushed branch',
      'agent/53-step-summaries\n',
      'agent/53-step-summaries',
    ],
    [
      'detached HEAD',
      '\n',
      null,
    ],
    [
      'missing checkout',
      undefined,
      null,
    ],
  ]) {
  test('coder reports ' + label + ' after failure before a PR', async (t) => {
    const { fetch, goose } = mockReport(t, {
      failedExport: true,
      branch,
      request: async () => new Response(null, { status: 200 }),
    });
    await reportStep(
      startedAt, 1, 'coder',
    );
    const [
      command,
      args,
      options,
    ] = goose.mock.calls[0].arguments;
    assert.equal(command, 'git');
    assert.deepEqual(args, ['branch', '--show-current']);
    assert.equal(options.cwd, '/workspace/repository');
    const body = JSON.parse(fetch.mock.calls[0].arguments[1].body);
    assert.equal(body.branch, expected);
    assert.equal(body.exitCode, 1);
  });
}

for (const role of [
  'planner',
  'reviewer',
  'coder-fix',
]) {
  test(role + ' sends its summary without a coder-only branch field', async (t) => {
    const { fetch, goose } = mockReport(t, {
      failedExport: true,
      summary: 'Unclear or unresolved: verification pending',
      branch: 'main',
      request: async () => new Response(null, { status: 200 }),
    });
    await reportStep(
      startedAt, 0, role,
    );
    const body = JSON.parse(fetch.mock.calls[0].arguments[1].body);
    assert.equal(body.summary, 'Unclear or unresolved: verification pending');
    assert.equal(Object.hasOwn(body, 'branch'), false);
    assert.equal(goose.mock.calls.some(({ arguments: args }) => args[0] === 'git'), false);
  });
}

test('coder TERM report retains summary and branch', async (t) => {
  const { fetch } = mockReport(t, {
    failedExport: true,
    summary: 'Unclear or unresolved: tests interrupted',
    branch: 'agent/53-step-summaries\n',
    request: async () => new Response(null, { status: 200 }),
  });
  await reportStep(
    startedAt, 143, 'coder',
  );
  const body = JSON.parse(fetch.mock.calls[0].arguments[1].body);
  assert.equal(body.summary, 'Unclear or unresolved: tests interrupted');
  assert.equal(body.branch, 'agent/53-step-summaries');
  assert.equal(body.exitCode, 143);
});

const validAssessment = {
  version: 1,
  kind: 'feature',
  estimatedMinutes: 120,
  specification: 'partial',
  rationale: 'Touches scripts/report-step.ts; risk is the contract with platform services.',
};

function mockAssessment(t, assessment) {
  return mockReport(t, {
    failedExport: true,
    request: async () => new Response(null, { status: 200 }),
    assessment,
  });
}

test('planner sends a valid version 1 assessment and drops unknown fields', async (t) => {
  const { fetch } = mockAssessment(t, JSON.stringify({
    ...validAssessment,
    size: 'medium',
  }));
  await reportStep(
    startedAt, 0, 'planner',
  );
  const body = JSON.parse(fetch.mock.calls[0].arguments[1].body);
  assert.deepEqual(body.assessment, validAssessment);
});

const invalidAssessments = [
  [
    'wrong version',
    {
      ...validAssessment,
      version: 2,
    },
    'version is not 1',
  ],
  [
    'non-integer minutes',
    {
      ...validAssessment,
      estimatedMinutes: 12.5,
    },
    'estimatedMinutes is not an integer from 1 to 100000',
  ],
  [
    'string minutes',
    {
      ...validAssessment,
      estimatedMinutes: '30',
    },
    'estimatedMinutes is not an integer from 1 to 100000',
  ],
  [
    'zero minutes',
    {
      ...validAssessment,
      estimatedMinutes: 0,
    },
    'estimatedMinutes is not an integer from 1 to 100000',
  ],
  [
    'too many minutes',
    {
      ...validAssessment,
      estimatedMinutes: 100_001,
    },
    'estimatedMinutes is not an integer from 1 to 100000',
  ],
  [
    'non-string rationale',
    {
      ...validAssessment,
      rationale: 42,
    },
    'rationale is not a string',
  ],
  [
    'unknown kind',
    {
      ...validAssessment,
      kind: 'chore',
    },
    'kind is not allowed',
  ],
  [
    'unknown specification',
    {
      ...validAssessment,
      specification: 'vague',
    },
    'specification is not allowed',
  ],
  [
    'array',
    [validAssessment],
    'not a JSON object',
  ],
];

for (const [
  label,
  assessment,
  reason,
] of invalidAssessments) {
  test('planner omits an invalid assessment: ' + label, async (t) => {
    const { fetch, log } = mockAssessment(t, JSON.stringify(assessment));
    await reportStep(
      startedAt, 0, 'planner',
    );
    const body = JSON.parse(fetch.mock.calls[0].arguments[1].body);
    assert.equal(Object.hasOwn(body, 'assessment'), false);
    assert.equal(body.exitCode, 0);
    assert.ok(log.mock.calls.some(({ arguments: args }) => args[0] === 'Assessment omitted: ' + reason));
  });
}

test('planner omits an assessment that is not JSON', async (t) => {
  const { fetch, log } = mockAssessment(t, '{');
  await reportStep(
    startedAt, 0, 'planner',
  );
  assert.equal(Object.hasOwn(JSON.parse(fetch.mock.calls[0].arguments[1].body), 'assessment'), false);
  assert.ok(log.mock.calls.some(({ arguments: args }) => args[0] === 'Assessment omitted: not valid JSON'));
});

test('planner without an assessment file still reports and logs why', async (t) => {
  const { fetch, log } = mockAssessment(t, undefined);
  await reportStep(
    startedAt, 1, 'planner',
  );
  const body = JSON.parse(fetch.mock.calls[0].arguments[1].body);
  assert.equal(Object.hasOwn(body, 'assessment'), false);
  assert.equal(body.exitCode, 1);
  assert.ok(log.mock.calls.some(({ arguments: args }) => args[0] === 'Assessment omitted: file missing or unreadable'));
});

for (const role of [
  undefined,
  'coder',
  'reviewer',
  'coder-fix',
]) {
  test((role ?? 'unnamed') + ' role never sends an assessment', async (t) => {
    const { fetch, goose } = mockAssessment(t, JSON.stringify(validAssessment));
    await reportStep(
      startedAt, 0, role,
    );
    assert.equal(Object.hasOwn(JSON.parse(fetch.mock.calls[0].arguments[1].body), 'assessment'), false);
    assert.equal(goose.mock.calls.length > 0, true);
  });
}

test('planner truncates a rationale over 1000 characters and keeps the estimate', async (t) => {
  const { fetch, log } = mockAssessment(t, JSON.stringify({
    ...validAssessment,
    rationale: 'x'.repeat(1500),
  }));
  await reportStep(
    startedAt, 0, 'planner',
  );
  const body = JSON.parse(fetch.mock.calls[0].arguments[1].body);
  assert.deepEqual(body.assessment, {
    ...validAssessment,
    rationale: 'x'.repeat(1000),
  });
  assert.ok(log.mock.calls.some(({ arguments: args }) => args[0] === 'Assessment rationale truncated to 1000 characters'));
});
