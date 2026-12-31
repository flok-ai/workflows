import * as flok from './index.ts';
import { platformServices } from './platform-services.ts';
import { runPhase } from './run-phase.ts';

if (import.meta.main) {
  await runPhase(async () => {
    await flok.downloadPlan(platformServices, '/workspace/plan.md');
    console.log('Plan downloaded and verified');
  }, 'Plan download failed');
}
