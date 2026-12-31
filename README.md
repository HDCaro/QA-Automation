# QA Automation Engine

Reusable local Playwright test infrastructure for independently versioned
applications. QA.1 establishes the engine itself; integration with
YouTube-Channel-Manager is a separate checkpoint.

## Requirements

- Windows 11 / PowerShell 5.1 workflow (Node runner also works on other
  platforms with the configured browsers available).
- Node.js 26 LTS. Established workstation versions: Node 26.15.1, npm
  11.21.3, Playwright Test 1.66.1, TypeScript 7.1.2, Node types 26.6.12.
- Microsoft Edge installed for the optional `edge` browser.
- VS Code with the Microsoft Playwright Test extension is recommended.

Install the exact dependencies and the Playwright-managed Chromium
browser once **in the engine**, not in every application:

```powershell
npm ci
npx playwright install chromium
```

Browser binaries live in Playwright's shared user cache by default.
The engine is private and not published to npm.

## Verify the engine

From the engine root:

```powershell
npm run test:unit
npm run typecheck
npm run test:ui
npm run test:external
```

`npm test` runs all four stages in sequence. The UI suite uses Chromium
and installed Microsoft Edge; it creates synthetic HTML in the browser
and needs no web server, external website, Google credentials or test
data. It also verifies that the default offline browser guard blocks an
external HTTP navigation. The external fixtures copy a tiny example to
temporary independent directories (one CommonJS, one ES module), link
the shared engine, run Chromium, then remove the links and temporary
files. Nothing is installed in either fixture.

## How an application plugs in

Each application commits only its own test manifest, tests, page objects
and controlled fixtures. Example structure:

```text
MyProject/
  qa/
    project.json
    tests/
      analytics/
        smoke.spec.ts
        live/
          reach.spec.ts
    pages/
    fixtures/
```

Example `qa/project.json`:

```json
{
  "schemaVersion": 1,
  "projectId": "my-project",
  "baseURL": "http://127.0.0.1:8000/",
  "suites": {
    "analytics": { "mode": "offline", "path": "analytics/smoke.spec.ts" },
    "reach": { "mode": "live", "path": "analytics/live" }
  }
}
```

`baseURL` is optional and limited to HTTP(S) loopback without
credentials, query or fragment. Each suite names a file or directory
relative to `qa/tests`. Only `.spec.ts` and `.test.ts` are discovered;
overlapping suites, invalid paths, symlinks, empty suites and ambiguous
selection are rejected. Give each application a distinct lowercase
project ID. Paths are validated and test matching is exact.

Every application adds `qa/node_modules/` and any private auth state,
local settings and screenshots to its own `.gitignore`. The permanent
test code imports the shared bridge:

```ts
import { test, expect } from "qa-automation/test";

test("application page loads", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("heading", { name: "My application" })).toBeVisible();
});
```

From the engine (PowerShell):

```powershell
npm run qa -- link --project "C:\Projects\MyProject"
```

Or use its wrapper:

```powershell
.\scripts\Run-QATests.ps1 -Action link -ProjectRoot "C:\Projects\MyProject"
```

Linking creates a **local directory junction**
(`qa/node_modules/qa-automation` on Windows; directory symlink on Unix)
pointing to this engine. It is explicit and idempotent, rejects
conflicting links/directories, and does not modify application source,
package manifests or install anything into the application. Do not
commit the link (or an absolute machine path). On a second workstation,
clone both repositories and perform the explicit link with the engine
version appropriate for that application's tests. Do not copy the
engine's `node_modules`.

## Run tests

Default (all offline suites, Chromium):

```powershell
npm run qa -- run --project "C:\Projects\MyProject"
```

Run one suite on Edge, visible browser:

```powershell
.\scripts\Run-QATests.ps1 -ProjectRoot "C:\Projects\MyProject" -Suite analytics -Browser edge -Headed
```

List a suite without running its test bodies:

```powershell
npm run qa -- run --project "C:\Projects\MyProject" --suite analytics --list
```

Live integration is deliberately explicit. The suite must be declared
`live`, named on the command line, and run on one browser:

```powershell
.\scripts\Run-QATests.ps1 -ProjectRoot "C:\Projects\MyProject" -Suite reach -Live
```

`--browser both` runs Chromium and Edge sequentially for offline suites.
It is refused for live suites to prevent duplicate live operations.
A run uses one worker, no automatic retries, and live stops on the first
failure. The wrapper propagates the child exit code. No arbitrary
Playwright flags are forwarded. Listing imports test modules but does
not execute their test bodies; keep test module top level side-effect
free. The runner does not start, seed, authenticate or stop application
servers. Those operations belong to the independently reviewed project
integration. Never store credentials in fixtures.

### Offline vs. live safety boundary

Offline manifests exclude live suites by default. Tests importing the
shared bridge install an automatic browser-context route that blocks
non-loopback HTTP(S) in offline mode; service workers are disabled.
This is **not** a network sandbox. It does not constrain a Django
server's outbound traffic, Node subprocesses, arbitrary standalone
APIRequestContext calls or explicitly overridden browser routes.
An offline app suite must use an isolated fixture server or
controlled/mocked backend and must not trigger real API operations.
Live allows real requests only where the project operator has supplied
authorization; the engine itself never obtains or stores credentials.
Real app integrations (including authentication, DB isolation,
Google API consent, and expected native-data checks) are deferred
to their own checkpoints.

## Reports

CLI runs get separate UTC run IDs and an output directory:

```text
artifacts/<project-id>/<run-id>/
  run.json
  results.json
  html/index.html
  test-results/
```

`run.json` records the suite names, browsers, mode, exit code and status.
List-only runs record a receipt without HTML/JSON result reporters.
A normal run provides Playwright's HTML and JSON reports, screenshots
on failure and retained failure traces. No video by default. Aborted
processes may leave a RUNNING receipt; never infer successful completion
from a partial directory. Direct editor runs use a separate reusable
`artifacts/qa-automation/editor` directory. Report and trace directories
are ignored by Git. Treat screenshots, traces and reports as private:
they may include credentials entered during a project-specific test,
analytics, URLs and other application content. Review before sharing.

To view an HTML report, point Playwright at the actual HTML directory
printed by the runner, for example:

```powershell
npx playwright show-report "artifacts\qa-automation\<run-id>\html"
```

The root `playwright.config.ts` supports the VS Code Test Explorer for
the engine's own offline smoke tests. Run external project suites through
the central CLI/wrapper (individual project IDE configuration is a
future integration concern).

## Checkpoints

- QA.1 — shared engine, project manifests, explicit linking, safe suite
  selection, reporting and engine/self/external fixtures.
- QA.2 — wire YouTube-Channel-Manager to the engine; no application data
  copied into this repository.
- QA.3 — automate the three pending Reach Analytics UI checks, with
  explicit live opt-in and fixture-based regression coverage as separate suites.
