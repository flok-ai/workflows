# Resiliency overview

What each step retries, how long each call may take and when the pod stops. This is an overview, not a specification.

> **The numbers are placeholders.** They were written blindly during the proof of concept and have not been tuned against real runs. Expect them to change once there are more runs. When they do, update the code first, then this page. The code is the source of truth, and the reasoning behind the shape of the policies is in the [decision log](decision-log.md), 2027-01-01.

## How to read this

- **Read:** repeating it changes nothing, so any transient failure is retried.
- **Write:** repeating it could do the work twice, so it retries only when GitHub cannot have received the request, or first checks what landed.
- **Transient failure:** HTTP 408, HTTP 5xx, or a transport failure. HTTP 429 and other 4xx responses fail on the first attempt. An unrecovered transient failure exits with code 75 and is reported by `post`.
- **Delays:** the waits between attempts. `2 s, 5 s` means up to three attempts.
- **Timeout:** the limit for one attempt. Subprocess attempts allow 1 more second to force termination.
- **Default read policy:** 15 s per attempt, waits of 2 s and 5 s. It is `defaultReadPolicy` in `steps/shared/github-client.ts`.

## Pod deadlines

| Step | Pod deadline | Where |
| --- | --- | --- |
| foreman | 180 s | `steps/foreman/workflow-template.yaml` |
| planner | 600 s | `steps/planner/workflow-template.yaml` |
| coder | 1,501 s | `steps/coder/workflow-template.yaml` |
| reviewer | 1,201 s | `steps/reviewer/workflow-template.yaml` |
| coder-fix | 1,381 s | `steps/coder-fix/workflow-template.yaml` |
| run-reporter (exit handler) | 60 s | `steps/run-reporter/workflow-template.yaml` |

The whole factory-v1 run has a 5,103 s deadline. Pod deadlines also cover model work and platform-services calls. Coder, reviewer and coder-fix each allow 300 seconds for one npm install attempt and one additional second to force termination. Setup records a failed attempt and continues.

## Planner

| Call | Kind | Timeout | Delays | Retried when |
| --- | --- | --- | --- | --- |
| Check for an existing task branch (`listMatchingRefs`) | read | 15 s | 2 s, 5 s, 10 s | transient failure |
| Read the issue (GraphQL) | read | 15 s | 2 s, 5 s, 10 s | transient failure |
| Clone the repository | read | 180 s | 2 s | transient failure; a partial checkout is cleared first |

## Reviewer

| Call | Kind | Timeout | Delays | Retried when |
| --- | --- | --- | --- | --- |
| Download the plan | read | 60 s | none | never |
| Read the issue (GraphQL) | read | 15 s | 2 s, 5 s | transient failure (default read policy) |
| Read the pull request | read | 15 s | 2 s, 5 s | transient failure (default read policy) |
| Read the diff between the captured commits | read | 15 s | 2 s, 5 s | transient failure (default read policy) |
| Post the review | write | 15 s | 30 s | connection failure only (GitHub cannot have received it) |

## Coder

| Call | Kind | Timeout | Delays | Retried when |
| --- | --- | --- | --- | --- |
| Download the plan | read | 60 s | none | never |
| Read the issue (GraphQL) | read | 15 s | 2 s, 5 s | transient failure (default read policy) |
| Clone the repository | read | 180 s | 2 s | transient failure; a partial checkout is cleared first |
| Check the remote for the task branch (`git ls-remote`) | read | 60 s | 2 s, 5 s | transient failure |
| Push the task branch | write | 60 s | one repeat after 2 s | transient failure, and only if the remote does not already hold the commit |
| Create the pull request | write | 15 s | 2 s | connection failure only |
| Look for an existing pull request | read | 15 s | 2 s | transient failure; runs once after any other transient create failure |

If the lookup finds no pull request, the coder creates it once more. If the lookup itself fails, the handoff stops so it cannot create a second one.

## Coder-fix

| Call | Kind | Timeout | Delays | Retried when |
| --- | --- | --- | --- | --- |
| Download the plan | read | 60 s | none | never |
| Read the issue (GraphQL) | read | 15 s | 2 s, 5 s | transient failure (default read policy) |
| Clone the repository | read | 180 s | 2 s | transient failure; a partial checkout is cleared first |
| Check out the pull request (`gh pr checkout`) | read | 60 s | 2 s, 5 s | transient failure |
| List the reviews | read | 15 s | 2 s, 5 s | transient failure (default read policy) |
| Read the pull request | read | 15 s | 2 s, 5 s | transient failure (default read policy) |
| Push the fix commit | write, safe to repeat | 60 s | 2 s, 5 s | transient failure (pushing a commit the remote already has changes nothing) |
| Post the reply comment | write | 15 s | 30 s | connection failure only |

## Foreman and run-reporter

These are Node scripts in `scripts/`, not agent steps, and they do not use the GitHub client.

| Step | Call | Timeout | Delays | Retried when |
| --- | --- | --- | --- | --- |
| foreman | Register the run with platform-services | 30 s per attempt, 120 s in total | 5 s, 10 s, 20 s, 40 s | only connection errors before the request can reach the service, since an HTTP response could follow a committed registration |
| foreman | Read the issue for run context | 10 s | none | never |
| run-reporter | Read the pull request, and the gateway summary | 20 s shared deadline | none | never |
| run-reporter | Report the outcome to platform-services | 30 s | none | never |

## Every agent step

| Call | Timeout | Delays | Notes |
| --- | --- | --- | --- |
| Upload or download the plan | 60 s | none | signed transfer with size and digest checks |
| Step report and transcript upload (`post`) | 60 s, or 4 s after `TERM` | none | runs after the result check, so the report survives an agent failure |

## Environment overrides

| Variable | Changes |
| --- | --- |
| `GITHUB_ATTEMPT_TIMEOUT` | the timeout of each GitHub API attempt |
| `GITHUB_GIT_TIMEOUT` | the timeout of each Git subprocess |
| `GITHUB_CLONE_TIMEOUT` | the timeout of each clone |

## Known gaps

- The reasons behind individual numbers are mostly unrecorded. For example, planner reads allow a third retry and the other steps do not, and nobody has written down why.
- A cluster run has not verified these paths.
- `steps/README.md` has a time-bound table for GitHub calls. Those figures are estimates, and this page does not repeat them.
