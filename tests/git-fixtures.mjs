// A local bare repository as origin, so the phases run real Git. gh is a small script that
// clones and checks out from it, and a git wrapper can inject failures.
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';

const realGit = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();

export function gitFixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'git-test-'));
  const bin = join(directory, 'bin');
  const origin = join(directory, 'origin.git');
  const workspace = join(directory, 'workspace');
  const checkout = join(workspace, 'repository');
  mkdirSync(bin);
  mkdirSync(workspace);

  const before = { ...process.env };
  Object.assign(process.env, {
    PATH: bin + delimiter + process.env.PATH,
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.test',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@example.test',
  });
  t.after(() => {
    process.env = before;
    rmSync(directory, { recursive: true, force: true });
  });

  const git = (cwd, ...args) => execFileSync(realGit, args, {
    cwd,
    encoding: 'utf8',
    stdio: 'pipe',
  }).trim();
  const commit = (cwd, message) => {
    git(cwd, 'commit', '--quiet', '--allow-empty', '-m', message);
    return git(cwd, 'rev-parse', 'HEAD');
  };

  const seed = join(directory, 'seed');
  git(directory, 'init', '--quiet', '--bare', '--initial-branch=main', origin);
  git(directory, 'clone', '--quiet', origin, seed);
  commit(seed, 'base');
  git(seed, 'push', '--quiet', 'origin', 'HEAD:main');

  // A script on PATH that logs its arguments to <name>.calls and then runs body.
  function script(name, body) {
    const path = join(bin, name);
    writeFileSync(path, `#!/bin/sh
printf '%s\\n' "$*" >> '${join(directory, name)}.calls'
${body}
`);
    chmodSync(path, 0o755);
  }

  script('gh', `case "$1 $2" in
  'repo clone') exec '${realGit}' clone --quiet --branch main '${origin}' "$4" ;;
  'pr checkout') exec '${realGit}' checkout --quiet pr-branch ;;
  *) exit 99 ;;
esac`);

  return {
    directory,
    origin,
    seed,
    workspace,
    checkout,
    git,
    commit,
    script,
    realGit,
    calls: (name) => {
      const path = join(directory, name + '.calls');
      return existsSync(path) ? readFileSync(path, 'utf8').trim().split('\n') : [];
    },
    read: (name) => readFileSync(join(workspace, name), 'utf8'),
    write: (name, contents) => writeFileSync(join(workspace, name), contents),
    remoteHead: (branch) => git(origin, 'rev-parse', 'refs/heads/' + branch),
  };
}
