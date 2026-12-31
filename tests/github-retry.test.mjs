import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';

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

  mkdirSync(join(directory, 'step', 'scripts'), { recursive: true });
  mkdirSync(join(directory, 'repository'));
  write('github-retry.sh', readFileSync(new URL('../steps/shared/github-retry.sh', import.meta.url)));
  mkdirSync(join(directory, 'shared'));
  write('shared/plan.ts', '');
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
      .replaceAll('/workspace/', '"$TEST_DIR"/')
      .replaceAll('/opt/flok/', '"$TEST_DIR"/');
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
  env.mock('gh', `printf '%s\\n' 'error connecting to api.github.com ${privateOutput}' >&2
    exit 1`);
  env.write('step/scripts/setup.sh', env.script('planner/scripts/setup.sh'));
  env.write('step/scripts/work.sh', 'printf "Work ran\\n"\n');
  env.write('step/scripts/post.sh', 'printf "Post received %s\\n" "$1"\n');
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

test('review handoff posts once and the entrypoint reports an ambiguous timeout as 75', (t) => {
  const env = fixture(t);
  env.mock('gh', `printf '%s\\n' 'i/o timeout: ${privateOutput}' >&2
    exit 1`);
  env.write('.review-pr.json', JSON.stringify({
    number: 42,
    headRefOid: taskHead,
  }));
  env.write('.review-verdict', 'approve\n');
  env.write('review.md', 'Verdict: approve\n');
  env.write('step/scripts/work.sh', 'exit 0\n');
  env.write('step/scripts/handoff.sh', env.script('reviewer/scripts/handoff.sh'));
  env.write('step/scripts/post.sh', 'printf "Post received %s\\n" "$1"\n');

  const result = env.run(env.script('shared/entrypoint.sh'), 'run');
  assert.equal(result.status, 75, result.stderr);
  assert.equal(result.stdout, 'Post received 75\n');
  assert.equal(result.stderr, 'GitHub temporarily unavailable\n');
  assert.equal(env.calls('gh').length, 1);
  assert.match(env.calls('gh')[0], /^api --silent --method POST /);
  assert.deepEqual(env.calls('sleep'), []);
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

test('coder recovers a successful push and reuses a PR after their responses are lost', (t) => {
  const env = mockCoder(t, taskHead);
  env.mock('gh', `case "$1 $2" in
    'pr create') printf '%s\\n' 'HTTP 502: ${privateOutput}' >&2; exit 1 ;;
    'pr list') printf '%s\\n' '${prUrl}' ;;
    *) exit 99 ;;
  esac`);

  const result = env.run(env.script('coder/scripts/handoff.sh'));
  assert.equal(result.status, 0, result.stderr);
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
  assert.deepEqual(env.calls('gh').map((call) => call.split(' ').slice(0, 2).join(' ')), [
    'pr create',
    'pr list',
  ]);
  assert.deepEqual(env.calls('sleep'), ['2', '2']);
});

test('coder stops if another branch already holds a different commit', (t) => {
  const env = mockCoder(t, 'c'.repeat(40));
  env.mock('gh', 'exit 99\n');

  const result = env.run(env.script('coder/scripts/handoff.sh'));
  assert.equal(result.status, 1, result.stderr);
  assert.equal(env.calls('git').filter((call) => call.startsWith('push ')).length, 2);
  assert.deepEqual(env.calls('gh'), []);
});

test('coder does not create another PR when its recovery lookup fails', (t) => {
  const env = mockCoder(t, taskHead);
  env.mock('gh', `case "$1 $2" in
    'pr create'|'pr list') printf '%s\\n' 'connection refused' >&2; exit 1 ;;
    *) exit 99 ;;
  esac`);

  const result = env.run(env.script('coder/scripts/handoff.sh'));
  assert.equal(result.status, 75, result.stderr);
  assert.deepEqual(env.calls('gh').map((call) => call.split(' ').slice(0, 2).join(' ')), [
    'pr create',
    'pr list',
    'pr list',
  ]);
});

test('coder retries PR creation when the lookup confirms there is no PR', (t) => {
  const env = mockCoder(t, taskHead);
  env.mock('gh', `case "$1 $2" in
    'pr create')
      if [ "$(wc -l < "$TEST_DIR/gh.calls")" -eq 1 ]; then
        printf '%s\\n' 'connection refused' >&2
        exit 1
      fi
      printf '%s\\n' '${prUrl}' ;;
    'pr list') exit 0 ;;
    *) exit 99 ;;
  esac`);

  const result = env.run(env.script('coder/scripts/handoff.sh'));
  assert.equal(result.status, 0, result.stderr);
  assert.equal(env.read('.pr-url'), prUrl + '\n');
  assert.deepEqual(env.calls('gh').map((call) => call.split(' ').slice(0, 2).join(' ')), [
    'pr create',
    'pr list',
    'pr create',
  ]);
});
