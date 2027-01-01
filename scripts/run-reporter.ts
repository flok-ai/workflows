import { readFile } from 'node:fs/promises';
import { fetchGitHubContext, GitHubLookupError } from './github-context.ts';
import { platformRequestFailure } from './platform-request-error.ts';
import { summarizeContext } from './tldr.ts';

const pullRequestUrl = /^https:\/\/github\.com\/([A-Za-z0-9-]+\/[A-Za-z0-9_.-]+)\/pull\/([1-9][0-9]*)$/;

async function readPullRequestContext(
  repository: string,
  number: string,
  brokerUrl: string | undefined,
) {
  try {
    // Share one deadline across the broker, GitHub and gateway to leave time for reporting.
    const signal = AbortSignal.timeout(20_000);
    const pr = await fetchGitHubContext(
      repository + '/pulls/' + number, brokerUrl, 'GitHub pull request lookup', signal,
    );
    if (String(pr?.number) !== number || typeof pr.title !== 'string' || !pr.title.trim()) {
      throw new GitHubLookupError('invalid GitHub pull request title or number');
    }
    return {
      title: pr.title.slice(0, 256).toWellFormed(),
      ...await summarizeContext(
        pr.title, pr.body, 'Pull request', signal,
      ),
    };
  } catch (error) {
    const reason = error instanceof GitHubLookupError ? error.message : 'GitHub pull request lookup failed';
    console.warn('Pull request context unavailable: ' + reason);
    return undefined;
  }
}

function parseFailures(value = '') {
  if (!value.trim()) {
    return [];
  }

  let failures = JSON.parse(value);
  // Argo 4.1.6 quotes the serialized list for parameter substitution.
  if (typeof failures === 'string') {
    failures = JSON.parse(failures);
  }
  // Argo serializes a nil failure slice as JSON null.
  if (failures === null) {
    return [];
  }
  if (!Array.isArray(failures)) {
    throw new Error('Invalid workflow failures');
  }

  return failures.slice(0, 50).map((failure) => {
    const {
      displayName,
      templateName,
      phase,
      message,
      podName,
      finishedAt,
    } = failure;
    const fields = [
      displayName,
      templateName,
      phase,
      message,
      podName,
    ];
    const hasValidTimestamp = finishedAt === null ||
      (typeof finishedAt === 'string' && Number.isFinite(Date.parse(finishedAt)));
    if (!fields.every(field => typeof field === 'string') || !hasValidTimestamp) {
      throw new Error('Invalid workflow failure');
    }
    return {
      displayName,
      templateName,
      phase,
      message: message.slice(0, 2000),
      podName,
      finishedAt,
    };
  });
}

export async function reportRun(env: NodeJS.ProcessEnv) {
  const {
    WORKFLOW_STATUS: status,
    WORKFLOW_DURATION: duration,
    WORKFLOW_FAILURES: failures,
    PR_URL,
    GH_TOKEN_BROKER_URL,
  } = env;

  let body;
  let match;
  try {
    if (status !== 'Succeeded' && status !== 'Failed' && status !== 'Error') {
      throw new Error('Invalid workflow status');
    }
    const durationSeconds = Number(duration);
    if (!duration?.trim() || !Number.isFinite(durationSeconds) || durationSeconds < 0 || durationSeconds > 999999999.9) {
      throw new Error('Invalid workflow duration');
    }
    const url = PR_URL?.trim();
    const prUrl = !url || /^\{\{[\s\S]*\}\}$/.test(url) ? null : url;
    match = prUrl === null ? null : pullRequestUrl.exec(prUrl);
    if (prUrl !== null && !match) {
      throw new Error('Invalid PR URL');
    }
    body = {
      status,
      durationSeconds,
      prUrl,
      failures: parseFailures(failures),
    };
  } catch {
    console.error('Invalid workflow report inputs');
    return 1;
  }

  try {
    const token = (await readFile('/var/run/secrets/platform-services/token', 'utf8')).trim();
    if (!token) {
      throw new Error('Empty platform-services token');
    }
    const pullRequest = match ? await readPullRequestContext(
      match[1], match[2], GH_TOKEN_BROKER_URL,
    ) : undefined;
    const response = await fetch('http://platform-services.platform.svc.cluster.local/api/runs/report', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        ...body,
        pullRequest,
      }),
      redirect: 'error',
      signal: AbortSignal.timeout(30_000),
    });
    if (response.status === 200) {
      console.log('Run report recorded');
      return 0;
    }
    if (response.status === 409) {
      console.log('Run already reported');
      return 0;
    }
    console.error('Run report returned HTTP ' + response.status);
  } catch (error) {
    console.error(platformRequestFailure('Run report', error));
  }
  return 1;
}

if (import.meta.main) {
  process.exitCode = await reportRun(process.env);
}
