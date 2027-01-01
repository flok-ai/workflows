import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { reportStep } from './report-step.ts';
import { PhaseError, runPhase } from './run-phase.ts';

export async function postStep(
  workspace: string,
  exitCode: number,
  role?: string,
) {
  const startedAt = await readFile(join(workspace, '.step-started-at'), 'utf8').catch(() => '');
  if (!Number.isFinite(Date.parse(startedAt.trim()))) {
    throw new PhaseError('Step start timestamp unavailable');
  }
  if (!Number.isInteger(exitCode) || exitCode < 0 || exitCode > 255) {
    throw new PhaseError('Invalid phase exit code');
  }
  await reportStep(
    startedAt.trim(), exitCode, role,
  );
}

if (import.meta.main) {
  await runPhase(() => postStep(
    '/workspace', Number(process.argv[2] || '0'), process.argv[3],
  ), 'Step post failed');
}
