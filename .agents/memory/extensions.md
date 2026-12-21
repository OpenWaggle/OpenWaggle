# Extensions

OpenWaggle extension packages after ADR 0094: what decides whether a found extension
runs, the lifecycle record, migration 99 and how pre-0094 rows are read, automatic local builds, and
load failures. Load when touching discovery, `src/main/extensions/`, the extension
lifecycle services or Settings > Extensions; `cli.md` covers `openwaggle extensions`.

## Installing is trusting (ADR 0094, #671)

- Trust, capability grants, build approval, Enable-before-use, Reload and update approval are gone. `src/main/extensions/runtime-eligibility.ts` is the one rule: a found extension with no lifecycle record is on (`isExtensionTurnedOn`); it runs when it is on, SDK-compatible, has valid files and no error diagnostics, its required build succeeded for the current `buildPlan.inputHash` (`builtInputHash`), its current `contentHash` is not `loadFailedContentHash`, and its project has not opted out.
- A lifecycle read that fails keeps the extension off (fail closed): the selection services return a `LIFECYCLE_UNAVAILABLE` symbol or `false`, never a default record, because the unread row may be the person's Disable. The default record (`extensions/lifecycle-defaults.ts`) is used only for a row that does not exist.
- The manifest is still the limit. The broker checks the declared capability, method and scope; storage is per extension; the trusted-main network guard and the frame CSP allow only `network.origins`. Grants were a second copy of the manifest, so removing them changes no enforcement.
- Local builds run inside discovery: `application/extension-auto-build-service.ts` wraps `FilesystemExtensionPackageDiscoveryLive` (wired in `runtime-extension-selection.ts`) and builds pending packages under one `Semaphore` before it answers, then lists again. A failed build records `builtInputHash` too, so it does not loop; turning the extension on again (`makeEnabledLifecycleState`) clears a failed build and a load failure, which is the person's retry. An off extension is never built.
- A main-process load failure records `loadFailedContentHash` (`runtime-load-failure.ts`) and keeps `enabled`; new files run again by themselves.
- Install deletes the lifecycle record so the new install is on; update keeps it so a Disable survives. Both list packages through the Host's `ExtensionManagerService`, which is the auto-building wrapper, so a local build runs during the install, and both start main-process code again (`activateTrustedMainExtensionsForActiveProjectSafely`) after placing files, which stopped it.
- The card's repository link: discovery reads each root's `.installs.json` once and puts the record's `repository` on the found package (`DiscoveredExtensionPackage.repository`), and `packageToSummary` passes it to `ExtensionPackageSummary.repository`. A package put in by hand has none.

## Stored state and migration 99

- `extension_lifecycle_state` keeps every column. `sqlite-extension-lifecycle-repository.ts` reads `enabled`, `approved_build_plan_hash` (as `builtInputHash`), `build_status`, `build_log`, `reload_status` + `content_hash` (`failed` means `loadFailedContentHash = content_hash`), and filters `diagnostics_json` to the build and load failures the row owns. It writes `trusted = 0` and `'[]'` grants on insert only, and keeps the old `content_hash` with `COALESCE` on update.
- Migration 99 (`extension-lifecycle-no-trust`, `services/extension-lifecycle-no-trust-migration.ts`) runs once and sets `enabled = 1` where `enabled = 0` and either `installed_at = updated_at` (a row written once: a lone Trust or a lone build approval, so the person never got through Enable) or `reload_status = 'failed'` (the old app turned it off after a load failure; the failure stays recorded and retries when the files change). Every other row keeps `enabled`.
- Why not `last_reloaded_at`: on origin/main a Disable wrote `enabled = 0`, `last_reloaded_at = NULL`, `reload_status = 'not-reloaded'` and kept `trusted`, exactly what a Trust without Enable writes; Untrust and an untrusted build approval also differ only in timestamps. Known misses, which stay off: Trust followed by a build approval, and an accepted update (both a second write without a turn-off).
- It must be a migration, not a read rule: rows written after ADR 0094 also have `trusted = 0` and a built-input hash, and a Disable of a found extension with no row is a single write, so a read rule would turn it back on. An older app refuses the database once 99 ran, as for any new ledger identity.
- An approved successful build counts as built, so nothing rebuilds after the upgrade.
- Tests: `adapters/__tests__/sqlite-extension-lifecycle-repository-legacy-rows.unit.test.ts` writes a row through the repository, rewrites the old columns with raw SQL, runs migration 99 through the runner and reads each case back (including the misses and a second run).
