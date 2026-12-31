import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { coderHandoff } from '../steps/coder/scripts/handoff.ts';
import { githubClient } from '../steps/shared/github.ts';

const prUrl = 'https://github.com/example/repo/pull/42';
const taskBranch = 'agent/7-test-retry';
const taskHead = 'b'.repeat(40);
const privateOutput = 'private-test-response';
const retryMessages = [
  'GitHub request failed, retrying in 2 s',
  'GitHub request failed, retrying in 5 s',
];

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'github-retry-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));

  const write = (name, contents, options) => writeFileSync(join(directory, name), contents, options);
  const read = (name) => readFileSync(join(directory, name), 'utf8');
  const executable = (name, script) => write(name, '#!/bin/sh\n' + script, { mode: 0o700 });
  const calls = (name) => read(name + '.calls').trim().split('\n').filter(Boolean);

  mkdirSync(join(directory, 'scripts'));
  mkdirSync(join(directory, 'repository'));
  write('github-retry.sh', readFileSync(new URL('../steps/shared/github-retry.sh', import.meta.url)));
  write('download-plan.ts', '');
  executable('sleep', 'printf "%s\\n" "$1" >> "$TEST_DIR/sleep.calls"\n');
  for (const name of ['git', 'gh', 'sleep']) {
    write(name + '.calls', '');
  }

  function mock(name, script) {
    executable(name, `printf '%s' "$*" | tr '\\n' ' ' >> "$TEST_DIR/${name}.calls"
printf '\\n' >> "$TEST_DIR/${name}.calls"
` + script);
  }

  function script(path) {
    return readFileSync(new URL('../steps/' + path, import.meta.url), 'utf8')
      .replace(/^phases=.*$/m, 'phases="$TEST_DIR/scripts"')
      .replaceAll('/workspace/', '"$TEST_DIR"/')
      .replaceAll('/opt/flok/steps/shared/', '"$TEST_DIR"/');
  }

  function run(input, ...args) {
    const result = spawnSync('sh', ['-s', '--', ...args], {
      input,
      encoding: 'utf8',
      timeout: 5000,
      env: {
        PATH: directory + delimiter + process.env.PATH,
        TEST_DIR: directory,
        TASK_REPOSITORY: 'example/repo',
        TASK_ISSUE: '7',
        TASK_PR_URL: prUrl,
      },
    });
    assert.ifError(result.error);
    assert.doesNotMatch(result.stdout + result.stderr, new RegExp(privateOutput));
    return result;
  }

  return {
    calls,
    directory,
    mock,
    read,
    run,
    script,
    write,
  };
}

test('coder setup retries transient lookups and clears a partial clone before retrying', (t) => {
  const env = fixture(t);
  env.mock('gh', `case "$1 $2" in
    'issue view')
      attempt=$(wc -l < "$TEST_DIR/gh.calls")
      case "$attempt" in
        1) printf '%s\\n' 'HTTP 504: ${privateOutput}' >&2 ;;
        2) printf '%s\\n' 'HTTP 408: Request Timeout' >&2 ;;
        3) printf '%s\\n' '{"number":7}'; exit 0 ;;
      esac
      printf '%s\\n' '${privateOutput}'
      exit 1 ;;
    'repo clone')
      test -d "$4" || exit 99
      test ! -e "$4/.git" || exit 98
      mkdir "$4/.git"
      if [ "$(wc -l < "$TEST_DIR/gh.calls")" -eq 4 ]; then
        printf '%s\\n' 'connection reset by peer' >&2
        exit 1
      fi ;;
    *) exit 99 ;;
  esac`);

  const result = env.run(env.script('coder/scripts/setup.sh'));
  assert.equal(result.status, 0, result.stderr);
  assert.equal(env.read('issue.json'), '{"number":7}\n');
  assert.deepEqual(env.calls('sleep'), ['2', '5', '2']);
  assert.deepEqual(result.stderr.trim().split('\n'), [...retryMessages, retryMessages[0]]);
  assert.equal(env.calls('gh').filter((call) => call.startsWith('repo clone ')).length, 2);
});

for (const status of [404, 422, 429]) {
  test(`coder setup logs only the HTTP status for a permanent HTTP ${status} error`, (t) => {
    const env = fixture(t);
    env.mock('gh', `printf '%s\\n' 'HTTP ${status}: timeout ${privateOutput}' >&2
      printf '%s\\n' '${privateOutput}'
      exit 42`);

    const result = env.run(env.script('coder/scripts/setup.sh'));
    assert.equal(result.status, 42, result.stderr);
    assert.equal(result.stderr, `GitHub request returned HTTP ${status}\n`);
    assert.equal(env.calls('gh').length, 1);
    assert.deepEqual(env.calls('sleep'), []);
    assert.equal(env.read('issue.json'), '');
  });
}

