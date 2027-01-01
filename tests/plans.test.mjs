import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import * as flok from '../steps/shared/index.ts';

const serviceUrl = 'http://platform.test';
const blobUrl = 'https://storage.test/plan?signed=fixture';
const plan = Buffer.from('# Plan for café\n');
const hash = createHash('sha256').update(plan).digest('hex');
const artifact = {
  id: 'plan-id',
  name: 'plan',
  state: 'uploaded',
  sizeBytes: plan.byteLength,
  sha256: hash,
};

async function fixture(t, ...responses) {
  const directory = await mkdtemp(join(tmpdir(), 'plans-test-'));
  t.after(() => rm(directory, {
    recursive: true,
    force: true,
  }));
  const calls = [];
  return {
    path: join(directory, 'plan.md'),
    calls,
    service: {
      baseUrl: serviceUrl,
      readToken: async () => 'fixture-token\n',
      fetch: async (url, init) => {
        calls.push({
          url,
          ...init,
        });
        const response = responses.shift();
        if (response instanceof Error) {
          throw response;
        }
        assert.ok(response, 'unexpected plan request');
        return response;
      },
    },
  };
}

function registration() {
  return Response.json({
    id: artifact.id,
    upload: { url: blobUrl },
  });
}

test('uploadPlan registers, uploads the measured bytes, and confirms the artifact', async (t) => {
  const env = await fixture(
    t, registration(), new Response(null, { status: 201 }), Response.json(artifact),
  );
  await writeFile(env.path, plan);
  await flok.uploadPlan(env.service, env.path);
  const [
    register,
    blob,
    confirm,
  ] = env.calls;
  assert.equal(env.calls.length, 3);
  assert.equal(register.url, serviceUrl + '/api/artifacts');
  assert.equal(register.method, 'POST');
  assert.deepEqual(JSON.parse(register.body), {
    name: 'plan',
    contentType: 'text/markdown',
  });
  assert.equal(blob.url, blobUrl);
  assert.equal(blob.method, 'PUT');
  assert.deepEqual(blob.headers, {
    'Content-Type': 'text/markdown',
    'x-ms-blob-type': 'BlockBlob',
  });
  assert.deepEqual(blob.body, plan);
  assert.equal(confirm.url, serviceUrl + '/api/artifacts/plan-id');
  assert.equal(confirm.method, 'PUT');
  assert.deepEqual(JSON.parse(confirm.body), {
    state: 'uploaded',
    sizeBytes: plan.byteLength,
    sha256: hash,
  });
  for (const call of [register, confirm]) {
    assert.equal(call.headers.Authorization, 'Bearer fixture-token');
    assert.equal(call.redirect, 'error');
    assert.ok(call.signal instanceof AbortSignal);
  }
});

test('uploadPlan rejects empty and oversized files before registering', async (t) => {
  const env = await fixture(t);
  for (const count of [0, 1_000_001]) {
    await writeFile(env.path, Buffer.alloc(count));
    await assert.rejects(flok.uploadPlan(env.service, env.path), /Plan size must be/);
  }
  assert.equal(env.calls.length, 0);
});

test('uploadPlan fails when Blob Storage succeeds but confirmation stays pending', async (t) => {
  const env = await fixture(
    t, registration(), new Response(null, { status: 201 }), Response.json({ state: 'pending' }),
  );
  await writeFile(env.path, plan);
  await assert.rejects(flok.uploadPlan(env.service, env.path), /Plan confirmation did not mark the artifact uploaded/);
  assert.equal(env.calls.length, 3);
});

test('uploadPlan suppresses signed URLs and skips confirmation on upload failure', async (t) => {
  const env = await fixture(
    t, registration(), new Error('Failure at ' + blobUrl),
  );
  await writeFile(env.path, plan);
  await assert.rejects(flok.uploadPlan(env.service, env.path), { message: 'Plan upload failed' });
  assert.equal(env.calls.length, 2);
});

test('downloadPlan writes only the verified uploaded plan', async (t) => {
  const env = await fixture(
    t, Response.json({ artifacts: [{ name: 'transcript' }, artifact] }),
    Response.json({ url: blobUrl }), new Response(plan),
  );
  await flok.downloadPlan(env.service, env.path);
  assert.deepEqual(await readFile(env.path), plan);
  assert.deepEqual(env.calls.map((call) => call.url), [
    serviceUrl + '/api/artifacts',
    serviceUrl + '/api/artifacts/plan-id/sas',
    blobUrl,
  ]);
  assert.equal(env.calls[2].headers, undefined);
});

test('downloadPlan rejects duplicate uploaded plans before requesting a URL', async (t) => {
  const env = await fixture(t, Response.json({ artifacts: [artifact, artifact] }));
  await assert.rejects(flok.downloadPlan(env.service, env.path), /Expected one uploaded plan/);
  assert.equal(env.calls.length, 1);
});

test('downloadPlan leaves the destination alone on size or digest mismatch', async (t) => {
  for (const bytes of [Buffer.concat([plan, plan]), Buffer.alloc(plan.length)]) {
    const env = await fixture(
      t, Response.json({ artifacts: [artifact] }), Response.json({ url: blobUrl }), new Response(bytes),
    );
    await writeFile(env.path, 'existing plan');
    await assert.rejects(flok.downloadPlan(env.service, env.path), /Plan integrity check failed/);
    assert.equal(await readFile(env.path, 'utf8'), 'existing plan');
  }
});
