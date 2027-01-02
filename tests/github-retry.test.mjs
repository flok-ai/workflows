import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { coderHandoff } from '../steps/coder/scripts/handoff.ts';
import { coderSetup } from '../steps/coder/scripts/setup.ts';
import { plannerSetup } from '../steps/planner/scripts/setup.ts';
import { cloneRepository, githubCommand } from '../steps/shared/github-command.ts';
import { githubAttempt, githubClient, githubRetry } from '../steps/shared/github.ts';
import { writeIssue } from '../steps/shared/issue.ts';
import { prepareWorkspace } from '../steps/shared/workspace.ts';
import { fixturePlanService } from './fixtures/plan-service.mjs';

const prUrl = 'https://github.com/example/repo/pull/42';
const taskBranch = 'agent/7-test-retry';
const taskHead = 'b'.repeat(40);
const privateOutput = 'private-test-response';

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'github-retry-test-'));
  const original = {};
  function set(key, value) {
    if (!Object.hasOwn(original, key)) {
      original[key] = process.env[key];
    }
    process.env[key] = value;
  }
  set('PATH', directory + delimiter + process.env.PATH);
  set('TEST_DIR', directory);
  t.after(() => {
    for (const [key, value] of Object.entries(original)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
    rmSync(directory, {
      recursive: true,
      force: true,
    });
  });
  const write = (
    name,
    contents,
    options,
  ) => writeFileSync(
    join(directory, name), contents, options,
  );
  const read = (name) => readFileSync(join(directory, name), 'utf8');
  const calls = (name) => read(name + '.calls').trim().split('\n').filter(Boolean);

  mkdirSync(join(directory, 'scripts'));
  mkdirSync(join(directory, 'repository'));
  for (const name of [
    'git',
    'gh',
    'npm',
    'timeout',
  ]) {
    write(name + '.calls', '');
  }

  function mock(name, script) {
    const capture = 'printf "%s\\n" "$*" >> "$TEST_DIR/' + name + '.calls"\n';
    write(
      name, '#!/bin/sh\n' + capture + script, { mode: 0o700 },
    );
  }

  function entrypoint(...args) {
    const script = readFileSync(new URL('../steps/shared/entrypoint.sh', import.meta.url), 'utf8')
      .replace(/^phases=.*$/m, 'phases="$TEST_DIR/scripts"')
      .replace(/^post=.*$/m, 'post="$TEST_DIR/post.ts"')
      .replaceAll('/workspace/', '"$TEST_DIR"/');
    const result = spawnSync(
      'sh', [
        '-s',
        '--',
        ...args,
      ], {
        input: script,
        encoding: 'utf8',
        timeout: 5000,
      },
    );
    assert.ifError(result.error);
    assert.doesNotMatch(result.stdout + result.stderr, new RegExp(privateOutput));
    return result;
  }

  return {
    calls,
    directory,
    entrypoint,
    mock,
    read,
    set,
    write,
  };
}

function dnsFailure() {
  const cause = Object.assign(new Error('DNS failed: ' + privateOutput), { code: 'ENOTFOUND' });
  return new TypeError('fetch failed', { cause });
}

function collectDelays() {
  const delays = [];
  return {
    delays,
    wait: async (milliseconds) => {
      delays.push(milliseconds);
    },
  };
}

test('issue snapshots keep the exported comment shape', async (t) => {
  const env = fixture(t);
  const reactions = [
    {
      content: 'THUMBS_UP',
      users: { totalCount: 2 },
    },
    {
      content: 'THUMBS_DOWN',
      users: { totalCount: 0 },
    },
  ];
  const client = githubClient('ghs_fixture', async () => Response.json({
    data: {
      repository: {
        issue: {
          number: 7,
          title: 'Fixture',
          body: 'Fixture issue',
          url: 'https://github.com/example/repo/issues/7',
          comments: {
            nodes: [
              {
                author: {
                  login: 'someone',
                  id: 'fixture-id',
                },
                body: 'Fixture comment',
                minimizedReason: null,
                reactionGroups: reactions,
              },
            ],
          },
        },
      },
    },
  }));
  await writeIssue(
    client, 'example/repo', '7', join(env.directory, 'issue.json'), {
      timeoutMs: 15_000,
      retryDelaysMs: [],
      shouldRetry: () => false,
    },
  );
  assert.deepEqual(JSON.parse(env.read('issue.json')).comments, [
    {
      author: { login: 'someone' },
      body: 'Fixture comment',
      minimizedReason: '',
      reactionGroups: [reactions[0]],
    },
  ]);
});

