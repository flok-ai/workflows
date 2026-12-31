import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { cloneRepository, remoteCommand } from '../steps/shared/git.ts';
import { runPhase, withRetry } from '../steps/shared/phase.ts';
import { repository } from './github-fixtures.mjs';
import { gitFixture } from './git-fixtures.mjs';
import { captureLog, mockSleep } from './support.mjs';

function fail(t, stderr, status = 1) {
  const fixture = gitFixture(t);
  fixture.script('gh', `printf '%s\\n' '${stderr}' >&2\necho private\nexit ${status}`);
  return {
    fixture,
    log: captureLog(t),
    pauses: mockSleep(t),
  };
}

const lookup = () => runPhase(() => withRetry(3, () => remoteCommand('gh', ['api'])));

for (const stderr of [
  'HTTP 503: private',
  'HTTP 408: Request Timeout private',
  'fatal: unable to access: The requested URL returned error: 502',
  'error connecting to api.github.com',
  'could not resolve host: github.com',
  'connection reset by peer',
  'context deadline exceeded',
  'i/o timeout: private',
]) {
  test('a command is retried after: ' + stderr, async (t) => {
    const { fixture, log, pauses } = fail(t, stderr);

    assert.equal(await lookup(), 75);
    assert.equal(fixture.calls('gh').length, 3);
    assert.deepEqual(pauses, [2, 5]);
    assert.equal(log.at(-1), 'GitHub temporarily unavailable');
    assert.doesNotMatch(log.join('\n'), /private/);
  });
}

for (const status of [404, 422, 429]) {
  test(`a command fails at once on HTTP ${status}, even with transport words`, async (t) => {
    const { fixture, log } = fail(t, `HTTP ${status}: timeout private`);

    assert.equal(await lookup(), 1);
    assert.equal(fixture.calls('gh').length, 1);
    assert.deepEqual(log, ['GitHub request returned HTTP ' + status]);
  });
}

test('an unrecognised failure is permanent and logs no output', async (t) => {
  const { fixture, log } = fail(t, 'private', 124);

  assert.equal(await lookup(), 1);
  assert.equal(fixture.calls('gh').length, 1);
  assert.deepEqual(log, ['GitHub request failed']);
});

for (const [name, body] of [
  ['hangs', 'exec sleep 30'],
  ['ignores TERM', 'trap "" TERM\nexec sleep 30'],
  ['leaves a child running', 'sleep 30 &\nwait'],
]) {
  test('a command that ' + name + ' is ended and treated as transient', async (t) => {
    const fixture = gitFixture(t);
    fixture.script('gh', body);
    const log = captureLog(t);
    const started = Date.now();

    assert.equal(await runPhase(() => remoteCommand('gh', ['api'], { timeout: 100 })), 75);
    assert.ok(Date.now() - started < 5000);
    assert.deepEqual(log, ['GitHub temporarily unavailable']);
  });
}

test('a retried clone first clears the partial one', async (t) => {
  const fixture = gitFixture(t);
  const log = captureLog(t);
  const pauses = mockSleep(t);
  const marker = join(fixture.directory, 'failed-once');
  fixture.script('gh', `if [ ! -e '${marker}' ]; then
  touch '${marker}' "$4/partial" "$4/.hidden"
  echo 'connection reset by peer' >&2
  exit 1
fi
exec '${fixture.realGit}' clone --quiet '${fixture.origin}' "$4"`);

  await cloneRepository(repository, fixture.checkout);

  assert.equal(existsSync(join(fixture.checkout, '.git')), true);
  assert.equal(existsSync(join(fixture.checkout, 'partial')), false);
  assert.deepEqual(pauses, [2]);
  assert.deepEqual(log, ['GitHub request failed, retrying in 2 s']);
  assert.equal(fixture.calls('gh')[0], `repo clone example/repo ${fixture.checkout} -- --branch main`);
});

test('a clone stops after two transient failures', async (t) => {
  const { fixture } = fail(t, 'HTTP 503');

  assert.equal(await runPhase(() => cloneRepository(repository, fixture.checkout)), 75);
  assert.equal(fixture.calls('gh').length, 2);
});

test('a clone never clears a folder that already has files', async (t) => {
  const fixture = gitFixture(t);
  const log = captureLog(t);
  mkdirSync(fixture.checkout);
  writeFileSync(join(fixture.checkout, 'keep'), '');

  assert.equal(await runPhase(() => cloneRepository(repository, fixture.checkout)), 1);
  assert.equal(existsSync(join(fixture.checkout, 'keep')), true);
  assert.deepEqual(fixture.calls('gh'), []);
  assert.deepEqual(log, ['GitHub clone destination is not empty']);
});
