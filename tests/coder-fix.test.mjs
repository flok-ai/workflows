import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { coderFixHandoff } from '../steps/coder-fix/scripts/handoff.ts';
import { coderFixSetup } from '../steps/coder-fix/scripts/setup.ts';
import { githubClient } from '../steps/shared/github.ts';
import { fixturePlanService } from './fixtures/plan-service.mjs';

const repository = 'example/repo';
const prUrl = 'https://github.com/example/repo/pull/42';
const head = 'a'.repeat(40);
const fix = 'b'.repeat(40);

// Errors that show GitHub never received the request.
const CONNECTION_ERROR_CODES = [
  'EAI_AGAIN',
  'ENOTFOUND',
  'ECONNREFUSED',
  'UND_ERR_CONNECT_TIMEOUT',
];

function fixture(t) {
  const workspace = mkdtempSync(join(tmpdir(), 'coder-fix-test-'));
  const originalPath = process.env.PATH;
  process.env.PATH = workspace + delimiter + originalPath;
  t.after(() => {
    process.env.PATH = originalPath;
    rmSync(workspace, {
      recursive: true,
      force: true,
    });
  });
  const commands = [];
  const trace = join(workspace, 'commands');
  const write = (name, body) => writeFileSync(join(workspace, name), body);
  const read = (name) => readFileSync(join(workspace, name), 'utf8');
  write('commands', '');

  function mock(name, script) {
    const capture = 'printf "%s %s\\n" ' + name + ' "$*" >> "' + trace + '"\n';
    writeFileSync(
      join(workspace, name), '#!/bin/sh\n' + capture + script, { mode: 0o700 },
    );
  }
  function client(handle, wait) {
    return githubClient(
      'ghs_fixture', async (url, options) => {
        const request = {
          url: new URL(url),
          method: options.method,
          body: options.body ? JSON.parse(options.body) : undefined,
        };
        commands.push(request);
        return handle(request);
      }, wait,
    );
  }
  return {
    workspace,
    commands,
    client,
    read,
    write,
    mock,
  };
}

function comment(
  login,
  state,
  body,
) {
  return {
    user: { login },
    state,
    body,
  };
}

test('coder-fix setup picks the last matching bot review across pages', async (t) => {
  const env = fixture(t);
  env.mock('gh', 'exit 0\n');
  const verdict = 'Verdict: changes_requested';
  const review = 'Review to use\n' + verdict + '\n\n';
  const client = env.client(({ url }) => {
    if (url.pathname === '/graphql') {
      return Response.json({
        data: {
          repository: {
            issue: {
              number: 7,
              title: 'Fixture',
              body: 'Fixture body',
              url: 'https://github.com/example/repo/issues/7',
              comments: { nodes: [] },
            },
          },
        },
      });
    }
    assert.equal(url.pathname, '/repos/example/repo/pulls/42/reviews');
    if (!url.searchParams.has('page')) {
      const next = new URL(url);
      next.searchParams.set('page', '2');
      return Response.json([
        comment(
          'flok-ai', 'COMMENTED', 'Older review\n' + verdict,
        ),
      ], {
        headers: { link: '<' + next.href + '>; rel="next"' },
      });
    }
    return Response.json([
      comment(
        'flok-ai[bot]', 'COMMENTED', review,
      ),
      comment(
        'someone-else', 'COMMENTED', verdict,
      ),
      comment(
        'flok-ai[bot]', 'CHANGES_REQUESTED', verdict,
      ),
      comment(
        'flok-ai[bot]', 'COMMENTED', verdict + '\n ',
      ),
    ]);
  });
  await coderFixSetup(
    {
      workspace: env.workspace,
      repository,
      issue: '7',
      prUrl,
    }, client, fixturePlanService(),
  );
  assert.equal(env.read('review.md'), review);
  assert.match(env.read('commands'), /^gh repo clone example\/repo /);
  assert.match(env.read('commands'), /gh pr checkout https:\/\/github\.com\/example\/repo\/pull\/42\n$/);
  assert.equal(env.commands.length, 3);
});

function pullRequest({
  branch = 'agent/7-test-fix', state = 'open', crossRepo = false,
} = {}) {
  const baseRepo = {
    id: 8,
    full_name: repository,
  };
  return Response.json({
    state,
    base: { repo: baseRepo },
    head: {
      ref: branch,
      sha: head,
      repo: crossRepo ? { id: 9 } : baseRepo,
    },
  });
}

