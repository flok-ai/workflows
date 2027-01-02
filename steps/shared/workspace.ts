import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cloneRepository, githubCommand, localGit } from './github-command.ts';
import { defaultReadPolicy, githubRetry, isGitCommitSha, isTransientGitHubError } from './github.ts';
import type { githubClient, Wait } from './github.ts';
import type { GitHubRequestPolicy } from './github-client.ts';
import { downloadPlan } from './index.ts';
import { writeIssue } from './issue.ts';
import { PhaseError } from './run-phase.ts';

const PLAN_FILE            = 'plan.md';
const ISSUE_FILE           = 'issue.json';
const REPOSITORY_DIRECTORY = 'repository';

const DEPENDENCIES_LOG    = 'dependencies.log';
const NPM_INSTALL_TIMEOUT = '300s';
const TIMEOUT_SENT_TERM   = /^timeout: sending signal TERM to command /m;

const clonePolicy = {
  timeoutMs: 180_000,
  retryDelaysMs: [2_000],
  shouldRetry: isTransientGitHubError,
};
const PR_CHECKOUT_RETRY_DELAYS_MS = [2_000, 5_000] as const;

type WorkspaceOptions = {
  workspace: string;
  repository: string;
  issue: string;
  client: ReturnType<typeof githubClient>;
  planService?: Parameters<typeof downloadPlan>[0];
  checkout?: { branch: string } | { prUrl: string } | { commit: string };
  installDependencies?: boolean;
  readPolicy?: GitHubRequestPolicy;
  wait?: Wait;
};

async function runNpmInstall(destination: string, args: string[]) {
  const directory = await mkdtemp(join(tmpdir(), 'flok-npm-'));
  const outputPath = join(directory, 'npm.log');
  try {
    // A background lifecycle process can keep a pipe open after npm exits.
    // Send both npm streams to the file and leave timeout diagnostics on stderr.
    const result = spawnSync(
      'sh', [
        '-c',
        `output=$1
        shift
        duration=$1
        shift
        exec timeout --verbose --kill-after=1s "$duration" \
          sh -c 'exec npm "$@" 2>&1' npm-install "$@" > "$output"`,
        'install-dependencies',
        outputPath,
        NPM_INSTALL_TIMEOUT,
        ...args,
      ], {
        cwd: destination,
        encoding: 'utf8',
        env: {
          ...process.env,
          LC_ALL: 'C',
          npm_config_cache: '/tmp/npm-cache',
        },
      },
    );
    const output = spawnSync(
      'tail', [
        '-c',
        '65536',
        outputPath,
      ], { encoding: 'utf8' },
    ).stdout ?? '';
    const tailLines = output.endsWith('\n') ? 201 : 200;
    return {
      result,
      output: output.split('\n').slice(-tailLines).join('\n'),
    };
  } finally {
    await rm(directory, {
      recursive: true,
      force: true,
    });
  }
}

async function installNpmDependencies(workspace: string, destination: string) {
  if (
    !existsSync(join(destination, 'package.json')) ||
    existsSync(join(destination, 'pnpm-lock.yaml')) ||
    existsSync(join(destination, 'yarn.lock'))
  ) {
    return;
  }

  const hasNpmLockfile = existsSync(join(destination, 'package-lock.json')) ||
    existsSync(join(destination, 'npm-shrinkwrap.json'));
  const args = hasNpmLockfile ? ['ci', '--include=dev'] : [
    'install',
    '--include=dev',
    '--no-package-lock',
  ];
  const { result, output } = await runNpmInstall(destination, args);
  const status = result.status;
  const timedOut = (status === 124 || status === 137) && TIMEOUT_SENT_TERM.test(result.stderr ?? '');
  let outcome = 'succeeded (exit 0)';
  if (timedOut) {
    outcome = 'timed out after ' + NPM_INSTALL_TIMEOUT;
  } else if (status !== 0) {
    outcome = status === null ? 'could not run npm' : 'npm exited ' + status;
  }

  const log = `Command: npm ${args.join(' ')}\nResult: ${outcome}\n\n`;
  await writeFile(join(workspace, DEPENDENCIES_LOG), log + output);
  if (status !== 0) {
    console.warn('Dependency install failed: ' + outcome);
  }
}

async function prepareFromGitHub(operation: string, action: () => Promise<unknown>) {
  try {
    await action();
  } catch (error) {
    if (error instanceof PhaseError) {
      throw new PhaseError(operation + ': ' + error.message, isTransientGitHubError(error) ? 75 : 1);
    }
    throw new PhaseError(operation);
  }
}

async function checkoutCommit(
  destination: string, commit: string, wait?: Wait,
) {
  try {
    localGit(destination, [
      'cat-file',
      '-e',
      commit + '^{commit}',
    ]);
  } catch (error) {
    if (!(error instanceof PhaseError)) {
      throw error;
    }
    await prepareFromGitHub('Commit fetch failed', () => githubRetry(
      () => githubCommand(
        'git', [
          'fetch',
          'origin',
          commit,
        ], destination,
      ), wait, clonePolicy.retryDelaysMs, clonePolicy.shouldRetry,
    ));
  }
  try {
    localGit(destination, [
      'checkout',
      '--detach',
      commit,
    ]);
  } catch {
    throw new PhaseError('Commit checkout failed: could not check out ' + commit.slice(0, 7));
  }
}

export async function prepareWorkspace({
  workspace,
  repository,
  issue,
  client,
  planService,
  checkout,
  installDependencies = false,
  readPolicy = defaultReadPolicy,
  wait,
}: WorkspaceOptions) {
  if (planService) {
    await downloadPlan(planService, join(workspace, PLAN_FILE));
    console.log('Plan downloaded and verified');
  }
  await prepareFromGitHub('Issue lookup failed', () => writeIssue(
    client, repository, issue, join(workspace, ISSUE_FILE), readPolicy,
  ));
  if (!checkout) {
    return;
  }
  if ('commit' in checkout && !isGitCommitSha(checkout.commit)) {
    throw new PhaseError('Invalid checkout commit SHA');
  }

  const destination = join(workspace, REPOSITORY_DIRECTORY);
  const cloneArgs = 'branch' in checkout ? [
    '--',
    '--branch',
    checkout.branch,
  ] : [];
  await prepareFromGitHub('Repository clone failed', () => cloneRepository(
    repository, destination, cloneArgs, wait, clonePolicy,
  ));

  if ('prUrl' in checkout) {
    await prepareFromGitHub('Pull request checkout failed', () => githubRetry(
      () => githubCommand(
        'gh', [
          'pr',
          'checkout',
          checkout.prUrl,
        ], destination,
      ), wait, PR_CHECKOUT_RETRY_DELAYS_MS,
    ));
  }
  if ('commit' in checkout) {
    await checkoutCommit(
      destination, checkout.commit, wait,
    );
  }
  if (installDependencies) {
    await installNpmDependencies(workspace, destination);
  }
}
