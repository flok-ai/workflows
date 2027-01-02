import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parse } from 'yaml';

const PROMPT_INCLUDE  = '{% filter indent(2) %}{% include "prompt.md" %}{% endfilter %}';
const SUMMARY_INCLUDE = '{% include "summary.md" %}';
const TEMPLATE_SYNTAX = /\{[{%#]/;

function readStepFile(path: string) {
  return readFileSync(new URL('../steps/' + path, import.meta.url), 'utf8');
}

for (const step of [
  'planner',
  'coder',
  'reviewer',
  'coder-fix',
]) {
  test(step + ' includes and packages its Markdown prompt and the shared summary', () => {
    const recipe     = parse(readStepFile(step + '/recipe.yaml')) as { prompt: string };
    const prompt     = readStepFile(step + '/prompt.md');
    const dockerfile = readStepFile(step + '/Dockerfile').split('\n');

    assert.equal(recipe.prompt.trim(), PROMPT_INCLUDE);
    assert.ok(prompt.split('\n').includes(SUMMARY_INCLUDE));
    assert.doesNotMatch(prompt.replace(SUMMARY_INCLUDE, ''), TEMPLATE_SYNTAX);
    assert.ok(dockerfile.includes('COPY recipe.yaml prompt.md contract.yaml /opt/flok/'));
    assert.ok(dockerfile.includes('COPY --from=shared summary.md /opt/flok/'));
  });
}

test('the shared summary is plain Markdown', () => {
  const summary = readStepFile('shared/summary.md');
  assert.ok(summary.trim());
  assert.doesNotMatch(summary, TEMPLATE_SYNTAX);
});
