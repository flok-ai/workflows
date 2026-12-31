import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { githubClient } from '../steps/shared/github.ts';
import { reviewerHandoff } from '../steps/reviewer/scripts/handoff.ts';
import { reviewerSetup } from '../steps/reviewer/scripts/setup.ts';

const repository = 'example/repo';
const prUrl = 'https://github.com/example/repo/pull/42';
const baseCommit = 'a'.repeat(40);
const reviewedCommit = 'b'.repeat(40);
const newerCommit = 'c'.repeat(40);
const pr = {
  number: 42,
  baseRefOid: baseCommit,
  headRefOid: reviewedCommit,
};

function mockReviewer(t) {
  const directory = mkdtempSync(join(tmpdir(), 'reviewer-test-'));
  const originalPath = process.env.PATH;
  process.env.PATH = directory + delimiter + originalPath;
  t.after(() => {
    process.env.PATH = originalPath;
    rmSync(directory, {
      recursive: true,
      force: true,
    });
  });
  const write = (name, contents, options) => writeFileSync(join(directory, name), contents, options);
  const read = (name) => readFileSync(join(directory, name), 'utf8');
  write('gh', "#!/bin/sh\nprintf '%s\\n' '{\"number\":7,\"comments\":[]}'\n", { mode: 0o700 });
  const plan = Buffer.from('Fixture plan\n');
  const planService = {
    baseUrl: 'http://platform.test',
    readToken: async () => 'fixture',
    fetch: async (url) => {
      switch (url) {
        case 'http://platform.test/api/artifacts':
          return Response.json({ artifacts: [{
            id: 'plan',
            name: 'plan',
            state: 'uploaded',
            sizeBytes: plan.length,
            sha256: createHash('sha256').update(plan).digest('hex'),
          }] });
        case 'http://platform.test/api/artifacts/plan/sas':
          return Response.json({ url: 'https://storage.test/plan' });
        case 'https://storage.test/plan':
          return new Response(plan);
        default:
          assert.fail('Unexpected plan request');
      }
    },
  };
  const calls = [];
  function client({ liveHead = reviewedCommit, diff = '', status = 200 } = {}) {
    return githubClient('ghs_fixture', async (url, init) => {
      const endpoint = new URL(url).pathname;
      const headers = new Headers(init.headers);
      calls.push({
        endpoint,
        method: init.method,
        authorization: headers.get('authorization'),
        accept: headers.get('accept'),
        body: init.body ? JSON.parse(init.body) : undefined,
      });
      if (endpoint.endsWith('/pulls/42')) {
        return Response.json({
          number: pr.number,
          base: { sha: baseCommit },
          head: { sha: liveHead },
        });
      }
      if (status !== 200 || endpoint.endsWith('/reviews')) {
        return Response.json({ message: 'private-test-response' }, { status });
      }
      return new Response(diff, { headers: { 'Content-Type': 'text/plain' } });
    });
  }
  return {
    calls,
    read,
    write,
    setup: (options) => reviewerSetup({
      workspace: directory,
      repository,
      issue: '7',
      prUrl,
    }, client(options), planService),
    handoff: (options) => reviewerHandoff(directory, repository, client(options)),
  };
}

for (const diff of ['diff --git a/example b/example\n', '']) {
  test('reviewer setup fetches a SHA-pinned ' + (diff ? 'diff' : 'empty diff'), async (t) => {
    const reviewer = mockReviewer(t);
    await reviewer.setup({ diff });
    assert.deepEqual(JSON.parse(reviewer.read('.review-pr.json')), pr);
    assert.deepEqual(JSON.parse(reviewer.read('issue.json')), {
      number: 7,
      comments: [],
    });
    assert.equal(reviewer.read('pr.diff'), diff);
    assert.deepEqual(reviewer.calls.map((call) => call.endpoint), [
      '/repos/' + repository + '/pulls/42',
      '/repos/' + repository + '/compare/' + baseCommit + '...' + reviewedCommit,
    ]);
    assert.ok(reviewer.calls.every((call) => call.method === 'GET'));
    assert.equal(reviewer.calls[1].accept, 'application/vnd.github.diff');
  });
}

for (const [verdict, label] of [['approve', 'Approve'], ['changes_requested', 'Changes requested']]) {
  test('reviewer posts ' + verdict + ' against the captured head after a push', async (t) => {
    const reviewer = mockReviewer(t);
    await reviewer.setup();
    const review = '## Summary\n\nReviewed changes.\n\nVerdict: ' + verdict;
    reviewer.write('review.md', review + '\n');
    reviewer.write('.review-verdict', verdict);

    reviewer.calls.length = 0;
    await reviewer.handoff({ liveHead: newerCommit });
    assert.equal(reviewer.calls.length, 1);
    const [post] = reviewer.calls;
    assert.equal(post.method, 'POST');
    assert.equal(post.endpoint, '/repos/' + repository + '/pulls/' + pr.number + '/reviews');
    assert.equal(post.authorization, 'token ghs_fixture');
    assert.deepEqual(post.body, {
      event: 'COMMENT',
      commit_id: reviewedCommit,
      body: '## Verdict\n\n' + label + ', reviewed at ' + reviewedCommit + '\n\n' + review,
    });
    assert.equal(reviewer.read('review.md'), review + '\n');
  });
}

test('reviewer setup fails when the pinned diff request fails', async (t) => {
  const reviewer = mockReviewer(t);
  await assert.rejects(reviewer.setup({ status: 422 }), { message: 'GitHub request returned HTTP 422' });
  assert.equal(reviewer.calls.length, 2);
});

for (const [status, code, message] of [
  [408, 75, 'GitHub temporarily unavailable'],
  [422, 1, 'GitHub request returned HTTP 422'],
  [429, 1, 'GitHub request returned HTTP 429'],
  [503, 75, 'GitHub temporarily unavailable'],
]) {
  test('reviewer handoff makes one request when GitHub returns ' + status, async (t) => {
    const reviewer = mockReviewer(t);
    reviewer.write('.review-pr.json', JSON.stringify(pr));
    reviewer.write('review.md', 'Verdict: approve\n');
    reviewer.write('.review-verdict', 'approve');
    await assert.rejects(reviewer.handoff({ status }), {
      message,
      exitCode: code,
    });
    assert.equal(reviewer.calls.length, 1);
  });
}

test('reviewer handoff rejects an unknown verdict without posting', async (t) => {
  const reviewer = mockReviewer(t);
  reviewer.write('.review-pr.json', JSON.stringify(pr));
  reviewer.write('review.md', 'Verdict: unknown\n');
  reviewer.write('.review-verdict', 'unknown');
  await assert.rejects(reviewer.handoff(), /Invalid review verdict/);
  assert.deepEqual(reviewer.calls, []);
});