function handoffFixture(t, {
  branch = 'agent/7-test-fix', commit = fix, ancestor = true,
} = {}) {
  const env = fixture(t);
  env.write('reply.md', 'Fixed the findings\n');
  return {
    ...env,
    async run(handle, wait) {
      // The checkout directory is normally populated by setup.
      mkdirSync(join(env.workspace, 'repository'));
      env.mock('git', [
        'case "$1 $2" in',
        '  "branch --show-current") printf "%s\\n" "' + branch + '" ;;',
        '  "rev-parse HEAD") printf "%s\\n" "' + commit + '" ;;',
        '  "merge-base --is-ancestor") exit ' + Number(!ancestor) + ' ;;',
        '  "push origin") exit 0 ;;',
        '  *) exit 99 ;;',
        'esac',
      ].join('\n'));
      await coderFixHandoff(
        env.workspace, repository, prUrl, env.client(handle, wait),
      );
    },
  };
}

test('coder-fix pushes the fix before commenting and recording the commit', async (t) => {
  const env = handoffFixture(t);
  await env.run(({ url, body }) => {
    if (url.pathname === '/repos/example/repo/pulls/42') {
      return pullRequest();
    }
    assert.equal(url.pathname, '/repos/example/repo/issues/42/comments');
    assert.match(env.read('commands'), new RegExp('git push origin ' + fix + ':refs/heads/agent/7-test-fix'));
    assert.equal(body.body, 'Fixed the findings\n');
    return Response.json({ id: 1 }, { status: 201 });
  });
  assert.equal(env.read('.fix-pushed'), fix + '\n');
  assert.deepEqual(env.commands.map(({ method }) => method), ['GET', 'POST']);
});

for (const options of [
  { branch: 'main' },
  { state: 'closed' },
  { crossRepo: true },
]) {
  test('coder-fix rejects an unsafe PR target ' + JSON.stringify(options), async (t) => {
    const env = handoffFixture(t);
    await assert.rejects(env.run(() => pullRequest(options)), /Expected an open PR on a non-main branch/);
    assert.equal(env.read('commands'), '');
  });
}

for (const [options, message] of [
  [{ branch: 'wrong-branch' }, 'Checkout does not match the PR head branch'],
  [{ commit: head }, 'Expected fix commits on top of the current PR head'],
  [{ ancestor: false }, 'Expected fix commits on top of the current PR head'],
]) {
  test('coder-fix rejects an invalid checkout ' + JSON.stringify(options), async (t) => {
    const env = handoffFixture(t, options);
    await assert.rejects(env.run(() => pullRequest()), { message });
    assert.doesNotMatch(env.read('commands'), /git push/);
    assert.deepEqual(env.commands.map(({ method }) => method), ['GET']);
  });
}

test('coder-fix sends the reply once after a successful push and leaves no marker on a lost response', async (t) => {
  const env = handoffFixture(t);
  await assert.rejects(env.run(({ method }) => {
    if (method === 'GET') {
      return pullRequest();
    }
    throw new TypeError('fetch failed', { cause: Object.assign(new Error('socket reset'), { code: 'ECONNRESET' }) });
  }), { exitCode: 75 });
  assert.match(env.read('commands'), /git push origin/);
  assert.equal(existsSync(join(env.workspace, '.fix-pushed')), false);
  assert.deepEqual(env.commands.map(({ method }) => method), ['GET', 'POST']);
});

for (const code of CONNECTION_ERROR_CODES) {
  test('coder-fix retries the reply after ' + code + ' with a 30-second delay', async (t) => {
    const env = handoffFixture(t);
    const delays = [];
    let posts = 0;
    await env.run(({ method }) => {
      if (method === 'GET') {
        return pullRequest();
      }
      posts += 1;
      if (posts === 1) {
        throw new TypeError('fetch failed', { cause: { code } });
      }
      return Response.json({ id: 1 }, { status: 201 });
    }, async (milliseconds) => {
      delays.push(milliseconds);
    });
    assert.deepEqual(env.commands.map(({ method }) => method), [
      'GET',
      'POST',
      'POST',
    ]);
    assert.deepEqual(delays, [30_000]);
    assert.equal(env.read('.fix-pushed'), fix + '\n');
  });
}
