import { readFile, writeFile } from 'node:fs/promises';
import timers from 'node:timers/promises';
import { ForemanConfigError, readForemanConfig } from './foreman-config.ts';
import { readIssueContext } from './foreman-issue-context.ts';
import { platformErrorCode, platformRequestFailure } from './platform-request-error.ts';

class ForemanRegistrationError extends Error {}

const retryDelays = [
  5_000,
  10_000,
  20_000,
  40_000,
];

// These failures occur before the POST can reach platform-services.
const retryableCodes = new Set([
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'UND_ERR_CONNECT_TIMEOUT',
]);

async function requestRegistration(body: string, token: string) {
  // Leave up to 40 seconds for issue context and time for pod startup and outputs
  // within the foreman step's 180-second deadline.
  const deadline = AbortSignal.timeout(120_000);
  for (let attempt = 0; ; attempt++) {
    try {
      if (attempt > 0) {
        await timers.setTimeout(
          retryDelays[attempt - 1], undefined, { signal: deadline },
        );
      }
      return await fetch('http://platform-services.platform.svc.cluster.local/api/runs', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json',
        },
        body,
        redirect: 'error',
        signal: AbortSignal.any([deadline, AbortSignal.timeout(30_000)]),
      });
    } catch (error) {
      const code = platformErrorCode(error);
      const delay = retryDelays[attempt];
      if (deadline.aborted || !delay || !code || !retryableCodes.has(code)) {
        throw new ForemanRegistrationError(platformRequestFailure('Run registration', deadline.aborted ? deadline.reason : error));
      }
      console.warn('Retrying run registration in ' + delay / 1_000 + ' s: ' + code);
    }
  }
}

async function registerRun(
  config: ReturnType<typeof readForemanConfig>,
  issue: Awaited<ReturnType<typeof readIssueContext>>,
  token: string,
) {
  const response = await requestRegistration(JSON.stringify({
    ...config,
    issue,
  }), token);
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

export async function runForeman() {
  try {
    const config = readForemanConfig(process.env);
    const token = (await readFile('/var/run/secrets/platform-services/token', 'utf8')).trim();
    if (!token) {
      throw new ForemanRegistrationError('Platform-services token is empty');
    }
    const issue = await readIssueContext(config.repository, config.issueNumber);
    const runId = await registerRun(
      config, issue, token,
    );
    await writeFile(
      '/tmp/foreman-run-id', runId, { mode: 0o600 },
    );
    console.log(runId);
    return 0;
  } catch (error) {
    // Request, response and file errors can carry details. Never log their causes.
    const safeError = error instanceof ForemanConfigError || error instanceof ForemanRegistrationError;
    console.error(safeError ? error.message : 'Foreman failed');
    return 1;
  }
}

if (import.meta.main) {
  process.exitCode = await runForeman();
}
