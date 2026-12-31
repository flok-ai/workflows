import { PlanError } from './plans.ts';

export class PhaseError extends Error {
  exitCode: number;

  constructor(message: string, exitCode = 1) {
    super(message);
    this.exitCode = exitCode;
  }
}

export async function runPhase(action: () => Promise<void>, fallback: string) {
  try {
    await action();
  } catch (error) {
    const safe = error instanceof PhaseError || error instanceof PlanError;
    console.error(safe ? error.message : fallback);
    process.exitCode = error instanceof PhaseError ? error.exitCode : 1;
  }
}
