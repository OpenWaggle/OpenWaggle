# Extensions

OpenWaggle extension packages after ADR 0094: what decides whether a found extension
runs, the lifecycle record and how pre-0094 rows are read, automatic local builds, and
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

## Stored state without a migration

- `extension_lifecycle_state` keeps every column. `sqlite-extension-lifecycle-repository.ts` reads `enabled`, `approved_build_plan_hash` (as `builtInputHash`), `build_status`, `build_log`, `reload_status` + `content_hash` (`failed` means `loadFailedContentHash = content_hash`), and filters `diagnostics_json` to the build and load failures the row owns. It writes `trusted = 0` and `'[]'` grants on insert only, and keeps the old `content_hash` with `COALESCE` on update, so a pre-0094 build opened on the same database sees its own Trust pins and keeps new rows untrusted (off).
- Old rows with `enabled = 0` stay off, including trusted-but-never-enabled ones: a row cannot tell that from an explicit Disable. An approved successful build counts as built, so nothing rebuilds after the upgrade.
- Tests: `adapters/__tests__/sqlite-extension-lifecycle-repository.unit.test.ts` (`rows written before ADR 0094`) writes a row through the repository and rewrites the old columns with raw SQL.
