import { readFile, writeFile } from 'node:fs/promises';

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

async function main() {
  const {
    WORKFLOW_TYPE,
    TASK_REPOSITORY,
    TASK_ISSUE,
    GOOSE_MODEL,
  } = process.env;
  if (!WORKFLOW_TYPE || !TASK_REPOSITORY || !GOOSE_MODEL) {
    fail('WORKFLOW_TYPE, TASK_REPOSITORY and GOOSE_MODEL are required');
  }
  const issue = Number(TASK_ISSUE);
  if (!TASK_ISSUE || !/^\d+$/.test(TASK_ISSUE) || !Number.isSafeInteger(issue) || issue <= 0) {
    fail('TASK_ISSUE must be a positive integer');
  }

  const token = (await readFile('/var/run/secrets/platform-services/token', 'utf8')).trim();
  if (!token) {
    fail('Platform-services token is empty');
  }

  const response = await fetch('http://platform-services.platform.svc.cluster.local/api/runs', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + token,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      workflowType: WORKFLOW_TYPE,
      repository: TASK_REPOSITORY,
      issue,
      models: {
        planner: GOOSE_MODEL,
        coder: GOOSE_MODEL,
      },
    }),
    redirect: 'error',
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    fail('Run registration returned HTTP ' + response.status);
  }

  const run: unknown = await response.json();
  if (
    typeof run !== 'object' || run === null ||
    !('runId' in run) || typeof run.runId !== 'string' || !run.runId
  ) {
    fail('Invalid run registration response');
  }
  await writeFile('/tmp/foreman-run-id', run.runId, { mode: 0o600 });
  console.log(run.runId);
}

// Request, response and file errors can carry details. Never log their causes.
main().catch(() => fail('Foreman failed'));
