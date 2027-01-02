import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { githubClient } from '../steps/shared/github.ts';
import { reviewerHandoff } from '../steps/reviewer/scripts/handoff.ts';
import { reviewerSetup } from '../steps/reviewer/scripts/setup.ts';
import { fixturePlanService } from './fixtures/plan-service.mjs';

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
  t.after(() => rmSync(directory, {
    recursive: true,
    force: true,
  }));
  const write = (name, contents) => writeFileSync(join(directory, name), contents);
  const read = (name) => readFileSync(join(directory, name), 'utf8');
  const planService = fixturePlanService();
  const calls = [];
  const originalPath = process.env.PATH;
  process.env.PATH = directory + delimiter + originalPath;
  t.after(() => {
    process.env.PATH = originalPath;
  });
  writeFileSync(
    join(directory, 'gh'), `#!/bin/sh
set -e
test "$1 $2 $3" = "repo clone ${repository}"
grep -qF '${reviewedCommit}' "$4/../.review-pr.json"
touch "$4/cloned"
`, { mode: 0o700 },
  );
  writeFileSync(
    join(directory, 'git'), `#!/bin/sh
set -e
test -f cloned
case "$*" in
  'cat-file -e ${reviewedCommit}^{commit}') ;;
  'checkout --detach ${reviewedCommit}') printf '%s' "$3" > checked-out ;;
  *) exit 1 ;;
esac
`, { mode: 0o700 },
  );
  function client({
    liveHead = reviewedCommit,
    diff = '',
    status = 200,
    connectionError,
    wait,
  } = {}) {
    return githubClient(
      'ghs_fixture', async (url, init) => {
        const endpoint = new URL(url).pathname;
        const headers = new Headers(init.headers);
        calls.push({
          endpoint,
          method: init.method,
          authorization: headers.get('authorization'),
          accept: headers.get('accept'),
          body: init.body ? JSON.parse(init.body) : undefined,
        });
        if (endpoint === '/graphql') {
          return Response.json({
            data: {
              repository: {
                issue: {
                  number: 7,
                  body: 'Fixture body',
                  title: 'Fixture issue',
                  url: 'https://github.com/example/repo/issues/7',
                  comments: { nodes: [] },
                },
              },
            },
          });
        }
        if (endpoint.endsWith('/pulls/42')) {
          return Response.json({
            number: pr.number,
            base: { sha: baseCommit },
            head: { sha: liveHead },
          });
        }
        if (connectionError && calls.length === 1 && endpoint.endsWith('/reviews')) {
          throw new TypeError('fetch failed', { cause: { code: connectionError } });
        }
        if (status !== 200 || endpoint.endsWith('/reviews')) {
          return Response.json({ message: 'private-test-response' }, { status });
        }
        return new Response(diff, { headers: { 'Content-Type': 'text/plain' } });
      }, wait,
    );
  }
  return {
    calls,
    read,
    write,
    setup: (options) => reviewerSetup(
      {
        workspace: directory,
        repository,
        issue: '7',
        prUrl,
      }, client(options), planService,
    ),
    handoff: (options) => reviewerHandoff(
      directory, repository, client(options),
    ),
  };
}

for (const diff of ['diff --git a/example b/example\n', '']) {
  test('reviewer setup fetches a SHA-pinned ' + (diff ? 'diff' : 'empty diff'), async (t) => {
    const reviewer = mockReviewer(t);
    await reviewer.setup({ diff });
    assert.deepEqual(JSON.parse(reviewer.read('.review-pr.json')), pr);
    assert.equal(reviewer.read('repository/checked-out'), reviewedCommit);
    assert.equal(reviewer.read('plan.md'), 'Fixture plan\n');
    assert.deepEqual(JSON.parse(reviewer.read('issue.json')), {
      number: 7,
      body: 'Fixture body',
      title: 'Fixture issue',
      url: 'https://github.com/example/repo/issues/7',
      comments: [],
    });
    assert.equal(reviewer.read('pr.diff'), diff);
    assert.deepEqual(reviewer.calls.map((call) => call.endpoint), [
      '/repos/' + repository + '/pulls/42',
      '/graphql',
      '/repos/' + repository + '/compare/' + baseCommit + '...' + reviewedCommit,
    ]);
    assert.equal(reviewer.calls[0].method, 'GET');
    assert.equal(reviewer.calls[2].method, 'GET');
    assert.equal(reviewer.calls[2].accept, 'application/vnd.github.diff');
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
  assert.equal(reviewer.calls.length, 3);
});

for (const [
  status,
  code,
  message,
] of [
    [
      408,
      75,
      'GitHub temporarily unavailable',
    ],
    [
      422,
      1,
      'GitHub request returned HTTP 422',
    ],
    [
      429,
      1,
      'GitHub request returned HTTP 429',
    ],
    [
      503,
      75,
      'GitHub temporarily unavailable',
    ],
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

test('reviewer handoff retries after a connection failure before delivery with a 30-second delay', async (t) => {
  const reviewer = mockReviewer(t);
  const delays = [];
  reviewer.write('.review-pr.json', JSON.stringify(pr));
  reviewer.write('review.md', 'Verdict: approve\n');
  reviewer.write('.review-verdict', 'approve');

  await reviewer.handoff({
    connectionError: 'EAI_AGAIN',
    wait: async (delay) => {
      delays.push(delay);
    },
  });

  assert.deepEqual(delays, [30_000]);
  assert.equal(reviewer.calls.length, 2);
});

test('reviewer handoff stops after a connection reset with uncertain delivery', async (t) => {
  const reviewer = mockReviewer(t);
  reviewer.write('.review-pr.json', JSON.stringify(pr));
  reviewer.write('review.md', 'Verdict: approve\n');
  reviewer.write('.review-verdict', 'approve');

  await assert.rejects(reviewer.handoff({
    connectionError: 'ECONNRESET',
    wait: async () => assert.fail('Unexpected retry'),
  }), { exitCode: 75 });

  assert.equal(reviewer.calls.length, 1);
});

test('reviewer handoff rejects an unknown verdict without posting', async (t) => {
  const reviewer = mockReviewer(t);
  reviewer.write('.review-pr.json', JSON.stringify(pr));
  reviewer.write('review.md', 'Verdict: unknown\n');
  reviewer.write('.review-verdict', 'unknown');
  await assert.rejects(reviewer.handoff(), /Invalid review verdict/);
  assert.deepEqual(reviewer.calls, []);
});
