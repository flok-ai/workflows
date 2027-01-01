import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parse } from 'yaml';
import { REVIEW_VERDICT_LABELS, type ReviewVerdict, verdictLine } from '../steps/shared/review-verdict.ts';

const VERDICTS = Object.keys(REVIEW_VERDICT_LABELS) as ReviewVerdict[];

function readText(path: string) {
  return readFileSync(new URL('../' + path, import.meta.url), 'utf8');
}

type Output = {
  path: string;
  values?: string[];
  format?: string;
};

function contractFile(
  step: string, section: 'inputs' | 'outputs', path: string,
) {
  const contract = parse(readText('steps/' + step + '/contract.yaml')) as Record<string, Output[]>;
  const file = contract[section].find((candidate) => candidate.path === path);
  assert.ok(file, step + ' contract declares ' + path + ' in ' + section);
  return file;
}

test('the reviewer contract lists exactly the verdicts in review-verdict.ts', () => {
  const output = contractFile(
    'reviewer', 'outputs', '/workspace/.review-verdict',
  );
  assert.deepEqual([...(output.values ?? [])].sort(), [...VERDICTS].sort());
});

for (const verdict of VERDICTS) {
  test('the reviewer contract, recipe and work script agree on "' + verdict + '"', () => {
    const review = contractFile(
      'reviewer', 'outputs', '/workspace/review.md',
    );
    assert.ok(review.format?.includes(verdictLine(verdict)), 'review.md format mentions ' + verdictLine(verdict));
    assert.ok(readText('steps/reviewer/recipe.yaml').includes('"' + verdictLine(verdict) + '"'));
    assert.ok(readText('steps/reviewer/scripts/work.sh').includes('printf %s ' + verdict + ' |'));
  });
}

test('the coder-fix contract looks for the changes requested verdict line', () => {
  const review = contractFile(
    'coder-fix', 'inputs', '/workspace/review.md',
  );
  assert.ok(review.format?.includes(verdictLine('changes_requested')));
});

for (const workflow of ['workflows/factory-v1/workflow.yaml', 'workflows/poc/workflow.yaml']) {
  test(workflow + ' routes only on known verdicts', () => {
    const comparisons = [...readText(workflow).matchAll(/outputs\.parameters\.verdict\}\} == (\w+)/g)];
    assert.ok(comparisons.length > 0, 'the workflow compares the reviewer verdict');
    for (const [, verdict] of comparisons) {
      assert.ok(VERDICTS.includes(verdict as ReviewVerdict), verdict + ' is a known verdict');
    }
  });
}
