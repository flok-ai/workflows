import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
  write('download-plan.sh', 'exit 0\n');

  write('gh', `#!/usr/bin/env node
const { appendFileSync } = require('node:fs');
const args = process.argv.slice(2);
const { GH_CALLS, LIVE_PR, DIFF, API_STATUS } = process.env;
appendFileSync(GH_CALLS, JSON.stringify(args) + '\\n');

switch (args.slice(0, 2).join(' ')) {
  case 'issue view':
    console.log('{"number":7}');
    break;
  case 'pr view':
    console.log(LIVE_PR);
    break;
  case 'api -H':
    process.stdout.write(DIFF);
    process.exitCode = Number(API_STATUS);
    break;
  case 'api --silent':
    process.exitCode = Number(API_STATUS);
    break;
  default:
    throw new Error('Unexpected gh command: ' + args.join(' '));
}
`, { mode: 0o700 });

  write('jq', `#!/usr/bin/env node
const { readFileSync } = require('node:fs');
const [flag, query, path] = process.argv.slice(2);
if (flag !== '-er') {
  throw new Error('Unexpected jq flags: ' + flag);
}
const pr = JSON.parse(readFileSync(path, 'utf8'));
if (query === '.baseRefOid + "..." + .headRefOid') {
  console.log(pr.baseRefOid + '...' + pr.headRefOid);
} else if (query === '.number' || query === '.headRefOid') {
  console.log(pr[query.slice(1)]);
} else {
  throw new Error('Unexpected jq filter: ' + query);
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
      [
        'issue',
        'view',
        '7',
        '--repo',
        repository,
        '--json',
        'number,title,body,comments,url',
      ],
      [
        'pr',
        'view',
        prUrl,
        '--json',
        'number,baseRefOid,headRefOid',
      ],
      [
        'api',
        '-H',
        'Accept: application/vnd.github.diff',
        `repos/${repository}/compare/${baseCommit}...${reviewedCommit}`,
      ],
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
    assert.deepEqual(calls, [[
      'api',
      '--silent',
      '--method',
      'POST',
      `repos/${repository}/pulls/${pr.number}/reviews`,
      '-f',
      'event=COMMENT',
      '-f',
      `commit_id=${reviewedCommit}`,
      '-f',
      `body=## Verdict\n\n${label}, reviewed at ${reviewedCommit}\n\n${review}`,
    ]]);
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