test('retries a transport rejection with no HTTP response', async (t) => {
  const errors = t.mock.method(
    console, 'error', () => {},
  );
  const { delays, wait } = collectDelays();
  const fakeFetch = async () => {
    if (delays.length === 0) {
      throw dnsFailure();
    }
    return new Response('ok');
  };
  const result = await githubRetry(() => githubAttempt(fakeFetch), wait);
  assert.equal(await result.text(), 'ok');
  assert.deepEqual(delays, [2000]);
  assert.deepEqual(errors.mock.calls.map(({ arguments: args }) => args), [['GitHub request failed, retrying in 2 s']]);
});

test('coder setup retries SDK network failures and clears a partial clone', async (t) => {
  const env = fixture(t);
  env.mock('gh', [
    'test "$1 $2" = "repo clone" || exit 99',
    'test -d "$4" || exit 98',
    'test ! -e "$4/.git" || exit 97',
    'mkdir "$4/.git"',
    'if [ "$(wc -l < "$TEST_DIR/gh.calls")" -eq 1 ]; then',
    '  printf "%s\\n" "connection reset by peer" >&2',
    '  exit 1',
    'fi',
  ].join('\n'));
  let issueCalls = 0;
  const { delays, wait } = collectDelays();
  const client = githubClient(
    'ghs_fixture', async () => {
      issueCalls += 1;
      if (issueCalls === 1) {
        throw dnsFailure();
      }
      if (issueCalls === 2) {
        return Response.json({}, { status: 408 });
      }
      return issueResponse();
    }, wait,
  );
  await coderSetup(
    env.directory, 'example/repo', '7', client, {
      planService: fixturePlanService(),
      wait,
    },
  );
  assert.equal(JSON.parse(env.read('issue.json')).number, 7);
  assert.deepEqual(delays, [
    2000,
    5000,
    2000,
  ]);
  assert.equal(env.calls('gh').length, 2);
});

for (const status of [
  404,
  422,
  429,
]) {
  test('a Git command preserves its exit status and logs only HTTP ' + status, (t) => {
    const env = fixture(t);
    env.mock('git', 'printf "%s\\n" "HTTP ' + status + ': timeout ' + privateOutput + '" >&2\nexit 42');
    assert.throws(() => githubCommand('git', ['push']), {
      exitCode: 42,
      message: 'GitHub request returned HTTP ' + status,
    });
  });
}

test('planner setup reports the transient failure reason after four attempts', async (t) => {
  const env = fixture(t);
  let calls = 0;
  const { delays, wait } = collectDelays();
  const client = githubClient(
    'ghs_fixture', async () => {
      calls += 1;
      throw dnsFailure();
    }, wait,
  );
  await assert.rejects(plannerSetup(
    env.directory, 'example/repo', '7', client,
  ), {
    exitCode: 75,
    message: 'GitHub unavailable: task branch check failed',
  });
  assert.equal(calls, 4);
  assert.deepEqual(delays, [
    2_000,
    5_000,
    10_000,
  ]);
  assert.deepEqual(env.calls('gh'), []);
});

