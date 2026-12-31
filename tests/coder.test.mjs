import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { handoff } from '../steps/coder/scripts/handoff.ts';
import { setup } from '../steps/coder/scripts/setup.ts';
import { createGitHub } from '../steps/shared/github.ts';
import { runPhase } from '../steps/shared/phase.ts';
import { api, issueReply, planReply, planText, repository } from './github-fixtures.mjs';
import { gitFixture } from './git-fixtures.mjs';
import { captureLog, mockFetch, mockPlatformToken, mockSleep, sent } from './support.mjs';

const github = () => createGitHub({ auth: 'step-token' });
const branch = 'agent/7-test-retry';
const prUrl = 'https://github.com/example/repo/pull/42';
const repo = { full_name: 'example/repo' };
const ownPr = {
  html_url: prUrl,
  head: { repo },
  base: { repo },
};
const create = {
  method: 'POST',
  url: api + '/pulls',
  body: {
    base: 'main',
    head: branch,
    title: 'Test PR',
    body: 'Closes #7\n',
  },
};
const lookup = {
  method: 'GET',
  url: api + '/pulls?state=open&base=main&head=example%3Aagent%2F7-test-retry',
};
const unavailable = () => new Response(null, { status: 503 });

test('coder setup writes the plan and the issue and clones main', async (t) => {
  const fixture = gitFixture(t);
  mockPlatformToken(t);
  const log = captureLog(t);
  mockFetch(t, (request) => planReply(request) ?? issueReply(request));

  assert.equal(await runPhase(() => setup({
    workspace: fixture.workspace,
    repository,
    issue: 7,
    github: github(),
  })), 0, log.join('\n'));
  assert.equal(fixture.read('plan.md'), planText);
  assert.equal(JSON.parse(fixture.read('issue.json')).number, 7);
  assert.equal(fixture.git(fixture.checkout, 'branch', '--show-current'), 'main');
});

// replies answers the GitHub requests in order.
function setUp(t, replies = [], {
  name = branch,
  commit = true,
  title = 'Test PR\n',
} = {}) {
  const fixture = gitFixture(t);
  fixture.git(fixture.directory, 'clone', '--quiet', fixture.origin, fixture.checkout);
  fixture.git(fixture.checkout, 'checkout', '--quiet', '-b', name);
  const head = commit ? fixture.commit(fixture.checkout, 'work') : fixture.git(fixture.checkout, 'rev-parse', 'HEAD');
  fixture.write('pr-title.txt', title);
  fixture.write('pr-body.md', 'Closes #7\n');

  const log = captureLog(t);
  const pauses = mockSleep(t);
  const requests = mockFetch(t, () => replies.shift()());
  const run = () => runPhase(() => handoff({
    workspace: fixture.workspace,
    repository,
    issue: 7,
    github: github(),
  }));
  return {
    fixture,
    head,
    log,
    pauses,
    requests,
    run,
  };
}

// Puts a git on PATH that fails pushes. lands says whether the push still reaches origin.
function failPushes(fixture, { lands }) {
  fixture.script('git', `if [ "$1" = push ]; then
  ${lands ? `'${fixture.realGit}' "$@" >/dev/null 2>&1` : ':'}
  echo 'HTTP 503: private' >&2
  exit 1
fi
exec '${fixture.realGit}' "$@"`);
}

const gitCalls = (fixture, command) => fixture.calls('git').filter((call) => call.startsWith(command + ' '));

test('coder handoff pushes the branch, opens the PR and records its URL', async (t) => {
  const coder = setUp(t, [() => Response.json(ownPr, { status: 201 })]);

  assert.equal(await coder.run(), 0, coder.log.join('\n'));
  assert.equal(coder.fixture.remoteHead(branch), coder.head);
  assert.deepEqual(sent(coder.requests), [create]);
  assert.equal(coder.fixture.read('.pr-url'), prUrl + '\n');
});

for (const [name, options, message] of [
  ['a branch of another issue', { name: 'agent/8-test-retry' }, 'Invalid task branch name'],
  ['a one-word branch name', { name: 'agent/7-test' }, 'Invalid task branch name'],
  ['no commits', { commit: false }, 'No task commits to push'],
  ['an empty title', { title: '\n' }, 'PR title must be one non-empty line'],
  ['a two-line title', { title: 'One\nTwo\n' }, 'PR title must be one non-empty line'],
]) {
  test('coder handoff stops before pushing on ' + name, async (t) => {
    const coder = setUp(t, [], options);

    assert.equal(await coder.run(), 1);
    assert.equal(coder.log.at(-1), message);
    assert.equal(coder.fixture.git(coder.fixture.origin, 'branch', '--list'), '* main');
    assert.deepEqual(coder.requests, []);
  });
}

