## Git & GitHub Workflow

> [!NOTE]
> Source: [flok-ai/flok](https://github.com/flok-ai/flok/blob/main/.agents/shared/github-workflow.md). Other repositories get a synced copy; change the source, not a copy.

### Agent identity and credentials

- Use the configured agent identity, never the human developer's identity. Sign all commits with the configured agent GPG key, including rewritten commits.
- When authoring commits, include the model name and version in a co-author trailer, for example `Co-authored-by: Codex 6.1 Sol <codex@users.noreply.github.com>` or `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Preserve the trailer when rewriting those commits.
- If agent credentials are unavailable, continue permitted local work and report delivery limitations. Never substitute a personal identity.
- Never print or copy credential values into documentation, commits, issues or PRs.

### Prefer native Git and GitHub CLI

- Prefer native `git` for repository operations and `gh`, authenticated as the configured agent, for GitHub issues, pull requests, and reviews. Avoid GitHub MCP tools and the GitHub connector - which are token inefficient.

### Security and authorization

- Never edit or commit directly on `main` or another protected branch, push to it, or merge into it. Do not change or bypass branch protections.
- Never delete branches outside `agent/`. Ask before deleting any `agent/` branch, locally or remotely; permission to rewrite history is not permission to delete branches.
- Never commit secrets, tokens, or keys. Provider keys arrive at runtime.

### Commits and pull requests

- Use small, atomic Conventional Commits (`type(scope): description`).
- Before creating or updating a PR, read `.github/pull_request_template.md` and use it to structure the description. Preserve its headings and checklist, fill in each section, and verify the submitted description follows the template.
- Always create new branches from `origin/main` and target PRs at `main` on the `origin` remote.
- Name task branches `agent/<issue>-<short-name>` when the work has an issue, for example `agent/4-reviewer-eval-harness`. Use `agent/<short-name>` when it has none. `<short-name>` is two to four lowercase words joined by hyphens.

### Project board

- When opening or updating a PR that addresses an issue, check whether the issue is on the [project board](https://github.com/orgs/flok-ai/projects/1). Add the issue if it is missing.
- Set the issue’s Status to In Review when the PR is open and ready for review, or In Progress when the PR is a draft. Apply this when opening the PR and when changing its draft status.
- Verify the issue’s board membership and Status after the update. If project access is unavailable, report the limitation and continue with permitted work.

### Responding to review comments

- Pushing a fix is not a response. Reply to every review comment you act on or decline.
- Reply in the comment's own thread, not in a new PR comment: `gh api repos/{owner}/{repo}/pulls/{pr}/comments/{comment_id}/replies -f body=...`. Answer general PR comments in the PR conversation.
- Say what changed and in which commit, or why you made no change. Answer the reviewer's question if they asked one.
- Resolve the thread after replying when your change fully addresses it (GraphQL `resolveReviewThread`). Leave it open when you declined, disagree or need input.

### Interactive sessions

Interactive sessions with a human developer use the skills `devcontainer-agent-setup`, `agent-git-workflow` and `flok-project-board` for setup, branch and delivery practice, and the project board. If these skills are not installed, skip this section.
