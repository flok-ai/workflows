# Error naming

How errors and log messages are named in `scripts/` and `steps/`. Follow these patterns; don't introduce a new format.

Terms:

- **Safe message**: a message the code wrote itself, with no request, response, file or credential content in it. Only safe messages reach the log.
- **Detail**: the part of a message after a colon that says why something failed.
- **Report field**: a value sent to platform-services in a report body, not written to the log.

## Typed error classes mark safe messages

- Name: `<Area><What>Error extends Error`, with no body.
- Area:
  - In a step's own code: the step, as in `ForemanConfigError`.
  - In a module that several steps share: what the module is about, matching its file name, as in `TldrError` (`tldr.ts`) or `GitHubLookupError` (`github-context.ts`). Don't add a `Shared` prefix: the file already says that.
  - `<What>` can be left out when the area says enough, as in `TldrError`.
- Throw one only with a message the code wrote itself.
- The `catch` that logs checks `instanceof` and logs `error.message` only for these classes. Anything else gets a generic line.

| Class | File | Used by | Logged line for other errors |
| --- | --- | --- | --- |
| `ForemanConfigError` | `scripts/foreman-config.ts` | foreman | `Foreman failed` (`scripts/foreman.ts`) |
| `ForemanRegistrationError` | `scripts/foreman.ts` | foreman | `Foreman failed` |
| `GitHubLookupError` | `scripts/github-context.ts` | foreman, run-reporter | `Issue context unavailable: GitHub issue lookup failed` (`scripts/foreman-issue-context.ts`), `Pull request context unavailable: GitHub pull request lookup failed` (`scripts/run-reporter.ts`) |
| `TldrError` | `scripts/tldr.ts` | foreman (issue TL;DR), run-reporter (pull request TL;DR) | `Issue TL;DR unavailable: gateway request or response failed` or `… timed out`, with `Pull request` instead of `Issue` in run-reporter |

`GitHubLookupError` and `TldrError` failures are warnings: the step logs them and carries on without that context.

Exception: `parseAssessment` in `steps/shared/report-step.ts` throws plain `Error` with fixed text, and the caller right below it logs that message. Nothing else can throw there.

## Never log a message or `cause` from other errors

- `fetch`, file and child-process errors can carry URLs, headers, tokens or response bodies.
- Use a fixed fallback when the error has no safe message or validated code. In [foreman](../scripts/foreman.ts), the catch returns status 1 and the entry point sets `process.exitCode`.

```ts
export async function runForeman() {
  try {
    // Register the run and write its ID.
    return 0;
  } catch (error) {
    // Request, response and file errors can carry details. Never log their causes.
    const safeError = error instanceof ForemanConfigError || error instanceof ForemanRegistrationError;
    console.error(safeError ? error.message : 'Foreman failed');
    return 1;
  }
}

if (import.meta.main) {
  process.exitCode = await runForeman();
}
```

## Messages name the operation

- Short sentence, sentence case, no trailing period.
- Start with the operation, then what happened:
  - `Run registration returned HTTP 503` (`scripts/foreman.ts`)
  - `Run report recorded`, `Run report failed` (`scripts/run-reporter.ts`)
  - `Step report recorded`, `Transcript upload failed` (`steps/shared/report-step.ts`)
- A response with a bad status: `<operation> returned HTTP <status>`.
- No response: `<operation> failed`, or `<operation> timed out` when the error's `name` is `TimeoutError` (`scripts/github-context.ts`, `scripts/tldr.ts`).

Good and bad:

- Good: `Run report returned HTTP 500`
- Bad: `Error: fetch failed` (Node's message, not ours, and it doesn't say which request)
- Bad: `Run report failed: ` + `error.message` (can leak a URL or body)

## Detail goes after a colon

- `<message>: <detail>`
- Detail starts lower case unless it starts with an identifier.
- Examples:
  - `Pull request context unavailable: <reason>` (`scripts/run-reporter.ts`)
  - `Issue context unavailable: <reason>` (`scripts/foreman-issue-context.ts`)
  - `Assessment omitted: file missing or unreadable` (`steps/shared/report-step.ts`)
  - `Precondition failed: task branch already exists: <branches>` (`steps/planner/scripts/setup.ts`)
