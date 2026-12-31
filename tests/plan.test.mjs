import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { handoff } from '../steps/planner/scripts/handoff.ts';
import { runPhase } from '../steps/shared/phase.ts';
import { downloadPlan } from '../steps/shared/plan.ts';
import { captureLog, mockFetch, mockPlatformToken, platformUrl, workspace } from './support.mjs';

const text = '# Plan\n\nDo it.\n';
const sha256 = createHash('sha256').update(text).digest('hex');
const signedUrl = 'https://blob.example/plan?signature=private';
const plan = {
  id: 'plan 1',
  name: 'plan',
  state: 'uploaded',
  sizeBytes: Buffer.byteLength(text),
  sha256,
};

function setUp(t, responses, files) {
  mockPlatformToken(t);
  return {
    log: captureLog(t),
    requests: mockFetch(t, () => responses.shift()),
    work: workspace(t, files),
  };
}

const authorization = { Authorization: 'Bearer platform-token' };
const json = {
  ...authorization,
  'Content-Type': 'application/json',
};

test('plan download selects the uploaded plan, sends no token to storage and writes it', async (t) => {
  const { log, requests, work } = setUp(t, [
    Response.json({
      artifacts: [
        {
          ...plan,
          id: 'pending',
          state: 'pending',
        },
        {
          ...plan,
          id: 'transcript',
          name: 'transcript',
        },
        plan,
      ],
    }),
    Response.json({ url: signedUrl }),
    new Response(text),
  ]);

  assert.equal(await runPhase(() => downloadPlan({ workspace: work.directory })), 0);
  assert.equal(work.read('plan.md'), text);
  assert.deepEqual(requests, [
    {
      method: 'GET',
      url: platformUrl + '/artifacts',
      headers: authorization,
      body: undefined,
    },
    {
      method: 'GET',
      url: platformUrl + '/artifacts/plan%201/sas',
      headers: authorization,
      body: undefined,
    },
    {
      method: 'GET',
      url: signedUrl,
      headers: {},
      body: undefined,
    },
  ]);
  assert.deepEqual(log, ['Plan downloaded and verified']);
});

for (const [name, responses, message] of [
  ['no uploaded plan', () => [Response.json({ artifacts: [] })], 'Expected one uploaded plan'],
  ['two uploaded plans', () => [Response.json({ artifacts: [plan, plan] })], 'Expected one uploaded plan'],
  ['a rejected lookup', () => [new Response('private', { status: 403 })], 'Plan lookup returned HTTP 403'],
  ['a failed download', () => [
    Response.json({ artifacts: [plan] }),
    Response.json({ url: signedUrl }),
    new Response('private', { status: 503 }),
  ], 'Plan download failed'],
  ['a wrong hash', () => [
    Response.json({ artifacts: [plan] }),
    Response.json({ url: signedUrl }),
    new Response(text.replace('Do', 'No')),
  ], 'Plan integrity check failed'],
  ['a wrong size', () => [
    Response.json({
      artifacts: [{
        ...plan,
        sizeBytes: 1,
      }],
    }),
    Response.json({ url: signedUrl }),
    new Response(text),
  ], 'Plan integrity check failed'],
]) {
  test('plan download fails on ' + name + ' and writes no plan', async (t) => {
    const { log, work } = setUp(t, responses());

    assert.equal(await runPhase(() => downloadPlan({ workspace: work.directory })), 1);
    assert.deepEqual(log, [message]);
    assert.equal(existsSync(join(work.directory, 'plan.md')), false);
  });
}

const registration = () => Response.json({
  id: 'plan 1',
  upload: { url: signedUrl },
});

test('planner handoff registers, uploads and confirms the plan', async (t) => {
  const { log, requests, work } = setUp(t, [
    registration(),
    new Response(null, { status: 201 }),
    Response.json({ state: 'uploaded' }),
  ], { 'plan.md': text });

  assert.equal(await runPhase(() => handoff({ workspace: work.directory })), 0);
  assert.deepEqual(requests, [
    {
      method: 'POST',
      url: platformUrl + '/artifacts',
      headers: json,
      body: JSON.stringify({
        name: 'plan',
        contentType: 'text/markdown',
      }),
    },
    {
      method: 'PUT',
      url: signedUrl,
      headers: {
        'Content-Type': 'text/markdown',
        'x-ms-blob-type': 'BlockBlob',
      },
      body: Buffer.from(text),
    },
    {
      method: 'PUT',
      url: platformUrl + '/artifacts/plan%201',
      headers: json,
      body: JSON.stringify({
        state: 'uploaded',
        sizeBytes: Buffer.byteLength(text),
        sha256,
      }),
    },
  ]);
  assert.equal(work.read('.plan-uploaded'), '');
  assert.deepEqual(log, ['Plan uploaded and reported']);
});

for (const [name, responses, message] of [
  ['registration', () => [new Response(null, { status: 500 })], 'Artifact registration failed'],
  ['the blob upload', () => [registration(), new Response(null, { status: 403 })], 'Blob upload failed'],
  ['confirmation', () => [registration(), new Response(null), new Response(null, { status: 409 })], 'Artifact confirmation failed'],
  ['an unconfirmed state', () => [registration(), new Response(null), Response.json({ state: 'pending' })], 'Plan upload was not confirmed'],
]) {
  test('planner handoff leaves no delivery marker after a failure in ' + name, async (t) => {
    const { log, work } = setUp(t, responses(), { 'plan.md': text });

    assert.equal(await runPhase(() => handoff({ workspace: work.directory })), 1);
    assert.deepEqual(log, [message]);
    assert.equal(existsSync(join(work.directory, '.plan-uploaded')), false);
  });
}

const refused = () => {
  throw new TypeError('fetch failed', { cause: Object.assign(new Error('private'), { code: 'ECONNREFUSED' }) });
};

for (const [name, failAt, message] of [
  ['platform-services', platformUrl + '/artifacts', 'platform-services request failed: ECONNREFUSED'],
  ['storage', signedUrl, 'Plan download failed: ECONNREFUSED'],
]) {
  test('plan download names a connection failure to ' + name, async (t) => {
    mockPlatformToken(t);
    const log = captureLog(t);
    mockFetch(t, ({ url }) => {
      if (url === failAt) {
        return refused();
      }
      return url === platformUrl + '/artifacts'
        ? Response.json({ artifacts: [plan] })
        : Response.json({ url: signedUrl });
    });
    const work = workspace(t);

    assert.equal(await runPhase(() => downloadPlan({ workspace: work.directory })), 1);
    assert.deepEqual(log, [message]);
  });
}

test('an unexpected file error logs only its system code', async (t) => {
  mockPlatformToken(t);
  const log = captureLog(t);
  const work = workspace(t);

  assert.equal(await runPhase(() => handoff({ workspace: work.directory })), 1);
  assert.deepEqual(log, ['Step phase failed: ENOENT']);
});

for (const [name, size] of [['an empty', 0], ['an oversized', 1_000_001]]) {
  test('planner handoff rejects ' + name + ' plan without a request', async (t) => {
    const { log, requests, work } = setUp(t, [], { 'plan.md': 'x'.repeat(size) });

    assert.equal(await runPhase(() => handoff({ workspace: work.directory })), 1);
    assert.deepEqual(log, ['Plan must be 1 to 1000000 bytes']);
    assert.deepEqual(requests, []);
  });
}