test('planner init records an exhausted GitHub failure and run reports 75 without work', (t) => {
  const env = fixture(t);
  env.mock('gh', `printf '%s\\n' 'could not resolve host: ${privateOutput}' >&2
    exit 1`);
  env.write('scripts/setup.sh', env.script('planner/scripts/setup.sh'));
  env.write('scripts/work.sh', 'printf "Work ran\\n"\n');
  env.write('scripts/post.sh', 'printf "Post received %s\\n" "$1"\n');
  const entrypoint = env.script('shared/entrypoint.sh');

  const init = env.run(entrypoint, 'init');
  assert.equal(init.status, 0, init.stderr);
  assert.equal(env.read('.setup-result'), '75\n');
  assert.equal(env.calls('gh').length, 3);
  assert.deepEqual(env.calls('sleep'), ['2', '5']);
  assert.equal(env.read('.setup-reason'), 'GitHub unavailable: task branch check failed\n');

  const run = env.run(entrypoint, 'run');
  assert.equal(run.status, 75, run.stderr);
  assert.equal(run.stdout, 'Post received 75\n');
  assert.equal(run.stderr, env.read('.setup-reason'));
});

test('the entrypoint dispatches a TypeScript phase and passes its status to post', (t) => {
  const env = fixture(t);
  env.write('scripts/work.sh', 'exit 0\n');
  env.write('scripts/handoff.ts', 'const status: number = 75;\nprocess.exitCode = status;\n');
  env.write('scripts/post.sh', 'printf "Post received %s\\n" "$1"\n');

  const result = env.run(env.script('shared/entrypoint.sh'), 'run');
  assert.equal(result.status, 75, result.stderr);
  assert.equal(result.stdout, 'Post received 75\n');
  assert.equal(result.stderr, '');
});

test('a command that exceeds its allotted time is treated as transient', (t) => {
  const env = fixture(t);
  env.mock('gh', 'exec tail -f /dev/null\n');

  const result = env.run('. "$TEST_DIR"/github-retry.sh\nGITHUB_ATTEMPT_TIMEOUT=0.1s github_once gh api');
  assert.equal(result.status, 75, result.stderr);
  assert.equal(result.stderr, 'GitHub temporarily unavailable\n');
  assert.equal(env.calls('gh').length, 1);
});

for (const status of [124, 137]) {
  test(`a command that exits with ${status} retains its status`, (t) => {
    const env = fixture(t);
    env.mock('gh', `printf '%s\\n' "timeout: sending signal TERM to command 'gh'" >&2
      exit ${status}`);

    const result = env.run('. "$TEST_DIR"/github-retry.sh\ngithub_retry gh api');
    assert.equal(result.status, status, result.stderr);
    assert.equal(result.stderr, 'GitHub request failed\n');
    assert.equal(env.calls('gh').length, 1);
    assert.deepEqual(env.calls('sleep'), []);
  });
}

test('a command that ignores TERM is still classified as timed out', (t) => {
  const env = fixture(t);
  env.mock('gh', 'trap "" TERM\nexec tail -f /dev/null\n');

  const result = env.run('. "$TEST_DIR"/github-retry.sh\nGITHUB_ATTEMPT_TIMEOUT=0.1s github_once gh api');
  assert.equal(result.status, 75, result.stderr);
  assert.equal(result.stderr, 'GitHub temporarily unavailable\n');
  assert.equal(env.calls('gh').length, 1);
});

test('Git commands and clones get longer timeouts, including a separate clone override', (t) => {
  const env = fixture(t);
  env.mock('timeout', 'exit 1\n');

  env.run(`. "$TEST_DIR"/github-retry.sh
    github_once gh pr view
    github_once git ls-remote
    github_once git push
    github_once gh pr checkout
    github_clone example/repo "$TEST_DIR"/repository
    GITHUB_ATTEMPT_TIMEOUT=5s GITHUB_CLONE_TIMEOUT=45s github_clone example/repo "$TEST_DIR"/repository`);

  assert.deepEqual(env.calls('timeout').map((call) => call.split(' ')[2]), [
    '15s',
    '60s',
    '60s',
    '60s',
    '180s',
    '45s',
  ]);
});

test('clone stops after two transient failures', (t) => {
  const env = fixture(t);
  env.mock('gh', `printf '%s\\n' 'HTTP 503: ${privateOutput}' >&2
    exit 1`);

  const result = env.run('. "$TEST_DIR"/github-retry.sh\ngithub_clone example/repo "$TEST_DIR"/repository');
  assert.equal(result.status, 75, result.stderr);
  assert.equal(env.calls('gh').length, 2);
  assert.deepEqual(env.calls('sleep'), ['2']);
});