- `GitHubLookupError` and `TldrError` messages are written as detail, lower case, for example `gateway returned HTTP 502`.

## System error codes as detail

- Foreman and run-reporter use [the shared formatter](../scripts/platform-request-error.ts) to log Node or Undici codes such as `ECONNREFUSED`, `ENOTFOUND` and `UND_ERR_CONNECT_TIMEOUT`.
- Read the code from `error.cause.code`. It must start with an uppercase letter and contain only uppercase letters, digits and underscores. Otherwise log the message without detail.
- Connection failures produce lines such as `Run registration failed: ECONNREFUSED` and `Run report failed: ECONNREFUSED`. A `TimeoutError` produces `Run registration timed out` or `Run report timed out`.

## snake_case values are report fields

- snake_case values go to platform-services in report bodies. They are not log text.
- Stop signals in `steps/shared/report-step.ts`, sent as `stopSignal`:
  - `turn_limit_reached`
  - `context_exceeded`
  - `auth_failed`
  - `credits_exhausted`
- Steps report the raw `exitCode`. This repository defines no outcome names such as `precondition_failed`.

## Agent step phases

Setup and handoff are TypeScript. The error classes are in `steps/shared/phase.ts`, and `runPhase` there logs the message and returns the exit code.

| Class | Exit code | Meaning |
| --- | --- | --- |
| `PhaseError` | `1` | general failure |
| `GitHubUnavailableError` | `75` | a GitHub call failed in a way that may pass on another try |
| `PreconditionError` | `78` | the task must not start in the repository's current state |

- These classes are named for the meaning of the exit code, not for one area.
- Other errors log `Step phase failed`, with the system error code as detail when there is one, for example `Step phase failed: ENOENT`.
- GitHub calls log fixed retry and failure messages. They include the numeric HTTP status for permanent client errors. Command output and response bodies never reach the log.
- Planner setup also writes its reason to `/workspace/.setup-reason`, which `steps/shared/entrypoint.sh` prints in the main container's log.
- The entrypoint and `work` scripts are shell. Their messages go to stderr as one sentence, in the same style.
- Exit codes: see [Exit codes](#exit-codes).

## Exit codes

A step's exit code is the only outcome Argo and the step report carry. platform-services derives outcome names from it, for example `precondition_failed` from 78.

- `0` is success, any other code is failure.
- `1` is a general failure.
- Specific failures use the codes from `sysexits.h` (BSD), numbered 64 to 78. Pick the one whose meaning fits; don't invent numbers.
- Signals follow the shell convention 128 + signal number, so SIGTERM (15) is 143.

| Code | Name | Meaning here | Where |
| --- | --- | --- | --- |
| `0` | | success | |
| `1` | | general failure | any phase |
| `64` | `EX_USAGE` | the entrypoint was called with wrong arguments | `steps/shared/entrypoint.sh` |
| `75` | `EX_TEMPFAIL` | GitHub was temporarily unavailable. Run classification depends on [platform-services#132](https://github.com/flok-ai/platform-services/issues/132) | setup and handoff |
| `78` | `EX_CONFIG` | precondition failed, for example a task branch already exists | `steps/planner/scripts/setup.ts` |
| `143` | SIGTERM | the step was ended by SIGTERM, for example at a deadline | `steps/shared/entrypoint.sh` |

- List the codes a step exits with on purpose, besides 0, 1 and 64, under `outcome.exit-codes` in its `contract.yaml`.
- Agree a new code with platform-services before using it, so it maps to an outcome there.

## Known inconsistencies

Left as they are; fix them when the code is touched anyway.

- `scripts/github-context.ts` writes `<operation> (HTTP <status>) failed`, not `<operation> returned HTTP <status>`.
- `scripts/foreman-config.ts` writes `<step> turn cap must be a positive integer`, starting lower case in a standalone message.
- The empty token message differs: `Platform-services token is empty` (`scripts/foreman.ts`), `Empty platform-services token` (`scripts/run-reporter.ts`, never logged).
- `steps/shared/report-step.ts` logs failures with `console.log`; `scripts/` uses `console.error` or `console.warn`.
