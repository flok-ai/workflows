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
- Catch them and log a fixed line, as in `scripts/foreman.ts`:

```ts
// Request, response and file errors can carry details. Never log their causes.
main().catch((error) => {
  const safeError = error instanceof ForemanConfigError || error instanceof ForemanRegistrationError;
  console.error(safeError ? error.message : 'Foreman failed');
  process.exit(1);
});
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
  - `Precondition failed: task branch already exists: <branches>` (`steps/planner/scripts/setup.sh`)
- `GitHubLookupError` and `TldrError` messages are written as detail, lower case, for example `gateway returned HTTP 502`.

## System error codes as detail (planned)

> [!NOTE]
> Planned in [#50](https://github.com/flok-ai/workflows/issues/50), not implemented yet.

- Detail is a fixed Node or undici constant, for example `ECONNREFUSED`, `ENOTFOUND` or `UND_ERR_CONNECT_TIMEOUT`.
- Read it from the error's `cause.code`, and only if it looks like a constant (upper case, digits, underscores). Otherwise log the message without detail.
- Example: `Run registration failed: ECONNREFUSED`. Timeouts keep `Run registration timed out`.

## snake_case values are report fields

- snake_case values go to platform-services in report bodies. They are not log text.
- Stop signals in `steps/shared/report-step.ts`, sent as `stopSignal`:
  - `turn_limit_reached`
  - `context_exceeded`
  - `auth_failed`
  - `credits_exhausted`
- Steps report the raw `exitCode`. This repository defines no outcome names such as `precondition_failed`.

## Shell steps

- Reasons go to stderr as one sentence, same style as above, for example `No task commits to push` (`steps/coder/scripts/handoff.sh`).
- Planner setup uses a `fail <code> <reason>` helper (`steps/planner/scripts/setup.sh`). It writes the reason to stderr and to `/workspace/.setup-reason`, which `steps/shared/entrypoint.sh` prints in the main container's log.
- Exit codes:
  - `1`: general failure
  - `64`: usage error (`steps/shared/entrypoint.sh`)
  - `78`: precondition failed (`steps/planner/scripts/setup.sh`)
  - `143`: ended by SIGTERM (`steps/shared/entrypoint.sh`, step `contract.yaml` files)

## Known inconsistencies

Left as they are; fix them when the code is touched anyway.

- `scripts/github-context.ts` writes `<operation> (HTTP <status>) failed`, not `<operation> returned HTTP <status>`.
- `scripts/foreman-config.ts` writes `<step> turn cap must be a positive integer`, starting lower case in a standalone message.
- Planner setup writes `Failed to <operation>`, not `<operation> failed`.
- The empty token message differs: `Platform-services token is empty` (`scripts/foreman.ts`), `Empty platform-services token` (`scripts/run-reporter.ts`, never logged).
- `steps/shared/report-step.ts` logs failures with `console.log`; `scripts/` uses `console.error` or `console.warn`.