function mockCoder(t, remoteHead) {
  const env = fixture(t);
  env.write('pr-title.txt', 'Test PR\n');
  env.write('pr-body.md', 'Closes #7\n');
  env.mock('git', `case "$*" in
    'branch --show-current') printf '%s\\n' '${taskBranch}' ;;
    'rev-parse HEAD') printf '%s\\n' '${taskHead}' ;;
    'rev-parse refs/heads/main') printf '%s\\n' '${'a'.repeat(40)}' ;;
    'ls-remote --heads origin refs/heads/${taskBranch}')
      if grep -q '^push ' "$TEST_DIR/git.calls"; then
        printf '%s\\trefs/heads/%s\\n' '${remoteHead}' '${taskBranch}'
      fi ;;
    'push --force-with-lease=refs/heads/${taskBranch}: -u origin refs/heads/${taskBranch}')
      if [ "$(grep -c '^push ' "$TEST_DIR/git.calls")" -eq 1 ]; then
        printf '%s\\n' 'HTTP 503: ${privateOutput}' >&2
      else
        printf '%s\\n' 'stale info' >&2
      fi
      exit 1 ;;
    *) exit 99 ;;
  esac`);
  return env;
}

function coderTransport(t, env, respond) {
  const calls = [];
  const delays = [];
  const oldPath = process.env.PATH;
  const oldTestDir = process.env.TEST_DIR;
  process.env.PATH = env.directory + delimiter + oldPath;
  process.env.TEST_DIR = env.directory;
  t.after(() => {
    process.env.PATH = oldPath;
    if (oldTestDir === undefined) {
      delete process.env.TEST_DIR;
    } else {
      process.env.TEST_DIR = oldTestDir;
    }
  });
  const errors = t.mock.method(console, 'error', () => {});
  const client = githubClient('ghs_fixture', async (url, init) => {
    const call = {
      url: new URL(url),
      method: init.method,
      body: init.body ? JSON.parse(init.body) : undefined,
    };
    calls.push(call);
    return respond(call);
  });
  return {
    calls,
    delays,
    errors,
    run: () => coderHandoff(env.directory, 'example/repo', '7', client, async (milliseconds) => {
      delays.push(milliseconds);
    }),
  };
}

function existingPr(repoId = 51) {
  return {
    html_url: prUrl,
    head: {
      ref: taskBranch,
      repo: { id: repoId },
    },
    base: { repo: { id: 51 } },
  };
}

test('coder recovers a successful push and reuses a PR after their responses are lost', async (t) => {
  const env = mockCoder(t, taskHead);
  const github = coderTransport(t, env, ({ method }) => method === 'POST'
    ? Response.json({ message: privateOutput }, { status: 502 })
    : Response.json([existingPr(52), existingPr()]));

  await github.run();
  assert.equal(env.read('.pr-url'), prUrl + '\n');
  assert.deepEqual(env.calls('git').map((call) => call.split(' ')[0]), [
    'branch',
    'rev-parse',
    'rev-parse',
    'ls-remote',
    'push',
    'push',
    'ls-remote',
  ]);
  assert.deepEqual(github.calls.map((call) => call.method), ['POST', 'GET']);
  assert.deepEqual(github.calls[0].body, {
    base: 'main',
    head: taskBranch,
    title: 'Test PR',
    body: 'Closes #7\n',
  });
  assert.equal(github.calls[1].url.searchParams.get('head'), 'example:' + taskBranch);
  assert.equal(github.calls[1].url.searchParams.get('base'), 'main');
  assert.deepEqual(github.delays, [2000, 2000]);
  assert.doesNotMatch(JSON.stringify(github.errors.mock.calls.map((call) => call.arguments)), /private-test-response/);
});

test('coder stops if another branch already holds a different commit', async (t) => {
  const env = mockCoder(t, 'c'.repeat(40));
  const github = coderTransport(t, env, () => assert.fail('Unexpected GitHub request'));
  await assert.rejects(github.run(), { exitCode: 1 });
  assert.equal(env.calls('git').filter((call) => call.startsWith('push ')).length, 2);
  assert.deepEqual(github.calls, []);
});

test('coder does not create another PR when its recovery lookup fails', async (t) => {
  const env = mockCoder(t, taskHead);
  const github = coderTransport(t, env, () => {
    throw new Error('connection refused: ' + privateOutput);
  });
  await assert.rejects(github.run(), {
    message: 'GitHub temporarily unavailable',
    exitCode: 75,
  });
  assert.deepEqual(github.calls.map((call) => call.method), [
    'POST',
    'GET',
    'GET',
  ]);
});

test('coder retries PR creation when the lookup confirms there is no PR', async (t) => {
  const env = mockCoder(t, taskHead);
  let creates = 0;
  const github = coderTransport(t, env, ({ method }) => {
    if (method === 'GET') {
      return Response.json([]);
    }
    creates += 1;
    return creates === 1
      ? Response.json({ message: privateOutput }, { status: 503 })
      : Response.json({ html_url: prUrl }, { status: 201 });
  });
  await github.run();
  assert.equal(env.read('.pr-url'), prUrl + '\n');
  assert.deepEqual(github.calls.map((call) => call.method), [
    'POST',
    'GET',
    'POST',
  ]);
});
