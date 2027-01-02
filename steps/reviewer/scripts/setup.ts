import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { defaultReadPolicy, githubClient, isGitCommitSha, pullNumber, repositoryParts } from '../../shared/github.ts';
import * as flok from '../../shared/index.ts';
import { platformServices } from '../../shared/platform-services.ts';
import { PhaseError, runPhase } from '../../shared/run-phase.ts';
import { prepareWorkspace } from '../../shared/workspace.ts';
import {
  DIFF_FILE,
  PR_SNAPSHOT_FILE,
} from './workspace-files.ts';

type Task = {
  workspace: string;
  repository: string;
  issue: string;
  prUrl: string;
};

type GitHubClient = ReturnType<typeof githubClient>;
type Repo = ReturnType<typeof repositoryParts>;

type PullRequestSnapshot = {
  number: number;
  baseRefOid: string;
  headRefOid: string;
};

type PullRequestResponse = Awaited<ReturnType<GitHubClient['getPullRequest']>>['data'];

function toPullRequestSnapshot(pr: PullRequestResponse, expectedNumber: number): PullRequestSnapshot {
  const baseRefOid = pr.base?.sha;
  const headRefOid = pr.head?.sha;
  if (pr.number !== expectedNumber || !isGitCommitSha(baseRefOid) || !isGitCommitSha(headRefOid)) {
    throw new PhaseError('GitHub returned incomplete pull request metadata');
  }
  return {
    number: pr.number,
    baseRefOid,
    headRefOid,
  };
}

async function fetchPullRequestSnapshot(
  client: GitHubClient,
  repo: Repo,
  pull_number: number,
) {
  const { data: pr } = await client.getPullRequest({
    ...repo,
    pull_number,
  }, defaultReadPolicy);
  return toPullRequestSnapshot(pr, pull_number);
}

async function fetchDiffBetweenCommits(
  client: GitHubClient,
  repo: Repo,
  baseRefOid: string,
  headRefOid: string,
) {
  const { data: diff } = await client.compareCommits({
    ...repo,
    base: baseRefOid,
    head: headRefOid,
  }, defaultReadPolicy);
  if (typeof diff !== 'string') {
    throw new PhaseError('GitHub did not return a diff');
  }
  return diff;
}

export async function reviewerSetup(
  {
    workspace,
    repository,
    issue,
    prUrl,
  }: Task,
  client: GitHubClient,
  planService: Parameters<typeof flok.downloadPlan>[0] = platformServices,
) {
  const repo        = repositoryParts(repository);
  const pull_number = pullNumber(repository, prUrl);
  const snapshot    = await fetchPullRequestSnapshot(
    client, repo, pull_number,
  );
  await writeFile(join(workspace, PR_SNAPSHOT_FILE), JSON.stringify(snapshot) + '\n');

  await prepareWorkspace({
    workspace,
    repository,
    issue,
    client,
    planService,
    checkout: { commit: snapshot.headRefOid },
    installDependencies: true,
  });

  // Compare the captured commits so a push during setup cannot change the diff.
  const diff = await fetchDiffBetweenCommits(
    client, repo, snapshot.baseRefOid, snapshot.headRefOid,
  );
  await writeFile(join(workspace, DIFF_FILE), diff);
}

if (import.meta.main) {
  await runPhase(() => reviewerSetup({
    workspace: '/workspace',
    repository: process.env.TASK_REPOSITORY ?? '',
    issue: process.env.TASK_ISSUE ?? '',
    prUrl: process.env.TASK_PR_URL ?? '',
  }, githubClient()), 'Reviewer setup failed');
}
