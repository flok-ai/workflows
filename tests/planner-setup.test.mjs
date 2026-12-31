import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setup } from '../steps/planner/scripts/setup.ts';
import { createGitHub } from '../steps/shared/github.ts';
import { runPhase } from '../steps/shared/phase.ts';
import { api, issueReply, repository } from './github-fixtures.mjs';
import { gitFixture } from './git-fixtures.mjs';
import { captureLog, mockFetch, mockSleep } from './support.mjs';

const refsUrl = api + '/git/matching-refs/heads%2Fagent%2F7-';

function setUp(t, refsReply, otherReply = issueReply) {
  const fixture = gitFixture(t);
  const log = captureLog(t);
  mockSleep(t);
  const requests = mockFetch(t, (request) => {
    return request.url === refsUrl ? refsReply() : otherReply(request);
  });
  const run = () => runPhase(() => setup({
    workspace: fixture.workspace,
    repository,
    issue: 7,
    github: createGitHub({ auth: 'step-token' }),
  }));
  return {
    fixture,
    log,
    requests,
    run,
  };
}

test('planner setup checks for a task branch, clones main and writes the issue', async (t) => {
  const planner = setUp(t, () => Response.json([]));

  assert.equal(await planner.run(), 0, planner.log.join('\n'));
  assert.equal(planner.requests[0].url, refsUrl);
  assert.equal(planner.fixture.git(planner.fixture.checkout, 'branch', '--show-current'), 'main');
  assert.equal(JSON.parse(planner.fixture.read('issue.json')).number, 7);
  assert.equal(existsSync(join(planner.fixture.workspace, '.setup-reason')), false);
});

for (const [name, refsReply, exitCode, reason] of [
  [
    'a task branch already exists',
    () => Response.json([{ ref: 'refs/heads/agent/7-one' }, { ref: 'refs/heads/agent/7-two' }]),
    78,
    'Precondition failed: task branch already exists: agent/7-one, agent/7-two',
  ],
  ['the response is not a list', () => Response.json({}), 1, 'Task branch check failed: invalid GitHub response'],
  ['GitHub rejects the check', () => new Response(null, { status: 403 }), 1, 'task branch check failed'],
  ['GitHub stays unavailable', () => new Response(null, { status: 503 }), 75, 'GitHub unavailable: task branch check failed'],
]) {
  test('planner setup records why it stopped when ' + name, async (t) => {
    const planner = setUp(t, refsReply);

    assert.equal(await planner.run(), exitCode);
    assert.equal(planner.fixture.read('.setup-reason'), reason + '\n');
    assert.equal(planner.log.at(-1), reason);
    assert.deepEqual(planner.fixture.calls('gh'), []);
  });
}

test('planner setup names a failed clone', async (t) => {
  const planner = setUp(t, () => Response.json([]));
  planner.fixture.script('gh', 'exit 1');

  assert.equal(await planner.run(), 1);
  assert.equal(planner.fixture.read('.setup-reason'), 'planner checkout clone failed\n');
});

test('planner setup names a failed issue lookup', async (t) => {
  const planner = setUp(t, () => Response.json([]), () => new Response(null, { status: 404 }));

  assert.equal(await planner.run(), 1);
  assert.equal(planner.fixture.read('.setup-reason'), 'planner issue lookup failed\n');
  assert.ok(planner.log.includes('GitHub request returned HTTP 404'));
});
