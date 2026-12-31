// Runs the entrypoint and the real TypeScript phases as processes, laid out as in an image.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));

// Copies the step's scripts into <directory>/flok, pointed at <directory> as the workspace.
function install(t, step, phases = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'entrypoint-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const flok = join(directory, 'flok');
  const scripts = join(flok, 'step/scripts');
  cpSync(join(root, 'steps/shared'), join(flok, 'shared'), { recursive: true });
  cpSync(join(root, 'package.json'), join(flok, 'package.json'));
  symlinkSync(join(root, 'node_modules'), join(flok, 'node_modules'));
  if (step) {
    cpSync(join(root, 'steps', step, 'scripts'), scripts, { recursive: true });
  }
  mkdirSync(scripts, { recursive: true });
  for (const [name, contents] of Object.entries({
    'work.sh': 'printf "Work ran\\n"\n',
    'post.sh': 'printf "Post received %s\\n" "$1"\n',
    ...phases,
  })) {
    writeFileSync(join(scripts, name), contents);
  }
  for (const folder of [join(flok, 'shared'), scripts]) {
    for (const file of readdirSync(folder)) {
      const path = join(folder, file);
      writeFileSync(path, readFileSync(path, 'utf8')
        .replaceAll("'/workspace'", `'${directory}'`)
        .replaceAll('/workspace/', directory + '/')
        .replaceAll('/opt/flok', flok));
    }
  }
  return {
    directory,
    entrypoint: join(flok, 'shared/entrypoint.sh'),
    read: (name) => readFileSync(join(directory, name), 'utf8'),
    write: (name, contents) => {
      mkdirSync(dirname(join(directory, name)), { recursive: true });
      writeFileSync(join(directory, name), contents);
    },
  };
}

// fetch is the body of a replacement for fetch, loaded into every node process.
function run(step, args, { env = {}, fetch } = {}) {
  if (fetch) {
    step.write('fake-fetch.mjs', `import { appendFileSync } from 'node:fs';
globalThis.fetch = async (url, options = {}) => {
  appendFileSync(${JSON.stringify(join(step.directory, 'requests'))}, (options.method ?? 'GET') + ' ' + url + '\\n');
  ${fetch}
};
`);
  }
  const result = spawnSync('sh', [step.entrypoint, ...args], {
    encoding: 'utf8',
    timeout: 30_000,
    env: {
      PATH: process.env.PATH,
      TASK_REPOSITORY: 'example/repo',
      TASK_ISSUE: '7',
      TASK_PR_URL: 'https://github.com/example/repo/pull/42',
      GH_TOKEN: 'step-token',
      ...(fetch ? { NODE_OPTIONS: '--import=' + join(step.directory, 'fake-fetch.mjs') } : {}),
      ...env,
    },
  });
  assert.ifError(result.error);
  return result;
}

test('phases run in order and post receives 0', (t) => {
  const step = install(t, undefined, {
    'setup.ts': 'console.log(\'Setup ran\');\n',
    'handoff.sh': 'printf "Handoff ran\\n"\n',
  });

  const result = run(step, ['run']);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, 'Setup ran\nWork ran\nHandoff ran\nPost received 0\n');
});

test('a failed .ts setup skips work and handoff and keeps its exit code', (t) => {
  const step = install(t, undefined, {
    'setup.ts': 'process.exitCode = 78;\n',
    'handoff.sh': 'printf "Handoff ran\\n"\n',
  });

  const result = run(step, ['run']);
  assert.equal(result.status, 78, result.stderr);
  assert.equal(result.stdout, 'Post received 78\n');
});

test('a single phase runs alone, and a missing one is a usage error', (t) => {
  const step = install(t, undefined);

  assert.equal(run(step, ['work']).stdout, 'Work ran\n');
  assert.equal(run(step, ['handoff']).status, 64);
});

