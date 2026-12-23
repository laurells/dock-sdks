# Dock SDKs

The official SDKs for the [Dock API](https://bayanddock.com/docs) (v1): delivery infrastructure for businesses.

| Language | Package | Install | Source |
|---|---|---|---|
| TypeScript, JavaScript | `@dock-sdk/node` on npm | `npm install @dock-sdk/node` | [node](node) |
| Python | `dock-sdk` on PyPI, imported as `dock` | `pip install dock-sdk` | [python](python) |
| PHP | `dock/sdk` on Packagist | `composer require dock/sdk` | [php](php) |

Each directory's README documents its SDK. The full API reference is at [bayanddock.com/docs](https://bayanddock.com/docs).

All three call `https://api.bayanddock.com/v1`. The API key decides the environment: `dk_live_` for live, `dk_sandbox_` for the sandbox.

## Tests

No test reaches Dock's API.

```bash
# Node.js 18 or later
cd node && npm ci && npm test

# Python 3.8 or later
cd python && python -m pip install --require-hashes -r requirements-test.txt && python -m pytest tests

# PHP 7.4 or later, with curl
php php/tests/client_test.php
```

## Releasing

The three SDKs share one version, written in:

- `node/package.json` and `node/package-lock.json` (`npm version <version> --no-git-tag-version` sets both)
- `node/src/index.ts`, `SDK_VERSION`
- `python/dock/_version.py`, `__version__`, and the version asserted in `python/tests/test_client.py`
- `php/src/HttpClient.php`, `VERSION`

Merge the new version to `main`, then start the **Release** workflow from the Actions tab. It stops before publishing if the versions differ, if the version already exists on npm, on PyPI or as a tag, or if a test fails. It then publishes to npm, then to PyPI, and creates the tag `v<version>`, which Packagist reads. Nothing goes to PyPI if npm refuses the package.

If a registry refuses the package, fix the cause and use **Re-run failed jobs** on the same run. If the fix changes this repository and npm already has the version, raise the version and start a new run.

| Registry | How the workflow signs in |
|---|---|
| npm | The `NPM_TOKEN` secret, a token that can publish to the `@dock-sdk` scope, or a trusted publisher on the package: repository `laurells/dock-sdks`, workflow `release.yml`, environment `npm`, with `npm publish` allowed |
| PyPI | A trusted publisher: repository `laurells/dock-sdks`, workflow `release.yml`, environment `pypi` |
| Packagist | It reads this repository; no sign-in |

## Support

Email [hello@bayanddock.com](mailto:hello@bayanddock.com).

## Licence

[MIT](LICENSE)
