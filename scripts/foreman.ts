import { readFile, writeFile } from 'node:fs/promises';
import { ForemanConfigError, readForemanConfig } from './foreman-config.ts';
import { readIssueContext } from './foreman-issue-context.ts';

class ForemanRegistrationError extends Error {}

async function registerRun(
  config: ReturnType<typeof readForemanConfig>,
  issue: Awaited<ReturnType<typeof readIssueContext>>,
  token: string,
) {
  const response = await fetch('http://platform-services.platform.svc.cluster.local/api/runs', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + token,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      ...config,
      issue,
    }),
    redirect: 'error',
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    throw new ForemanRegistrationError('Run registration returned HTTP ' + response.status);
  }

  const run: unknown = await response.json();
  if (!run || typeof run !== 'object' || !('runId' in run)) {
    throw new ForemanRegistrationError('Invalid run registration response');
  }
  const { runId } = run;
  if (typeof runId !== 'string' || !runId) {
    throw new ForemanRegistrationError('Invalid run registration response');
  }
  return runId;
}

async function main() {
  const config = readForemanConfig(process.env);
  const token = (await readFile('/var/run/secrets/platform-services/token', 'utf8')).trim();
  if (!token) {
    throw new ForemanRegistrationError('Platform-services token is empty');
  }
  const issue = await readIssueContext(config.repository, config.issueNumber);
  const runId = await registerRun(config, issue, token);
  await writeFile('/tmp/foreman-run-id', runId, { mode: 0o600 });
  console.log(runId);
}

// Request, response and file errors can carry details. Never log their causes.
main().catch((error) => {
  const safeError = error instanceof ForemanConfigError || error instanceof ForemanRegistrationError;
  console.error(safeError ? error.message : 'Foreman failed');
  process.exit(1);
});
