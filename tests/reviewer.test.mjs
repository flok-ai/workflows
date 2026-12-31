import assert from 'node:assert/strict';
import { test } from 'node:test';
import { handoff } from '../steps/reviewer/scripts/handoff.ts';
import { setup } from '../steps/reviewer/scripts/setup.ts';
import { createGitHub } from '../steps/shared/github.ts';
import { runPhase } from '../steps/shared/phase.ts';
import { api, issueReply, planReply, planText, repository } from './github-fixtures.mjs';
import { captureLog, mockFetch, mockPlatformToken, mockSleep, sent, workspace } from './support.mjs';

const baseCommit = 'a'.repeat(40);
const reviewedCommit = 'b'.repeat(40);
const captured = {
  number: 42,
  baseRefOid: baseCommit,
  headRefOid: reviewedCommit,
};
const compareUrl = `${api}/compare/${baseCommit}...${reviewedCommit}`;
const github = () => createGitHub({ auth: 'step-token' });

function setUpSetup(t, diffReply) {
  mockPlatformToken(t);
  const log = captureLog(t);
  mockSleep(t);
  const requests = mockFetch(t, (request) => {
    if (request.url === api + '/pulls/42') {
      return Response.json({
        number: 42,
        base: { sha: baseCommit },
        head: { sha: reviewedCommit },
      });
    }
    if (request.url === compareUrl) {
      return diffReply();
    }
    return planReply(request) ?? issueReply(request);
  });
  const work = workspace(t);
  const run = () => runPhase(() => setup({
    workspace: work.directory,
    repository,
    issue: 7,
    pullRequest: 42,
    github: github(),
  }));
  return {
    log,
    requests,
    run,
    work,
  };
}

const diffResponse = (diff) => new Response(diff, {
  headers: { 'content-type': 'application/vnd.github.diff; charset=utf-8' },
});

for (const diff of ['diff --git a/example b/example\n', '']) {
  test(`reviewer setup writes its inputs with a SHA-pinned ${diff ? 'diff' : 'empty diff'}`, async (t) => {
    const reviewer = setUpSetup(t, () => diffResponse(diff));

    assert.equal(await reviewer.run(), 0, reviewer.log.join('\n'));
    assert.equal(reviewer.work.read('plan.md'), planText);
    assert.equal(JSON.parse(reviewer.work.read('issue.json')).number, 7);
    assert.deepEqual(JSON.parse(reviewer.work.read('.review-pr.json')), captured);
    assert.equal(reviewer.work.read('pr.diff'), diff);
    const compare = reviewer.requests.at(-1);
    assert.equal(compare.url, compareUrl);
    assert.equal(compare.headers.accept, 'application/vnd.github.v3.diff');
  });
}

test('reviewer setup fails when the pinned diff request fails', async (t) => {
  const reviewer = setUpSetup(t, () => new Response('private', { status: 406 }));

  assert.equal(await reviewer.run(), 1);
  assert.equal(reviewer.log.at(-1), 'GitHub request returned HTTP 406');
});

function setUpHandoff(t, {
  verdict = 'approve',
  review = 'Verdict: approve\n',
  status = 200,
} = {}) {
  const log = captureLog(t);
  const pauses = mockSleep(t);
  const requests = mockFetch(t, () => Response.json({}, { status }));
  const work = workspace(t, {
    '.review-pr.json': JSON.stringify(captured),
    '.review-verdict': verdict,
    'review.md': review,
  });
  const run = () => runPhase(() => handoff({
    workspace: work.directory,
    repository,
    github: github(),
  }));
  return {
    log,
    pauses,
    requests,
    run,
  };
}

for (const [verdict, label] of [['approve', 'Approve'], ['changes_requested', 'Changes requested']]) {
  test(`reviewer posts ${verdict} against the captured head`, async (t) => {
    const review = `## Summary\n\nReviewed changes.\n\nVerdict: ${verdict}`;
    const reviewer = setUpHandoff(t, {
      verdict: verdict + '\n',
      review: review + '\n\n',
    });

    assert.equal(await reviewer.run(), 0, reviewer.log.join('\n'));
    assert.deepEqual(sent(reviewer.requests), [{
      method: 'POST',
      url: api + '/pulls/42/reviews',
      body: {
        commit_id: reviewedCommit,
        event: 'COMMENT',
        body: `## Verdict\n\n${label}, reviewed at ${reviewedCommit}\n\n${review}`,
      },
    }]);
  });
}

for (const [status, exitCode] of [[422, 1], [502, 75]]) {
  test(`reviewer posts once when GitHub answers ${status}`, async (t) => {
    const reviewer = setUpHandoff(t, { status });

    assert.equal(await reviewer.run(), exitCode);
    assert.equal(reviewer.requests.length, 1);
    assert.deepEqual(reviewer.pauses, []);
  });
}

test('reviewer handoff rejects an unknown verdict without posting', async (t) => {
  const reviewer = setUpHandoff(t, { verdict: 'unknown' });

  assert.equal(await reviewer.run(), 1);
  assert.deepEqual(reviewer.log, ['Invalid review verdict']);
  assert.deepEqual(reviewer.requests, []);
});
