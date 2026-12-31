// Downloads the run's single uploaded plan and verifies its size and SHA-256.
import { createHash } from 'node:crypto';
import { platformRequest } from './artifacts.ts';
import { fetchOrFail, PhaseError, runPhase, writeWorkspaceFile } from './phase.ts';

const timeout = 60_000;

async function platformJson(path: string) {
  const response = await platformRequest(path, 'GET', undefined, timeout);
  if (!response.ok) {
    throw new PhaseError('Plan lookup returned HTTP ' + response.status);
  }
  return response.json();
}

type Artifact = {
  id: string;
  name: string;
  state: string;
  sizeBytes: number;
  sha256: string;
};

export async function downloadPlan({ workspace }: { workspace: string }) {
  const { artifacts } = await platformJson('/artifacts');
  const plans = (artifacts as Artifact[]).filter((artifact) => artifact.name === 'plan' && artifact.state === 'uploaded');
  if (plans.length !== 1) {
    throw new PhaseError('Expected one uploaded plan');
  }
  const [
    {
      id, sizeBytes, sha256,
    },
  ] = plans;
  const { url } = await platformJson('/artifacts/' + encodeURIComponent(id) + '/sas');
  // The signed URL authorizes this request by itself: send no token, and keep it out of logs.
  const response = await fetchOrFail('Plan download failed', url, { signal: AbortSignal.timeout(timeout) });
  if (!response.ok) {
    throw new PhaseError('Plan download failed');
  }
  const plan = Buffer.from(await response.arrayBuffer());
  if (plan.byteLength !== sizeBytes || createHash('sha256').update(plan).digest('hex') !== sha256) {
    throw new PhaseError('Plan integrity check failed');
  }
  await writeWorkspaceFile(workspace, 'plan.md', plan);
  console.log('Plan downloaded and verified');
}

// The shell setup phases run this file directly.
if (import.meta.main) {
  process.exitCode = await runPhase(() => downloadPlan({ workspace: '/workspace' }));
}
