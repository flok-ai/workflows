// Shared by the TypeScript setup and handoff phases: errors, exit codes, retries, inputs and files.
// An error class from this file marks a safe message: only those messages reach the log.
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

// Exit code 1.
export class PhaseError extends Error {}

// Exit code 75: a GitHub call failed in a way that may pass on another try.
export class GitHubUnavailableError extends Error {}

// Exit code 78: the task must not start in the repository's current state.
export class PreconditionError extends Error {}

function exitCodeFor(error: unknown) {
  if (error instanceof GitHubUnavailableError) {
    return 75;
  }
  return error instanceof PreconditionError ? 78 : 1;
}

export function safeMessage(error: unknown) {
  // Request, file and command errors can carry URLs, tokens or response bodies.
  const safe = error instanceof PhaseError ||
    error instanceof GitHubUnavailableError ||
    error instanceof PreconditionError;
  return safe ? error.message : 'Step phase failed' + systemCode(error);
}

// A system error code such as ENOENT or ECONNREFUSED, safe to log as detail.
export function systemCode(error: unknown) {
  const code = (error as { code?: unknown } | undefined)?.code;
  return typeof code === 'string' && /^[A-Z][A-Z0-9_]*$/.test(code) ? ': ' + code : '';
}

// fetch, with a safe message when no response arrives.
export async function fetchOrFail(failure: string, url: string, options: RequestInit) {
  try {
    return await fetch(url, options);
  } catch (error) {
    throw new PhaseError(failure + systemCode((error as Error).cause));
  }
}

// Runs a phase and returns its exit code.
export async function runPhase(phase: () => Promise<void>) {
  try {
    await phase();
    return 0;
  } catch (error) {
    console.error(safeMessage(error));
    return exitCodeFor(error);
  }
}

// Calls attempt again after a transient failure, waiting 2 s and then 5 s.
export async function withRetry<T>(attempts: number, attempt: (number: number) => Promise<T>) {
  for (let number = 1; ; number += 1) {
    try {
      return await attempt(number);
    } catch (error) {
      if (!(error instanceof GitHubUnavailableError) || number >= attempts) {
        throw error;
      }
      const seconds = number === 1 ? 2 : 5;
      console.error(`GitHub request failed, retrying in ${seconds} s`);
      await sleep(seconds * 1000);
    }
  }
}

function input(name: string) {
  const value = process.env[name];
  if (!value) {
    throw new PhaseError(name + ' is not set');
  }
  return value;
}

// TASK_REPOSITORY, as the owner and name that GitHub API calls take.
export function taskRepository() {
  const [
    owner,
    repo,
    ...rest
  ] = input('TASK_REPOSITORY').split('/');
  if (!owner || !repo || rest.length > 0) {
    throw new PhaseError('Invalid task repository');
  }
  return {
    owner,
    repo,
  };
}

export function taskIssue() {
  const value = input('TASK_ISSUE');
  if (!/^[0-9]+$/.test(value)) {
    throw new PhaseError('Invalid task issue number');
  }
  return Number(value);
}

// The number in TASK_PR_URL, which must be a pull request of the task repository.
export function taskPullRequest({ owner, repo }: {
  owner: string;
  repo: string;
}) {
  const url = input('TASK_PR_URL');
  const prefix = `https://github.com/${owner}/${repo}/pull/`.toLowerCase();
  const number = url.slice(prefix.length);
  if (!url.toLowerCase().startsWith(prefix) || !/^[0-9]+$/.test(number)) {
    throw new PhaseError('Expected a pull request URL of the task repository');
  }
  return Number(number);
}

export function readWorkspaceFile(workspace: string, name: string) {
  return readFile(join(workspace, name), 'utf8');
}

export function writeWorkspaceFile(workspace: string, name: string, contents: string | Buffer) {
  return writeFile(join(workspace, name), contents);
}
