import { readFile, writeFile } from 'node:fs/promises';
import { generateTldr, TldrError } from './tldr.ts';

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

async function readIssue(repository: string, issueNumber: number) {
  let stage = 'broker configuration';
  try {
    const brokerUrl = process.env.GH_TOKEN_BROKER_URL;
    if (!brokerUrl || !/^[A-Za-z0-9-]+\/[A-Za-z0-9_.-]+$/.test(repository)) {
      throw new Error();
    }

    stage = 'broker token mount';
    const token = (await readFile('/var/run/secrets/broker/token', 'utf8')).trim();
    if (!token) {
      throw new Error();
    }

    stage = 'broker exchange';
    const exchange = await fetch(brokerUrl, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token },
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    });
    if (!exchange.ok) {
      stage += ' (HTTP ' + exchange.status + ')';
      throw new Error();
    }
    const credentials = await exchange.json();
    if (typeof credentials?.token !== 'string' || !credentials.token) {
      throw new Error();
    }

    stage = 'GitHub issue lookup';
    const response = await fetch(`https://api.github.com/repos/${repository}/issues/${issueNumber}`, {
      headers: {
        Authorization: 'Bearer ' + credentials.token,
        Accept: 'application/vnd.github+json',
      },
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      stage += ' (HTTP ' + response.status + ')';
      throw new Error();
    }
    const issue = await response.json();
    if (
      issue?.number !== issueNumber || issue.pull_request ||
      typeof issue.title !== 'string' || !issue.title.trim() ||
      (issue.body !== null && typeof issue.body !== 'string')
    ) {
      stage = 'invalid GitHub issue response';
      throw new Error();
    }

    return {
      title: issue.title as string,
      body: (issue.body ?? '') as string,
    };
  } catch (error) {
    const timeout = error instanceof Error && error.name === 'TimeoutError';
    console.warn('Issue context unavailable: ' + stage + (timeout ? ' timed out' : ' failed'));
    return undefined;
  }
}

async function issueContext(repository: string, issueNumber: number) {
  const issue = await readIssue(repository, issueNumber);
  if (!issue) {
    return undefined;
  }

  const title = issue.title.slice(0, 256).toWellFormed();
  let stage = 'gateway key mount';
  try {
    const key = (await readFile('/mnt/agent-secrets/vercel-ai-gateway-api-key', 'utf8')).trim();
    stage = 'gateway request or response';
    return {
      title,
      ...await generateTldr(issue.title, issue.body, key),
    };
  } catch (error) {
    const timeout = error instanceof Error && error.name === 'TimeoutError';
    const reason = error instanceof TldrError ? error.message : stage + (timeout ? ' timed out' : ' failed');
    console.warn('Issue TL;DR unavailable: ' + reason);
    return {
      title,
      tldr: null,
      tldrModel: null,
      tldrSourceHash: null,
    };
  }
}

async function main() {
  const {
    WORKFLOW_TYPE,
    WORKFLOWS_VERSION,
    TASK_REPOSITORY,
    TASK_ISSUE,
    PLANNER_MODEL,
    CODER_MODEL,
    REVIEWER_MODEL,
    CODER_FIX_MODEL,
    PLANNER_MAX_TURNS,
    CODER_MAX_TURNS,
    REVIEWER_MAX_TURNS,
    CODER_FIX_MAX_TURNS,
  } = process.env;
  if (!WORKFLOW_TYPE || !TASK_REPOSITORY) {
    fail('WORKFLOW_TYPE and TASK_REPOSITORY are required');
  }
  if (!PLANNER_MODEL || !CODER_MODEL || !REVIEWER_MODEL || !CODER_FIX_MODEL) {
    fail('PLANNER_MODEL, CODER_MODEL, REVIEWER_MODEL and CODER_FIX_MODEL are required');
  }
  // Same pattern as platform-services; catches an unsubstituted Argo tag before the request.
  if (!/^[a-z0-9][a-z0-9.-]*$/.test(WORKFLOW_TYPE)) {
    fail('WORKFLOW_TYPE is not a workflow type name: ' + JSON.stringify(WORKFLOW_TYPE));
  }
  const issueNumber = Number(TASK_ISSUE);
  if (!TASK_ISSUE || !/^\d+$/.test(TASK_ISSUE) || issueNumber <= 0 || issueNumber > 2_147_483_647) {
    fail('TASK_ISSUE must be a positive 32-bit integer');
  }

  if (WORKFLOWS_VERSION && !/^[0-9A-Za-z][0-9A-Za-z._+-]{0,99}$/.test(WORKFLOWS_VERSION)) {
    fail('WORKFLOWS_VERSION is not a valid Git version');
  }
  const stepTurnCaps: Record<string, number> = {};
  for (const [step, value] of Object.entries({
    planner: PLANNER_MAX_TURNS,
    coder: CODER_MAX_TURNS,
    reviewer: REVIEWER_MAX_TURNS,
    'coder-fix': CODER_FIX_MAX_TURNS,
  })) {
    if (!value) {
      continue;
    }
    const turns = Number(value);
    if (!/^\d+$/.test(value) || !Number.isSafeInteger(turns) || turns <= 0) {
      fail(step + ' turn cap must be a positive integer');
    }
    stepTurnCaps[step] = turns;
  }

  const token = (await readFile('/var/run/secrets/platform-services/token', 'utf8')).trim();
  if (!token) {
    fail('Platform-services token is empty');
  }

  const issue = await issueContext(TASK_REPOSITORY, issueNumber);
  const response = await fetch('http://platform-services.platform.svc.cluster.local/api/runs', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + token,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      workflowType: WORKFLOW_TYPE,
      repository: TASK_REPOSITORY,
      issueNumber,
      issue,
      workflowsVersion: WORKFLOWS_VERSION || undefined,
      stepTurnCaps: Object.keys(stepTurnCaps).length ? stepTurnCaps : undefined,
      // Optional run summary. Cost uses the pod annotation flok-ai.com/model.
      stepModels: {
        planner: PLANNER_MODEL,
        coder: CODER_MODEL,
        reviewer: REVIEWER_MODEL,
        'coder-fix': CODER_FIX_MODEL,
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
