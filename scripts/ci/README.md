# CI and local checks (package 51)

The owner wants CI to cost nothing (handoff 50). CI confirms a branch that was already checked
locally; it is not where mistakes are found.

## What runs when

| Event | CI (`ci.yml`) | Courier app builds (`courier-preview.yml`) |
| --- | --- | --- |
| Pull request, docs only (`*.md`, `docs/**`) | `What changed` and `CI result` only (about 1 min) | nothing |
| Pull request, `apps/courier/**` only | courier lint, typecheck and tests; courier smoke run | nothing |
| Pull request, anything else | full verify on Node `.nvmrc`; courier smoke run | nothing |
| Push to main | nothing (CI already ran on the merge ref) | nothing |
| `courier-v*` tag | nothing | preview and demo APKs, launch check, demo UI walk, EAS store builds |
| Manual run (Actions > Run workflow) | everything, Node minimum and `.nvmrc` | APKs, launch check, UI walk; on main also refreshes the demo link |
| Weekly (Monday 17:00 UTC) | everything on main, both Node versions | nothing |

`scripts/ci/changes.mjs` decides what a pull request needs; the same file drives
`pnpm verify:changed`, so the two agree. Its tests: `node --test 'scripts/ci/*.test.mjs'`.

Branch protection should require only **CI result**: a skipped job counts as passed, and
`CI result` fails when any job that ran failed or was cancelled.

A pull request that changes the courier build files (`app.config.ts`, `eas.json`, `release/`,
`store/`) should get a manual "Courier app builds" run on its branch before merging.

## Before every push: `pnpm verify:changed`

```sh
pnpm verify:changed            # checks for what this branch changed against origin/main
pnpm verify:changed --dry-run  # prints the plan only
pnpm verify:changed --no-db    # skips database tests even when DATABASE_URL is set
pnpm verify:changed --base <ref>
```

It runs Prettier and ESLint on the changed files, then typecheck and tests of the changed
workspaces and of every workspace that depends on them. A change outside `apps/*` and
`packages/*` (prisma, config, scripts, root files) checks every workspace. Boundaries run unless
only the courier app changed. Database tests (and the migration round trip, when `prisma/`
changed) run only with `DATABASE_URL` (and `MIGRATION_DATABASE_URL`) set, for example after
`docker compose up -d`; otherwise it says CI runs them. `pnpm verify` is still the whole thing.

## Courier UI walk: `pnpm ui-walk:courier`

Installs the demo APK on a running Android emulator or device and walks sign-in, earnings, go
online and accept an offer, with a screenshot of each screen in `ui-walk/`. On failure it leaves
`failure.png`, `failure.xml` (the view tree) and `logcat.txt` there.

```sh
pnpm ui-walk:courier --apk courier-demo.apk   # the demo APK from the courier-demo release
pnpm ui-walk:courier                          # the app already installed
```

Needs `adb` on PATH and an English device language. It finds controls by test ID (Android
resource-id; the list is in `apps/courier/README.md`, "UI test ids", from package 55) and, for
older builds, by accessibility label read from `apps/courier/src/i18n/en.json`. It clears the
screens that can come between steps: Android's notification and location prompts, the app's two
location screens and Android's "Allow all the time" page.
It also runs in "Courier app builds" after the demo launch check.
