import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { handoff } from '../steps/coder-fix/scripts/handoff.ts';
import { setup } from '../steps/coder-fix/scripts/setup.ts';
import { createGitHub } from '../steps/shared/github.ts';
import { runPhase } from '../steps/shared/phase.ts';
import { api, issueReply, planReply, repository } from './github-fixtures.mjs';
import { gitFixture } from './git-fixtures.mjs';
import { captureLog, mockFetch, mockPlatformToken, mockSleep, sent } from './support.mjs';

const github = () => createGitHub({ auth: 'step-token' });
const review = (overrides) => ({
  user: { login: 'flok-ai[bot]' },
  state: 'COMMENTED',
  body: '## Verdict\n\nFix it.\n\nVerdict: changes_requested\n\n',
  ...overrides,
});

function setUpSetup(t, reviews) {
  const fixture = gitFixture(t);
  fixture.git(fixture.seed, 'push', '--quiet', 'origin', 'HEAD:pr-branch');
  mockPlatformToken(t);
  const log = captureLog(t);
  mockSleep(t);
  mockFetch(t, (request) => {
    if (request.url === api + '/pulls/42/reviews?per_page=100') {
      return Response.json(reviews);
    }
    return planReply(request) ?? issueReply(request);
  });
  const run = () => runPhase(() => setup({
    workspace: fixture.workspace,
    repository,
    issue: 7,
    pullRequest: 42,
    github: github(),
  }));
  return {
    fixture,
    log,
    run,
  };
}

test('coder-fix setup checks out the PR branch and takes the latest review that asked for changes', async (t) => {
  const wanted = review({ body: 'Latest\n\nVerdict: changes_requested' });
  const coderFix = setUpSetup(t, [
    review(),
    wanted,
    review({ user: { login: 'someone' } }),
    review({ state: 'APPROVED' }),
    review({ body: 'Verdict: changes_requested\n\nVerdict: approve' }),
  ]);

  assert.equal(await coderFix.run(), 0, coderFix.log.join('\n'));
  assert.equal(coderFix.fixture.read('review.md'), wanted.body + '\n');
  assert.equal(coderFix.fixture.git(coderFix.fixture.checkout, 'branch', '--show-current'), 'pr-branch');
  assert.equal(coderFix.fixture.calls('gh')[1], 'pr checkout https://github.com/example/repo/pull/42');
});

test('coder-fix setup accepts the login without the bot suffix', async (t) => {
  const coderFix = setUpSetup(t, [review({ user: { login: 'flok-ai' } })]);

  assert.equal(await coderFix.run(), 0, coderFix.log.join('\n'));
});

test('coder-fix setup fails without a review that asked for changes', async (t) => {
  const coderFix = setUpSetup(t, [review({ body: 'Verdict: approve' })]);

  assert.equal(await coderFix.run(), 1);
  assert.equal(coderFix.log.at(-1), 'Reviewer comment not found');
  assert.equal(existsSync(join(coderFix.fixture.workspace, 'review.md')), false);
});

// The PR branch is one commit ahead of main, and the checkout adds a fix commit.
function setUpHandoff(t, { fix = true, pr = {}, commentStatus = 201 } = {}) {
  const fixture = gitFixture(t);
  const prHead = fixture.commit(fixture.seed, 'feature');
  fixture.git(fixture.seed, 'push', '--quiet', 'origin', 'HEAD:pr-branch');
  fixture.git(fixture.directory, 'clone', '--quiet', '--branch', 'pr-branch', fixture.origin, fixture.checkout);
  const fixHead = fix ? fixture.commit(fixture.checkout, 'fix') : prHead;
  fixture.write('reply.md', 'Fixed.\n');

  const log = captureLog(t);
  const pauses = mockSleep(t);
  const repo = { full_name: 'example/repo' };
  const requests = mockFetch(t, ({ method }) => {
    if (method === 'POST') {
      return Response.json({}, { status: commentStatus });
    }
    return Response.json({
      state: 'open',
      base: { repo },
      head: {
        repo,
        ref: 'pr-branch',
        sha: prHead,
      },
      ...pr,
    });
  });
  const run = () => runPhase(() => handoff({
    workspace: fixture.workspace,
    repository,
    pullRequest: 42,
    github: github(),
  }));
  return {
    fixture,
    log,
    pauses,
    requests,
    run,
    prHead,
    fixHead,
  };
}

test('coder-fix handoff pushes the fix and posts the reply', async (t) => {
  const coderFix = setUpHandoff(t);

  assert.equal(await coderFix.run(), 0, coderFix.log.join('\n'));
  assert.equal(coderFix.fixture.remoteHead('pr-branch'), coderFix.fixHead);
  assert.deepEqual(sent(coderFix.requests), [
    {
      method: 'GET',
      url: api + '/pulls/42',
    },
    {
      method: 'POST',
      url: api + '/issues/42/comments',
      body: { body: 'Fixed.\n' },
    },
  ]);
  assert.equal(coderFix.fixture.read('.fix-pushed'), coderFix.fixHead + '\n');
});

for (const [name, options, message] of [
  ['there is no fix commit', { fix: false }, 'Expected fix commits on top of the current PR head'],
  ['the PR is closed', { pr: { state: 'closed' } }, 'Expected an open PR on a non-main branch of the task repository'],
  ['the PR comes from a fork', {
    pr: {
      head: {
        repo: { full_name: 'fork/repo' },
        ref: 'pr-branch',
      },
    },
  }, 'Expected an open PR on a non-main branch of the task repository'],
]) {
  test('coder-fix handoff pushes nothing when ' + name, async (t) => {
    const coderFix = setUpHandoff(t, options);

    assert.equal(await coderFix.run(), 1);
    assert.equal(coderFix.log.at(-1), message);
    assert.equal(coderFix.fixture.remoteHead('pr-branch'), coderFix.prHead);
    assert.equal(coderFix.requests.length, 1);
  });
}

test('coder-fix handoff refuses commits that do not build on the PR head', async (t) => {
  const coderFix = setUpHandoff(t);
  coderFix.fixture.git(coderFix.fixture.checkout, 'reset', '--quiet', '--hard', 'origin/main');
  coderFix.fixture.commit(coderFix.fixture.checkout, 'unrelated');

  assert.equal(await coderFix.run(), 1);
  assert.equal(coderFix.fixture.remoteHead('pr-branch'), coderFix.prHead);
});

test('coder-fix handoff posts the reply once and records no success when that fails', async (t) => {
  const coderFix = setUpHandoff(t, { commentStatus: 502 });

  assert.equal(await coderFix.run(), 75);
  assert.equal(coderFix.requests.filter(({ method }) => method === 'POST').length, 1);
  assert.deepEqual(coderFix.pauses, []);
  assert.equal(existsSync(join(coderFix.fixture.workspace, '.fix-pushed')), false);
});
