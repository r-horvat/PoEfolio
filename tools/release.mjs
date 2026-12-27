// Prepares a new version of the app with the latest game data. Commits nothing, so the result can be reviewed.
// GitHub builds and publishes it once its tag is pushed (.github/workflows/release.yml).
//
//   npm run release              next patch version, e.g. 0.1.0 to 0.1.1
//   npm run release -- minor     or: major, or an exact version such as 1.2.3
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..');
const CARGO_TOML = join(ROOT, 'src-tauri', 'Cargo.toml');

const step = process.argv[2] ?? 'patch';
// It becomes part of a command line, so nothing else may get through.
if (!/^(patch|minor|major|\d+\.\d+\.\d+)$/.test(step)) {
  console.error('Usage: npm run release -- [patch | minor | major | 1.2.3]');
  process.exit(1);
}

function run(command, folder = ROOT) {
  console.log(`\n> ${command}`);
  const { status } = spawnSync(command, { cwd: folder, stdio: 'inherit', shell: true });
  if (status !== 0) {
    console.error(`\nStopped: "${command}" failed.`);
    process.exit(1);
  }
}

run('npm run data');
run('npm test -- --watch=false');
run('cargo test', join(ROOT, 'src-tauri'));

// The app and its installer take their version from Cargo.toml. package.json only follows.
run(`npm version ${step} --no-git-tag-version --allow-same-version`);
const { version } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
const cargo = readFileSync(CARGO_TOML, 'utf8');
writeFileSync(CARGO_TOML, cargo.replace(/^version = ".*"/m, `version = "${version}"`));

run('cargo update --workspace --offline', join(ROOT, 'src-tauri'));
console.log(`
Version ${version} is ready. Next:
  1. Review, commit and push the changed files.
  2. git tag v${version}
  3. git push origin v${version}
  4. Try the installer in the draft release on GitHub, then publish it.`);