test('coder handoff never overwrites a branch that is already on origin', async (t) => {
  const coder = setUp(t);
  coder.fixture.git(coder.fixture.seed, 'push', '--quiet', 'origin', 'HEAD:' + branch);
  const before = coder.fixture.remoteHead(branch);

  assert.equal(await coder.run(), 1);
  assert.equal(coder.log.at(-1), 'Task branch already exists on origin');
  assert.equal(coder.fixture.remoteHead(branch), before);
});

test('coder handoff never overwrites a branch created after its check', async (t) => {
  const coder = setUp(t);
  const { fixture } = coder;
  // Someone else creates the branch between the check and the push.
  fixture.script('git', `if [ "$1" = push ]; then
  '${fixture.realGit}' -C '${fixture.seed}' push --quiet origin 'HEAD:${branch}'
fi
exec '${fixture.realGit}' "$@"`);

  assert.equal(await coder.run(), 1);
  assert.equal(coder.fixture.remoteHead(branch), fixture.git(fixture.seed, 'rev-parse', 'HEAD'));
  assert.deepEqual(coder.requests, []);
});

test('coder handoff accepts a push that landed although its response was lost', async (t) => {
  const coder = setUp(t, [() => Response.json(ownPr)]);
  failPushes(coder.fixture, { lands: true });

  assert.equal(await coder.run(), 0, coder.log.join('\n'));
  assert.equal(gitCalls(coder.fixture, 'push').length, 2);
  assert.deepEqual(coder.pauses, [2]);
});

test('coder handoff gives up after three pushes that do not land', async (t) => {
  const coder = setUp(t);
  failPushes(coder.fixture, { lands: false });

  assert.equal(await coder.run(), 75);
  assert.equal(gitCalls(coder.fixture, 'push').length, 3);
  assert.deepEqual(coder.requests, []);
});

test('coder handoff stops if the branch holds another commit after a lost push', async (t) => {
  const coder = setUp(t);
  const { fixture } = coder;
  // The first push fails, then someone else creates the branch before the retry.
  fixture.script('git', `if [ "$1" = push ]; then
  if [ "$(grep -c '^push ' '${join(fixture.directory, 'git.calls')}')" -eq 1 ]; then
    '${fixture.realGit}' -C '${fixture.seed}' push --quiet origin 'HEAD:${branch}'
    echo 'HTTP 503' >&2
  else
    echo 'stale info' >&2
  fi
  exit 1
fi
exec '${fixture.realGit}' "$@"`);

  assert.equal(await coder.run(), 1);
  assert.equal(gitCalls(fixture, 'push').length, 2);
  assert.deepEqual(coder.requests, []);
});

test('coder handoff reuses the PR after the create response was lost', async (t) => {
  const coder = setUp(t, [unavailable, () => Response.json([ownPr])]);

  assert.equal(await coder.run(), 0, coder.log.join('\n'));
  assert.deepEqual(sent(coder.requests), [create, lookup]);
  assert.equal(coder.fixture.read('.pr-url'), prUrl + '\n');
});

test('coder handoff creates again only when the lookup finds no PR of its own', async (t) => {
  const forkPr = {
    ...ownPr,
    html_url: 'https://github.com/example/repo/pull/1',
    head: { repo: { full_name: 'fork/repo' } },
  };
  const coder = setUp(t, [unavailable, () => Response.json([forkPr]), () => Response.json(ownPr)]);

  assert.equal(await coder.run(), 0, coder.log.join('\n'));
  assert.deepEqual(sent(coder.requests), [create, lookup, create]);
  assert.equal(coder.fixture.read('.pr-url'), prUrl + '\n');
});

test('coder handoff does not create another PR when its lookup fails', async (t) => {
  const coder = setUp(t, [unavailable, unavailable, unavailable]);

  assert.equal(await coder.run(), 75);
  assert.deepEqual(sent(coder.requests), [create, lookup, lookup]);
  assert.equal(existsSync(join(coder.fixture.workspace, '.pr-url')), false);
});

test('coder handoff does not retry a rejected PR', async (t) => {
  const coder = setUp(t, [() => new Response(null, { status: 422 })]);

  assert.equal(await coder.run(), 1);
  assert.equal(coder.requests.length, 1);
  assert.equal(coder.log.at(-1), 'GitHub request returned HTTP 422');
});
