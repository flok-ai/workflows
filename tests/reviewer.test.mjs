import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';

const repository = 'example/repo';
const prUrl = 'https://github.com/example/repo/pull/42';
const baseCommit = 'a'.repeat(40);
const reviewedCommit = 'b'.repeat(40);
const newerCommit = 'c'.repeat(40);
const pr = {
  number: 42,
  baseRefOid: baseCommit,
  headRefOid: reviewedCommit,
};

function mockReviewer(t) {
  const directory = mkdtempSync(join(tmpdir(), 'reviewer-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));

  const write = (name, contents, options) => writeFileSync(join(directory, name), contents, options);
  const read = (name) => readFileSync(join(directory, name), 'utf8');
  mkdirSync(join(directory, 'shared'));
  write('shared/plan.ts', '');
  write('github-retry.sh', readFileSync(new URL('../steps/shared/github-retry.sh', import.meta.url)));

  write('gh', `#!/usr/bin/env node
const { appendFileSync } = require('node:fs');
const { parseArgs } = require('node:util');
const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    repo: { type: 'string' },
    json: { type: 'string' },
    header: { type: 'string', short: 'H', multiple: true },
    method: { type: 'string', short: 'X' },
    'raw-field': { type: 'string', short: 'f', multiple: true },
    silent: { type: 'boolean' },
  },
});
const [, action, resource] = positionals;
const command = positionals[0] === 'api' ? 'api' : positionals.slice(0, 2).join(' ');
const { GH_CALLS, LIVE_PR, DIFF, API_STATUS } = process.env;

function record(request) {
  appendFileSync(GH_CALLS, JSON.stringify(request) + '\\n');
}

switch (command) {
  case 'issue view':
    console.log('{"number":7}');
    break;
  case 'pr view': {
    const pr = JSON.parse(LIVE_PR);
    record({ prUrl: resource });
    console.log(JSON.stringify(Object.fromEntries(
      values.json.split(',').map((field) => [field, pr[field]]),
    )));
    break;
  }
  case 'api': {
    const fields = Object.fromEntries((values['raw-field'] ?? []).map((field) => {
      const equals = field.indexOf('=');
      return [field.slice(0, equals), field.slice(equals + 1)];
    }));
    const method = values.method ?? (Object.keys(fields).length ? 'POST' : 'GET');
    const accept = values.header?.find((header) => header.toLowerCase().startsWith('accept:'));
    record({
      method,
      endpoint: action,
      accept: accept?.slice('accept:'.length).trim(),
      fields,
    });
    if (method === 'GET') {
      process.stdout.write(DIFF);
    }
    process.exitCode = Number(API_STATUS);
    break;
  }
  default:
    throw new Error('Unexpected gh command: ' + positionals.join(' '));
}
`, { mode: 0o700 });

  function run(phase, { liveHead = reviewedCommit, diff = '', apiStatus = 0 } = {}) {
    write('gh-calls.jsonl', '');
    const script = readFileSync(new URL(`../steps/reviewer/scripts/${phase}.sh`, import.meta.url), 'utf8')
      // Map the container paths to the fixture and run the actual phase script.
      .replaceAll('/workspace/', '"$REVIEWER_TEST_DIR"/')
      .replaceAll('/opt/flok/', '"$REVIEWER_TEST_DIR"/');
    const result = spawnSync('sh', ['-s'], {
      input: script,
      encoding: 'utf8',
      env: {
        PATH: directory + delimiter + process.env.PATH,
        REVIEWER_TEST_DIR: directory,
        TASK_REPOSITORY: repository,
        TASK_ISSUE: '7',
        TASK_PR_URL: prUrl,
        GH_CALLS: join(directory, 'gh-calls.jsonl'),
        LIVE_PR: JSON.stringify({
          ...pr,
          headRefOid: liveHead,
        }),
        DIFF: diff,
        API_STATUS: String(apiStatus),
      },
    });
    assert.ifError(result.error);
    return {
      status: result.status,
      stderr: result.stderr,
      calls: read('gh-calls.jsonl').split('\n').filter(Boolean).map((line) => JSON.parse(line)),
    };
  }

  return {
    read,
    write,
    run,
  };
}

for (const diff of ['diff --git a/example b/example\n', '']) {
  test(`reviewer setup fetches a SHA-pinned ${diff ? 'diff' : 'empty diff'}`, (t) => {
    const reviewer = mockReviewer(t);
    const { status, stderr, calls } = reviewer.run('setup', { diff });

    assert.equal(status, 0, stderr);
    assert.deepEqual(JSON.parse(reviewer.read('.review-pr.json')), pr);
    assert.equal(reviewer.read('pr.diff'), diff);
    assert.deepEqual(calls, [
      { prUrl },
      {
        method: 'GET',
        endpoint: `repos/${repository}/compare/${baseCommit}...${reviewedCommit}`,
        accept: 'application/vnd.github.diff',
        fields: {},
      },
    ]);
  });
}

for (const [verdict, label] of [['approve', 'Approve'], ['changes_requested', 'Changes requested']]) {
  test(`reviewer posts ${verdict} against the captured head after a push`, (t) => {
    const reviewer = mockReviewer(t);
    const setup = reviewer.run('setup');
    assert.equal(setup.status, 0, setup.stderr);
    const review = `## Summary\n\nReviewed changes.\n\nVerdict: ${verdict}`;
    reviewer.write('review.md', review + '\n');
    reviewer.write('.review-verdict', verdict);

    const { status, stderr, calls } = reviewer.run('handoff', { liveHead: newerCommit });

    assert.equal(status, 0, stderr);
    assert.deepEqual(calls, [{
      method: 'POST',
      endpoint: `repos/${repository}/pulls/${pr.number}/reviews`,
      fields: {
        event: 'COMMENT',
        commit_id: reviewedCommit,
        body: `## Verdict\n\n${label}, reviewed at ${reviewedCommit}\n\n${review}`,
      },
    }]);
    assert.equal(reviewer.read('review.md'), review + '\n');
  });
}

test('reviewer setup fails when the pinned diff request fails', (t) => {
  const reviewer = mockReviewer(t);
  assert.equal(reviewer.run('setup', { apiStatus: 22 }).status, 22);
});

test('reviewer handoff fails when GitHub rejects the review', (t) => {
  const reviewer = mockReviewer(t);
  reviewer.write('.review-pr.json', JSON.stringify(pr));
  reviewer.write('review.md', 'Verdict: approve\n');
  reviewer.write('.review-verdict', 'approve');
  assert.equal(reviewer.run('handoff', { apiStatus: 22 }).status, 22);
});

test('reviewer handoff rejects an unknown verdict without posting', (t) => {
  const reviewer = mockReviewer(t);
  reviewer.write('.review-pr.json', JSON.stringify(pr));
  reviewer.write('review.md', 'Verdict: unknown\n');
  reviewer.write('.review-verdict', 'unknown');
  const { status, stderr, calls } = reviewer.run('handoff');
  assert.equal(status, 1);
  assert.match(stderr, /Invalid review verdict/);
  assert.deepEqual(calls, []);
});
