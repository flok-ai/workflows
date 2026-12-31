// Planner handoff: registers, uploads and confirms the plan before marking it delivered.
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { uploadArtifact } from '../../shared/artifacts.ts';
import { PhaseError, runPhase, writeWorkspaceFile } from '../../shared/phase.ts';

const maxPlanBytes = 1_000_000;

export async function handoff({ workspace }: { workspace: string }) {
  const { size } = await stat(join(workspace, 'plan.md'));
  if (size === 0 || size > maxPlanBytes) {
    throw new PhaseError('Plan must be 1 to 1000000 bytes');
  }
  const confirmed = await uploadArtifact({
    name: 'plan',
    contentType: 'text/markdown',
    bytes: await readFile(join(workspace, 'plan.md')),
    timeout: 60_000,
  });
  const { state } = await confirmed.json();
  if (state !== 'uploaded') {
    throw new PhaseError('Plan upload was not confirmed');
  }
  console.log('Plan uploaded and reported');
  await writeWorkspaceFile(workspace, '.plan-uploaded', '');
}

if (import.meta.main) {
  process.exitCode = await runPhase(() => handoff({ workspace: '/workspace' }));
}
