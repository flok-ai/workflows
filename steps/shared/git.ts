// Git and gh commands for setup and handoff. Commands that reach GitHub get a timeout and,
// where a repeat is safe, a retry. Their output never reaches the log: Git and gh can
// include credential URLs or API response bodies.
import { spawn } from 'node:child_process';
import { mkdir, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { GitHubUnavailableError, PhaseError, withRetry } from './phase.ts';

const cloneTimeout = 180_000;
const gitTimeout = 60_000;

const httpError = String.raw`(?:HTTP (?:error: )?|requested URL returned error: )`;
const clientStatus = new RegExp(httpError + String.raw`(4\d\d)(?!\d)`, 'i');
const serverStatus = new RegExp(httpError + String.raw`5\d\d(?!\d)`, 'i');
const transientFailures = [
  /timed out|context deadline exceeded|connection (refused|reset)|couldn.t connect to server/i,
  /(^|[\s:])timeout([\s:)]|$)/im,
  /could not resolve host|no such host|temporary failure in name resolution|error connecting to /i,
  serverStatus,
];

// Runs a command in its own process group, so a timeout also ends the processes it started.
function run(command: string, args: string[], cwd: string | undefined, timeout: number) {
  const child = spawn(command, args, {
    cwd,
    env: {
      ...process.env,
      LC_ALL: 'C',
      GH_PROMPT_DISABLED: '1',
      GIT_TERMINAL_PROMPT: '0',
    },
    stdio: [
      'ignore',
      'pipe',
      'pipe',
    ],
    detached: true,
  });
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8').on('data', (data) => {
    stdout += data;
  });
  child.stderr.setEncoding('utf8').on('data', (data) => {
    stderr += data;
  });

  let timedOut = false;
  let kill: NodeJS.Timeout | undefined;
  const stop = (signal: NodeJS.Signals) => {
    try {
      process.kill(-child.pid!, signal);
    } catch {
      // The process group has already ended.
    }
  };
  const expiry = setTimeout(() => {
    timedOut = true;
    stop('SIGTERM');
    kill = setTimeout(() => stop('SIGKILL'), 1000);
  }, timeout);

  return new Promise<{
    status: number | null;
    stdout: string;
    stderr: string;
    timedOut: boolean;
  }>((resolve, reject) => {
    child.on('error', reject);
    child.on('close', (status) => {
      clearTimeout(expiry);
      clearTimeout(kill);
      resolve({
        status,
        stdout,
        stderr,
        timedOut,
      });
    });
  });
}

// One attempt of a command that reaches GitHub. Returns stdout.
export async function remoteCommand(command: 'git' | 'gh', args: string[], {
  cwd,
  timeout = gitTimeout,
}: {
  cwd?: string;
  timeout?: number;
} = {}) {
  const {
    status, stdout, stderr, timedOut,
  } = await run(command, args, cwd, timeout);
  if (status === 0) {
    return stdout;
  }
  if (timedOut) {
    throw new GitHubUnavailableError('GitHub temporarily unavailable');
  }
  // A client status takes precedence over transport words in the response.
  const client = clientStatus.exec(stderr)?.[1];
  if (client && client !== '408') {
    throw new PhaseError('GitHub request returned HTTP ' + client);
  }
  if (client === '408' || transientFailures.some((pattern) => pattern.test(stderr))) {
    throw new GitHubUnavailableError('GitHub temporarily unavailable');
  }
  throw new PhaseError('GitHub request failed');
}

// Output of a Git command on the local checkout.
export async function localGit(cwd: string, ...args: string[]) {
  const { status, stdout } = await run('git', args, cwd, gitTimeout);
  if (status !== 0) {
    throw new PhaseError('Git command failed: ' + args[0]);
  }
  return stdout.trim();
}

export async function isAncestor(cwd: string, ancestor: string, descendant: string) {
  const { status } = await run('git', [
    'merge-base',
    '--is-ancestor',
    ancestor,
    descendant,
  ], cwd, gitTimeout);
  return status === 0;
}

// Clones main into an empty folder. A retry clears the partial clone, so the folder must
// be empty to start with. The folder itself stays: planner's is a volume mount.
export async function cloneRepository({ owner, repo }: {
  owner: string;
  repo: string;
}, destination: string) {
  await mkdir(destination, { recursive: true });
  if ((await readdir(destination)).length > 0) {
    throw new PhaseError('GitHub clone destination is not empty');
  }
  await withRetry(2, async (number) => {
    if (number > 1) {
      for (const entry of await readdir(destination)) {
        await rm(join(destination, entry), {
          recursive: true,
          force: true,
        });
      }
    }
    await remoteCommand('gh', [
      'repo',
      'clone',
      `${owner}/${repo}`,
      destination,
      '--',
      '--branch',
      'main',
    ], { timeout: cloneTimeout });
  });
}

export async function checkoutPullRequest(cwd: string, url: string) {
  await withRetry(3, () => remoteCommand('gh', [
    'pr',
    'checkout',
    url,
  ], { cwd }));
}
