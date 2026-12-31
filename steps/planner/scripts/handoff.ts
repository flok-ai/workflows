import { writeFile } from 'node:fs/promises';
import * as flok from '../../shared/index.ts';
import { platformServices } from '../../shared/platform-services.ts';
import { runPhase } from '../../shared/run-phase.ts';

if (import.meta.main) {
  await runPhase(async () => {
    await flok.uploadPlan(platformServices, '/workspace/plan.md');
    await writeFile('/workspace/.plan-uploaded', '');
    console.log('Plan uploaded and reported');
  }, 'Plan handoff failed');
}
