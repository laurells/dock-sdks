// Decides whether the version in this commit can be released, before anything
// is built. The three SDKs share one version, and a version can be published
// only once, so it must be the same in every place it is written and unused on
// npm, on PyPI and as a tag.
import { appendFileSync, readFileSync } from 'node:fs';

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

const find = (path, pattern) => {
  const match = read(path).match(pattern);
  if (!match) throw new Error(`No version found in ${path}`);
  return match[1];
};

export function versions() {
  const lock = JSON.parse(read('node/package-lock.json'));
  return {
    'node/package.json': JSON.parse(read('node/package.json')).version,
    'node/package-lock.json': lock.version,
    'node/package-lock.json (packages)': lock.packages[''].version,
    'node/src/index.ts': find('node/src/index.ts', /VERSION = '([^']+)'/),
    'python/dock/_version.py': find('python/dock/_version.py', /__version__ = "([^"]+)"/),
    'php/src/HttpClient.php': find('php/src/HttpClient.php', /const VERSION = '([^']+)'/),
  };
}

// 200: taken. 404: free. Anything else is not an answer, so the release stops.
async function isTaken(name, url, headers = {}) {
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(20_000) });
  await response.body?.cancel();
  if (response.status === 200) return true;
  if (response.status === 404) return false;
  throw new Error(`${name} answered ${response.status}, so the version could not be checked. Try again.`);
}

async function main() {
  const { GITHUB_REF, GITHUB_REPOSITORY, GITHUB_TOKEN, GITHUB_OUTPUT } = process.env;
  if (GITHUB_REF !== 'refs/heads/main') throw new Error(`Releases run from main, not ${GITHUB_REF}.`);

  const found = versions();
  const version = found['node/package.json'];
  const different = Object.entries(found).filter(([, v]) => v !== version);
  if (different.length > 0) {
    throw new Error(`The SDKs must share one version. node/package.json says ${version}, but ` +
      different.map(([path, v]) => `${path} says ${v}`).join(', ') + '.');
  }
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) {
    throw new Error(`${version} is not a release version (major.minor.patch).`);
  }

  const taken = await Promise.all([
    isTaken('npm', `https://registry.npmjs.org/@dock-sdk%2fnode/${version}`),
    isTaken('PyPI', `https://pypi.org/pypi/dock-sdk/${version}/json`),
    isTaken('GitHub', `https://api.github.com/repos/${GITHUB_REPOSITORY}/git/ref/tags/v${version}`, {
      Authorization: `Bearer ${GITHUB_TOKEN}`,
    }),
  ]);
  const where = ['npm', 'PyPI', 'a GitHub tag'].filter((_, i) => taken[i]);
  if (where.length > 0) {
    throw new Error(`Version ${version} already exists on ${where.join(' and ')}. ` +
      'If a run published only part of it, use "Re-run failed jobs" on that run. Otherwise raise the version.');
  }

  appendFileSync(GITHUB_OUTPUT, `version=${version}\n`);
  console.log(`Version ${version} is free on npm, PyPI and GitHub.`);
}

main().catch((error) => {
  console.error(`::error::${error.message}`);
  process.exitCode = 1;
});