test('planner setup reports exit 78 when a task branch is already present', async (t) => {
  const env = fixture(t);
  const client = githubClient('ghs_fixture', async (url) => {
    assert.match(decodeURIComponent(new URL(url).pathname), /\/git\/matching-refs\/heads\/agent\/7-$/);
    return Response.json([{ ref: 'refs/heads/' + taskBranch }]);
  });
  const reason = 'Precondition failed: task branch already exists: ' + taskBranch;
  await assert.rejects(plannerSetup(
    env.directory, 'example/repo', '7', client,
  ), {
    exitCode: 78,
    message: reason,
  });
  assert.deepEqual(env.calls('gh'), []);
});

function issueResponse() {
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

const setupFailures = [
  {
    status: 78,
    matchingRefs: `return Response.json([{ ref: 'refs/heads/${taskBranch}' }]);`,
    reason: 'Precondition failed: task branch already exists: ' + taskBranch,
  },
  {
    status: 1,
    matchingRefs: 'return Response.json([]);',
    reason: 'Repository clone failed: GitHub request failed',
  },
  {
    status: 75,
    matchingRefs: 'return Response.json({}, { status: 503 });',
    reason: 'GitHub unavailable: task branch check failed',
  },
];

for (const {
  status, matchingRefs, reason,
} of setupFailures) {
  test('the entrypoint logs planner setup failure and reports exit ' + status, (t) => {
    const env = fixture(t);
    const setup = new URL('../steps/planner/scripts/setup.ts', import.meta.url);
    const github = new URL('../steps/shared/github.ts', import.meta.url);
    const phases = new URL('../steps/shared/run-phase.ts', import.meta.url);
    env.mock('gh', 'exit 128');
    env.write('scripts/setup.ts', `
      import { plannerSetup } from '${setup.href}';
      import { githubClient } from '${github.href}';
      import { runPhase } from '${phases.href}';

      const wait = async () => {};
      const client = githubClient('ghs_fixture', async (url) => {
        if (new URL(url).pathname.endsWith('/graphql')) {
          return (${issueResponse.toString()})();
        }
        ${matchingRefs}
      }, wait);
      await runPhase(() => plannerSetup(process.env.TEST_DIR, 'example/repo', '7', client, wait), 'Planner setup failed');
    `);
    env.write('scripts/work.sh', 'echo Work ran');
    env.write('scripts/handoff.ts', 'console.log("Handoff ran");');
    env.write('post.ts', 'console.log("Post received " + process.argv[2]);');

    const run = env.entrypoint('run');
    assert.equal(run.status, status);
    assert.equal(run.stdout, 'Post received ' + status + '\n');
    assert.equal(run.stderr.trimEnd().split('\n').at(-1), reason);
  });
}

const workspaceCases = [
  {
    step: 'planner',
    checkout: { branch: 'main' },
    withPlan: false,
  },
  {
    step: 'coder',
    checkout: { branch: 'main' },
    withPlan: true,
  },
  {
    step: 'coder-fix',
    checkout: { prUrl },
    withPlan: true,
  },
  {
    step: 'reviewer',
    withPlan: true,
  },
];

for (const {
  step, checkout, withPlan,
} of workspaceCases) {
  test('prepareWorkspace prepares inputs for ' + step + ' in order', async (t) => {
    const env = fixture(t);
    env.mock('gh', `set -e
      if [ "$1" = repo ]; then
        test -f "$TEST_DIR/issue.json"
        touch "$4/cloned"
      else
        test -f cloned
        touch pr-checked-out
      fi`);
    const client = githubClient('ghs_fixture', async () => {
      if (withPlan) {
        assert.equal(env.read('plan.md'), 'Fixture plan\n');
      } else {
        assert.throws(() => env.read('plan.md'), { code: 'ENOENT' });
      }
      return issueResponse();
    });
    await prepareWorkspace({
      workspace: env.directory,
      repository: 'example/repo',
      issue: '7',
      client,
      planService: withPlan ? fixturePlanService() : undefined,
      checkout,
    });

    assert.equal(JSON.parse(env.read('issue.json')).number, 7);
    const clone = 'repo clone example/repo ' + join(env.directory, 'repository');
    if (!checkout) {
      assert.deepEqual(env.calls('gh'), []);
    } else if (checkout.branch) {
      assert.deepEqual(env.calls('gh'), [clone + ' -- --branch main']);
    } else {
      assert.deepEqual(env.calls('gh'), [clone, 'pr checkout ' + prUrl]);
      assert.equal(env.read('repository/pr-checked-out'), '');
    }
  });
}

test('planner setup skips npm even when the checkout has a package.json', async (t) => {
  const env = fixture(t);
  env.mock('gh', 'echo "{}" > "$4/package.json"');
  env.mock('npm', 'exit 1');
  const client = githubClient('ghs_fixture', async (url) => new URL(url).pathname === '/graphql' ? issueResponse() : Response.json([]));
  await plannerSetup(
    env.directory, 'example/repo', '7', client,
  );
  assert.deepEqual(env.calls('npm'), []);
  assert.throws(() => env.read('dependencies.log'), { code: 'ENOENT' });
});

for (const {
  command, lockfile, script, outcome,
} of [
    {
      command: 'ci',
      lockfile: 'package-lock.json',
      script: 'seq 205; echo stderr-tail >&2; (sleep 3; test ! -d "$TEST_DIR" || touch "$TEST_DIR/background-finished") &',
      outcome: 'succeeded (exit 0)',
    },
    {
      command: 'ci',
      lockfile: 'npm-shrinkwrap.json',
      script: 'seq 205; echo stderr-tail >&2',
      outcome: 'succeeded (exit 0)',
    },
    {
      command: 'install',
      script: 'echo npm-failure >&2; exit 75',
      outcome: 'npm exited 75',
    },
    {
      command: 'install',
      script: 'echo before-timeout; sleep 5',
      outcome: 'timed out after 300s',
    },
    { outcome: 'no package.json' },
    { lockfile: 'pnpm-lock.yaml' },
    { lockfile: 'yarn.lock' },
  ]) {
  test('workspace dependency setup handles ' + (lockfile ?? outcome), async (t) => {
    const env = fixture(t);
    const warning = t.mock.method(
      console, 'warn', () => {},
    );
    env.mock('gh', `set -e
      if [ "$1" = repo ]; then
        touch "$4/cloned"
      else
        test -f cloned
        touch pr-checked-out
        ${command || lockfile ? 'echo "{}" > package.json' : ''}
        ${lockfile ? 'touch ' + lockfile : ''}
      fi`);
    env.mock('npm', `set -e
      test -f pr-checked-out
      test "$npm_config_cache" = /tmp/npm-cache
      ${script ?? 'exit 99'}`);
    if (outcome?.startsWith('timed out')) {
      env.mock('timeout', `set -e
        real_timeout=$(command -p -v timeout)
        if [ "$5" = -c ] && [ "$7" = npm-install ]; then
          test "$3" = 300s
          shift 3
          exec "$real_timeout" --verbose --kill-after=1s 0.1s "$@"
        fi
        exec "$real_timeout" "$@"`);
    }

    await prepareWorkspace({
      workspace: env.directory,
      repository: 'example/repo',
      issue: '7',
      client: githubClient('ghs_fixture', async () => issueResponse()),
      checkout: { prUrl },
      installDependencies: true,
    });

    if (!command) {
      assert.deepEqual(env.calls('npm'), []);
      assert.throws(() => env.read('dependencies.log'), { code: 'ENOENT' });
      assert.equal(warning.mock.callCount(), 0);
      return;
    }
    const npmArgs = command === 'ci' ? 'ci --include=dev' : 'install --include=dev --no-package-lock';
    assert.deepEqual(env.calls('npm'), [npmArgs]);
    const log = env.read('dependencies.log');
    assert.ok(log.startsWith(`Command: npm ${npmArgs}\nResult: ${outcome}\n\n`));
    if (command === 'ci') {
      assert.throws(() => env.read('background-finished'), { code: 'ENOENT' });
      assert.equal(log.split('\n\n')[1], Array.from({ length: 199 }, (_, i) => i + 7).join('\n') + '\nstderr-tail\n');
      assert.equal(warning.mock.callCount(), 0);
    } else {
      assert.match(log, /npm-failure|before-timeout/);
      assert.deepEqual(warning.mock.calls.map((call) => call.arguments), [['Dependency install failed: ' + outcome]]);
    }
  });
}

test('prepareWorkspace reports a permanent issue lookup failure as exit 1', async (t) => {
  const env = fixture(t);
  const client = githubClient('ghs_fixture', async () => Response.json({}, { status: 403 }));
  await assert.rejects(prepareWorkspace({
    workspace: env.directory,
    repository: 'example/repo',
    issue: '7',
    client,
    checkout: { branch: 'main' },
  }), {
    exitCode: 1,
    message: 'Issue lookup failed: GitHub request returned HTTP 403',
  });
  assert.deepEqual(env.calls('gh'), []);
});

for (const needsFetch of [false, true]) {
  test('prepareWorkspace checks out a commit ' + (needsFetch ? 'after fetching it' : 'from the clone'), async (t) => {
    const env = fixture(t);
    env.mock('gh', 'touch "$4/cloned"');
    env.mock('git', `set -e
      test -f cloned
      case "$1" in
        cat-file) exit ${needsFetch ? 1 : 0} ;;
        fetch) touch fetched ;;
        checkout)
          ${needsFetch ? 'test -f fetched' : ':'}
          touch detached ;;
        *) exit 1 ;;
      esac`);
    await prepareWorkspace({
      workspace: env.directory,
      repository: 'example/repo',
      issue: '7',
      client: githubClient('ghs_fixture', async () => issueResponse()),
      checkout: { commit: taskHead },
    });

    assert.deepEqual(env.calls('gh'), ['repo clone example/repo ' + join(env.directory, 'repository')]);
    assert.deepEqual(env.calls('git'), [
      'cat-file -e ' + taskHead + '^{commit}',
      ...(needsFetch ? ['fetch origin ' + taskHead] : []),
      'checkout --detach ' + taskHead,
    ]);
    assert.equal(env.read('repository/detached'), '');
  });
}

test('prepareWorkspace reports a failed local commit checkout as exit 1', async (t) => {
  const env = fixture(t);
  env.mock('gh', 'exit 0');
  env.mock('git', `case "$1" in
    cat-file) exit 0 ;;
    checkout) echo 'connection reset' >&2; exit 128 ;;
    *) exit 99 ;;
  esac`);
  await assert.rejects(prepareWorkspace({
    workspace: env.directory,
    repository: 'example/repo',
    issue: '7',
    client: githubClient('ghs_fixture', async () => issueResponse()),
    checkout: { commit: taskHead },
  }), {
    exitCode: 1,
    message: 'Commit checkout failed: could not check out ' + taskHead.slice(0, 7),
  });
  assert.deepEqual(env.calls('git'), ['cat-file -e ' + taskHead + '^{commit}', 'checkout --detach ' + taskHead]);
});

for (const isTransient of [false, true]) {
  test('prepareWorkspace reports a ' + (isTransient ? 'transient' : 'permanent') + ' commit fetch failure', async (t) => {
    const env = fixture(t);
    const { delays, wait } = collectDelays();
    env.mock('gh', 'exit 0');
    env.mock('git', `if [ "$1" = fetch ]; then
      echo '${isTransient ? 'HTTP 503' : 'not our ref'}' >&2
    fi
    exit 128`);
    await assert.rejects(prepareWorkspace({
      workspace: env.directory,
      repository: 'example/repo',
      issue: '7',
      client: githubClient('ghs_fixture', async () => issueResponse()),
      checkout: { commit: taskHead },
      wait,
    }), {
      exitCode: isTransient ? 75 : 1,
      message: isTransient
        ? 'Commit fetch failed: GitHub temporarily unavailable'
        : 'Commit fetch failed: GitHub request failed',
    });
    assert.deepEqual(delays, isTransient ? [2_000] : []);
    assert.deepEqual(env.calls('git'), ['cat-file -e ' + taskHead + '^{commit}', ...Array(isTransient ? 2 : 1).fill('fetch origin ' + taskHead)]);
  });
}

for (const status of [128, 75]) {
  test('prepareWorkspace normalizes clone and PR checkout failures for status ' + status, async (t) => {
    const env = fixture(t);
    const failure = status === 75
      ? 'echo "HTTP 503" >&2; exit 1'
      : 'exit 128';
    env.mock('gh', failure);
    const options = {
      workspace: env.directory,
      repository: 'example/repo',
      issue: '7',
      client: githubClient('ghs_fixture', async () => issueResponse()),
      wait: async () => {},
    };
    const exitCode = status === 75 ? 75 : 1;
    const detail = status === 75 ? 'GitHub temporarily unavailable' : 'GitHub request failed';
    await assert.rejects(prepareWorkspace({
      ...options,
      checkout: { branch: 'main' },
    }), {
      exitCode,
      message: 'Repository clone failed: ' + detail,
    });

    env.mock('gh', 'if [ "$1" = repo ]; then exit 0; fi\n' + failure);
    await assert.rejects(prepareWorkspace({
      ...options,
      checkout: { prUrl },
    }), {
      exitCode,
      message: 'Pull request checkout failed: ' + detail,
    });
  });
}

test('the entrypoint dispatches a TypeScript phase and passes its status to post', (t) => {
  const env = fixture(t);
  env.write('scripts/work.sh', 'exit 0\n');
  env.write('scripts/handoff.ts', 'const status: number = 75;\nprocess.exitCode = status;\n');
  env.write('post.ts', 'console.log("Post received " + process.argv[2]);\n');
  const result = env.entrypoint('run');
  assert.equal(
    result.status, 75, result.stderr,
  );
  assert.equal(result.stdout, 'Post received 75\n');
  assert.equal(result.stderr, '');
});

test('a command that exceeds its allotted time is treated as transient', (t) => {
  const env = fixture(t);
  env.set('GITHUB_GIT_TIMEOUT', '0.1s');
  env.mock('git', 'exec tail -f /dev/null\n');
  assert.throws(() => githubCommand('git', ['push']), { exitCode: 75 });
  assert.equal(env.calls('git').length, 1);
});

for (const status of [124, 137]) {
  test('a command that exits with ' + status + ' retains its status', (t) => {
    const env = fixture(t);
    env.mock('git', 'printf "%s\\n" "timeout: sending signal TERM to command git" >&2\nexit ' + status);
    assert.throws(() => githubCommand('git', ['push']), {
      exitCode: status,
      message: 'GitHub request failed',
    });
    assert.equal(env.calls('git').length, 1);
  });
}

test('a command that ignores TERM is still classified as timed out', (t) => {
  const env = fixture(t);
  env.set('GITHUB_GIT_TIMEOUT', '0.1s');
  env.mock('git', 'trap "" TERM\nexec tail -f /dev/null\n');
  assert.throws(() => githubCommand('git', ['push']), { exitCode: 75 });
  assert.equal(env.calls('git').length, 1);
});

test('the subprocess helper uses separate Git and clone timeouts', (t) => {
  const env = fixture(t);
  env.mock('timeout', 'exit 0\n');
  githubCommand('git', ['push']);
  githubCommand('gh', ['pr', 'checkout']);
  githubCommand('gh', ['repo', 'clone']);
  env.set('GITHUB_GIT_TIMEOUT', '5s');
  env.set('GITHUB_CLONE_TIMEOUT', '45s');
  githubCommand('git', ['ls-remote']);
  githubCommand('gh', ['repo', 'clone']);
  assert.deepEqual(env.calls('timeout').map((call) => call.split(' ')[2]), [
    '60s',
    '60s',
    '180s',
    '5s',
    '45s',
  ]);
});

test('clone stops after two transient failures', async (t) => {
  const env = fixture(t);
  env.mock('gh', 'printf "%s\\n" "HTTP 503: ' + privateOutput + '" >&2\nexit 1');
  const { delays, wait } = collectDelays();
  await assert.rejects(cloneRepository(
    'example/repo', join(env.directory, 'repository'), [], wait,
  ), { exitCode: 75 });
  assert.equal(env.calls('gh').length, 2);
  assert.deepEqual(delays, [2000]);
});

test('clone preserves the contents of a non-empty destination', async (t) => {
  const env = fixture(t);
  env.write('repository/existing', 'preserve');
  await assert.rejects(cloneRepository('example/repo', join(env.directory, 'repository')), /destination is not empty/);
  assert.equal(env.read('repository/existing'), 'preserve');
  assert.deepEqual(env.calls('gh'), []);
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

function coderTransport(
  t,
  env,
  respond,
) {
  const calls = [];
  const delays = [];
  const errors = t.mock.method(
    console, 'error', () => {},
  );
  const wait = async (milliseconds) => {
    delays.push(milliseconds);
  };
  const client = githubClient(
    'ghs_fixture', async (url, init) => {
      const call = {
        url: new URL(url),
        method: init.method,
        body: init.body ? JSON.parse(init.body) : undefined,
      };
      calls.push(call);
      return respond(call);
    }, wait,
  );
  return {
    calls,
    delays,
    errors,
    run: () => coderHandoff(
      env.directory, 'example/repo', '7', client, wait,
    ),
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
  const github = coderTransport(
    t, env, ({ method }) => method === 'POST'
      ? Response.json({ message: privateOutput }, { status: 502 })
      : Response.json([existingPr(52), existingPr()]),
  );

  await github.run();
  assert.equal(env.read('.pr-url'), prUrl + '\n');
  assert.deepEqual(env.calls('git').map((call) => call.split(' ')[0]), [
    'branch',
    'rev-parse',
    'rev-parse',
    'ls-remote',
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
  assert.deepEqual(github.delays, []);
  assert.doesNotMatch(JSON.stringify(github.errors.mock.calls.map((call) => call.arguments)), /private-test-response/);
});

test('coder stops if another branch already holds a different commit', async (t) => {
  const env = mockCoder(t, 'c'.repeat(40));
  const github = coderTransport(
    t, env, () => assert.fail('Unexpected GitHub request'),
  );
  await assert.rejects(github.run(), { exitCode: 1 });
  assert.equal(env.calls('git').filter((call) => call.startsWith('push ')).length, 2);
  assert.deepEqual(github.delays, [2000]);
  assert.deepEqual(github.calls, []);
});

test('coder does not create another PR when its recovery lookup fails', async (t) => {
  const env = mockCoder(t, taskHead);
  const github = coderTransport(
    t, env, () => {
      throw new Error('connection refused: ' + privateOutput);
    },
  );
  await assert.rejects(github.run(), {
    message: 'GitHub temporarily unavailable',
    exitCode: 75,
  });
  assert.deepEqual(github.calls.map((call) => call.method), [
    'POST',
    'GET',
    'GET',
  ]);
  assert.deepEqual(github.delays, [2000]);
});

test('coder retries PR creation when the lookup confirms there is no PR', async (t) => {
  const env = mockCoder(t, taskHead);
  let creates = 0;
  const github = coderTransport(
    t, env, ({ method }) => {
      if (method === 'GET') {
        return Response.json([]);
      }
      creates += 1;
      return creates === 1
        ? Response.json({ message: privateOutput }, { status: 503 })
        : Response.json({ html_url: prUrl }, { status: 201 });
    },
  );
  await github.run();
  assert.equal(env.read('.pr-url'), prUrl + '\n');
  assert.deepEqual(github.calls.map((call) => call.method), [
    'POST',
    'GET',
    'POST',
  ]);
});