test('SIGTERM during work reports 143', async (t) => {
  const step = install(t, undefined, { 'work.sh': 'echo started\nsleep 1\n' });
  const child = spawn('sh', [step.entrypoint, 'run'], { env: { PATH: process.env.PATH } });
  let output = '';
  child.stdout.on('data', (data) => {
    output += data;
  });
  await once(child.stdout, 'data');
  child.kill('SIGTERM');
  const [code] = await once(child, 'close');

  assert.equal(code, 143);
  assert.equal(output, 'started\nPost received 143\n');
});

test('reviewer handoff posts once, and an ambiguous failure reaches post as 75', (t) => {
  const step = install(t, 'reviewer', {
    'work.sh': 'exit 0\n',
    'post.sh': 'printf "Post received %s\\n" "$1"\n',
  });
  rmSync(join(step.directory, 'flok/step/scripts/setup.ts'));
  step.write('.review-pr.json', '{"number":42,"headRefOid":"abc"}');
  step.write('.review-verdict', 'approve');
  step.write('review.md', 'Verdict: approve\n');

  const result = run(step, ['run'], { fetch: "throw new TypeError('fetch failed');" });
  assert.equal(result.status, 75, result.stderr);
  assert.equal(result.stdout, 'Post received 75\n');
  assert.equal(result.stderr, 'GitHub temporarily unavailable\n');
  assert.equal(step.read('requests'), 'POST https://api.github.com/repos/example/repo/pulls/42/reviews\n');
});

test('reviewer setup rejects a pull request of another repository before any request', (t) => {
  const step = install(t, 'reviewer');

  const result = run(step, ['setup'], {
    env: { TASK_PR_URL: 'https://github.com/other/repo/pull/42' },
    fetch: 'return new Response();',
  });
  assert.equal(result.status, 1);
  assert.equal(result.stderr, 'Expected a pull request URL of the task repository\n');
  assert.equal(existsSync(join(step.directory, 'requests')), false);
});

test('planner init records an exhausted GitHub failure and run reports 75 without work', (t) => {
  const step = install(t, 'planner', { 'post.sh': 'printf "Post received %s\\n" "$1"\n' });
  // Retry pauses are real here: 2 s and 5 s.
  const init = run(step, ['init'], { fetch: 'return new Response(null, { status: 503 });' });

  assert.equal(init.status, 0, init.stderr);
  assert.equal(step.read('.setup-result'), '75\n');
  assert.equal(step.read('requests').trim().split('\n').length, 3);
  assert.equal(step.read('.setup-reason'), 'GitHub unavailable: task branch check failed\n');

  const main = run(step, ['run']);
  assert.equal(main.status, 75, main.stderr);
  assert.equal(main.stdout, 'Post received 75\n');
  assert.equal(main.stderr, step.read('.setup-reason'));
});

for (const phase of ['setup', 'handoff']) {
  test(`coder-fix ${phase} reads its inputs from the environment`, (t) => {
    const step = install(t, 'coder-fix');

    const result = run(step, [phase], { env: { TASK_REPOSITORY: 'not-a-repository' } });
    assert.equal(result.status, 1);
    assert.equal(result.stderr, 'Invalid task repository\n');
  });
}

// Every phase reads its inputs in the environment and imports its modules as in the image.
for (const [name, phases] of Object.entries({
  planner: ['setup'],
  coder: ['setup', 'handoff'],
  reviewer: ['setup', 'handoff'],
})) {
  for (const phase of phases) {
    test(`${name} ${phase} loads and reads its inputs from the environment`, (t) => {
      const step = install(t, name);

      const result = run(step, [phase], { env: { TASK_REPOSITORY: 'not-a-repository' } });
      assert.equal(result.status, 1);
      assert.equal(result.stderr, 'Invalid task repository\n');
    });
  }
}

test('planner handoff loads in the image layout', (t) => {
  const step = install(t, 'planner');
  step.write('plan.md', '');

  const result = run(step, ['handoff']);
  assert.equal(result.stderr, 'Plan must be 1 to 1000000 bytes\n');
});
