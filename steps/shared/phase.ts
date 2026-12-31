// Shared by the TypeScript setup and handoff phases: errors, exit codes, inputs and files.
// An error class from this file marks a safe message: only those messages reach the log.
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export class PhaseError extends Error {}

// Runs a phase and returns its exit code.
export async function runPhase(phase: () => Promise<void>) {
  try {
    await phase();
    return 0;
  } catch (error) {
    // Request, file and command errors can carry URLs, tokens or response bodies.
    console.error(error instanceof PhaseError ? error.message : 'Step phase failed');
    return 1;
  }
}

export function readWorkspaceFile(workspace: string, name: string) {
  return readFile(join(workspace, name), 'utf8');
}

export function writeWorkspaceFile(workspace: string, name: string, contents: string | Buffer) {
  return writeFile(join(workspace, name), contents);
}
