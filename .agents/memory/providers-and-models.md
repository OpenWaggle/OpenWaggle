# Providers and models

Provider sign-in and auth UI, the selected model and per-Session execution profile,
thinking levels, expired provider credentials (AWS SSO and shared AWS files), and provider
installation identifiers.
Load when touching provider auth, `features/providers`, model or thinking-level selection.

## A subscription sign-in reaches only part of the catalog Pi lists (#584, December 2026)

- With Sign in with ChatGPT (credential type `oauth` under provider `openai`), Pi's openai provider lists the whole priced API catalog (~42 models; its `filterAllModels` only drops classifiers) though the account reaches only the Codex models. Anything that picks a model from `getAvailable` for such a sign-in can pick one the account cannot use: Automatic Title picked `gpt-4o-mini`, refused with `model_not_found` / `model_not_in_accessible_catalog`. Read the sign-in kind with `piProviderSignsInWithSubscription` (`pi-provider-api-key.ts`, from `listCredentials`); Automatic keeps the Session model for it. Do not copy Pi's Codex list into OpenWaggle.
- That refusal (`OpenAI API error (400): {"code":"model_not_found","message":"The 'gpt-4o-mini' model is not supported when using Codex with a ChatGPT account.","subreason":"model_not_in_accessible_catalog"}`) was `unknown`, so the Title model refusal cooldown never started: the extraction kept only the JSON's `message`. It now also keeps string `code` and `subreason` (top level and `error.code`; Google's numeric `code` is ignored, so it still decodes) for classification, and `model-not-found` matches those codes first, then "model … is not supported" within one sentence.

## Damaged TLS records from the provider (#442, #504, November 2026)

- A run that ends with raw `<digits>:error:1e000065:Cipher functions:OPENSSL_internal:BAD_DECRYPT:../../third_party/boringssl/.../e_aes.cc.inc:86x:` (#442, #504, Bedrock after the Mac slept) is a TLS record from the provider that failed its AEAD check: Node's TLS wrap prints the BoringSSL error queue with a thread-id prefix (`code: ERR_SSL_BAD_DECRYPT`). Reproduce it on Electron's BoringSSL with `ELECTRON_RUN_AS_NODE=1 node_modules/.bin/electron` running an https client behind a TCP proxy that flips one byte of a server record after the handshake; Node's OpenSSL 3 says `decryption failed or bad record mac`. A local `node:crypto` wrong-key decrypt reads `error:1e000065:...` without the prefix. It is classified `connection-corrupted` (retryable) and the pi-ai patch makes Pi retry it. Sentry reports from that machine were renderer unhandled rejections scrubbed to `Error: unknown` with no stack, so the GitHub report's logs were the only evidence.

## Provider limits: rate, usage, credits (#633, December 2026)

- A ChatGPT Subscription Sharing limit ("...try again after their usage limit resets or use an API key instead.") ended nine Runs as `api-key-invalid`: rules are first-match and the auth rule matched the bare `api key` in the recovery hint. Limits now have three provider-neutral codes, decided in `src/shared/domain/provider-limit-classification.ts` and run before `session-expired` and `api-key-invalid`: `insufficient-credits` (money words: credit, balance, `out of budget`, billing, payment, spending limit/cap, `insufficient_quota`), `usage-limit-reached` (a plan allowance: usage limit, allowance, monthly/weekly limit, `subscription_sharing_*`, `usage_limit_reached`, `usage_not_included`, `GoUsageLimitError`, `FreeUsageLimitError`, Z.ai `1308`, Google AI Ultra allowance text, or a quota with no money word such as `quota exceeded` and Gemini `RESOURCE_EXHAUSTED`), and `rate-limited` (any other 429 or rate limit, retryable). Machine codes and the phrase `usage limit reached` decide before money words, so OpenCode Go's "available balance" hint stays a usage limit. A bare `budget` is no money (a thinking budget over the token limit is context overflow). `containsStatus` rejects a status with a letter or digit beside it, so a `429` inside a request or trace id is no rate limit. Pi's "X is not available on the Google AI Ultra plan" (a 429) is `model-not-found`.
- `error-message-extraction.ts` adds the body's `code` and Pi's `<Provider> API error (<status>)` status to the classify target, and reads a JSON body that Pi followed with a hint line (the ChatGPT usage link). `usage-limit-reached` sets `showsProviderMessage`: `makeErrorInfo` puts the provider's text in `providerMessage` and the error card shows it under the headline, since it carries the reset time. `pi-provider-limit-classification-contract.unit.test.ts` feeds one message per pattern of Pi's `isTerminalProviderErrorMessage` through the classifier; a Pi upgrade that adds a pattern should add a row there.

## A usage limit pauses the Run for the person (#511 part C, ADR 0092, December 2026)

- `usage-limit-reached` and `insufficient-credits` pause a classic Run; `rate-limited` never does (`isUsageLimitPauseLimit`). The pause is a confirm interaction with `usageLimit` and `respondents: 'person'` (Local Session revision 38), raised by `createUsageLimitPause` (`src/main/application/usage-limit-pause.ts`), offered from `preflight.ts` only when `SessionSettingsRepository` is in the runtime. The rules, the request and the answers it takes live in `usage-limit-pause-request.ts`; the notice text (`usageLimitNotice`) in `shared/utils/desktop-notification-copy.ts`, which the Host and the renderer card share. They were folded from five files to keep `main.startup.modules` near its budget.
- The Pi side is `usage-limit-pause-extension.ts` on `agent_before_settle`: it acts only on `outcome === 'error'` with a last assistant entry whose `stopReason` is `error`. Continue calls `pi.setModel(ctx.modelRegistry.find(...))` and then `pi.setThinkingLevel(decision.thinkingLevel)` when provided (after `setModel`, because `setModel` resets thinking level via `_getThinkingLevelForModelSwitch`), then returns `{ entries: [...event.entries, { type: 'context_edit', targetId: <failed entry>, replacement: null }], continue: true }`. Pi's `continue` needs the last LLM message not to be an assistant message, which the `context_edit` provides. Tool results before the failure stay, so no tool runs twice (`usage-limit-pause-extension.integration.test.ts`, real Pi faux providers).
- The `agent_end` Pi emits before the settle hook carries the failure; `agentEndPausesForPerson` (`agent-end-events.ts`) marks it `willRetry`, or the renderer shows the usage-limit card on a Run that is only paused. Stop emits a fresh classified `agent_end` through `pause.endRun`.
- The choices and the reset time come from the Host: `usageLimitModelChoices` (enabled, available, allowed by the project restriction, minus the limited provider) and `providerLimitResetAt`, which reads only relative durations ("in ~33 min", "in 3d 2h"). Continue re-checks the restriction with `sessionModelSwitchRefusal` before `setModel(..., { forRun })`; a refused pick asks again, with the refusal above the provider's message on the new card. The broker settles the first card before that check (it reads the project file through Effect; answers are refused synchronously), so its row still reads "Continued on <model>".
- `usageLimitAnswerRefusal` (`usage-limit-pause-request.ts`) refuses a malformed answer (no pick, a model not offered, an unsupported `thinkingLevel` against `choiceThinkingLevels`, Wait for reset without a reset time) before the broker resolves. Continue persists `setThinkingLevel(..., { forRun })` alongside `setModel` without changing Pi's global `defaultThinkingLevel` (#689, revision 40).
- Hidden QA of the pause needs `OPENWAGGLE_AUTOMATION_FIRST_PARTY_EXTENSIONS=1` beside the fixture's `OPENWAGGLE_AUTOMATION_PI_EXTENSIONS`: under automation `configuredExtensionFactories` (`pi-provider-resources.ts`) drops the inline factories, the pause extension included, and the Run fails with the usage-limit card instead of pausing.
- The grouped notice is in `NeedsYouNotices` (`desktop-notifications/needs-you-notices.ts`), which owns every Needs you for a parked request: id `usage-limit:<provider>`, target `{ kind: 'usage-limit', provider, sessionId: <oldest waiting> }`. The presenter re-shows a standing one silently.
- The card (`UsageLimitPauseRibbon.tsx`) is a lazy chunk under the prompt rail's rule: it takes chat-surface values from `USAGE_LIMIT_PAUSE_HOST` (`lib/usage-limit-pause-host.ts`), and `scripts/__tests__/renderer-usage-limit-pause-chunk-imports.unit.test.ts` names a forbidden import. The host carries hooks, unlike the prompt rail's: the loader installs it once (`installUsageLimitPauseHost`) into a module binding, because the React Compiler (`check:react-compiler`, run by `check` and CI but not by `check:changed` or `verify`) refuses `host.useX()` on a prop as a hook that may change between renders. Eager it cost about 8.7 KB of `renderer.chat-surface.bytes`. The retry status text (`retryStatusLabel(wait, now)`) lives in `chat-status-row-model.ts` (initial graph) for the same budget. Since #735 the `retry-status` row carries `{attempt, wait}` with a required `endsAt`, and `RetryStatusRow` (`AgentLoopStatusRow.tsx`) ticks it every second while mounted, never for a `retriesAt` wait; at zero it drops the time ("…, retrying…"). The card imports at runtime only `react` and `desktop-notification-copy`: the preferences store reaches it through the host (`host.usePreferencesStore`) and `shownResumeAt` lives in `usage-limit-pause-answers.ts`.
- While a pause waits unanswered, the status row shows no "Thinking" (`waitsOnUsageLimitPause`). The wait the person chose carries `retriesAt` on `auto_retry_start` and reads "Waiting for the usage limit to reset, retrying at 14:32" ("Mon 14:32" on another day, `usageLimitRetryTime`, pinned to `formatUsageLimitReset` by a test): that wait does not tick, so it names the clock time. Inferring the wait from its length failed: Codex's "Try again in ~1 min" is shorter than a rate-limit wait.

## Dropped provider connections are `connection-reset` (December 2026)

- A Worker Run on anthropic failed after `Request timed out.` twice, then `terminated: read ECONNRESET` four times (Pi retried each), and showed "Something went wrong": only a bare `terminated` matched (`provider-unavailable`), so the prefixed form was `unknown`. `connection-reset` ("The connection to the provider dropped") now takes a connection cut or timed out after the request went out: `terminated` and `terminated:…`, `ECONNRESET`, `ECONNABORTED`, `EPIPE`, a bare `ETIMEDOUT` (a read timeout; `connect ETIMEDOUT` never sent the request and stays `provider-unavailable`, PR #618 review), `socket hang up`, `other side closed`, `connection reset`, `Request timed out`, `stream ended before message_stop`. It is checked before `provider-unavailable`, which keeps refused, DNS, connect-timeout and `fetch failed` failures, so `fetch failed: read ECONNRESET` is a reset. `connection-corrupted` (TLS BAD_DECRYPT) stays separate. A new code also goes in `USAGE_STATISTICS_FAILURE_CODES` (contract) and `AGENT_ERROR_CODES` (`functions/_lib/sentry-message.ts`); unit tests keep both equal to `ERROR_CODE_META`.

## Expired provider credentials, refused Title models, empty legacy files (#357, October 2026)

- AWS SSO expiry ("Token is expired. To refresh this SSO session run 'aws sso login'...") ended Runs
  with code `unknown`. `isExpiredCredentialMessage` (shared classifier) maps SSO, STS
  `ExpiredTokenException` and OAuth sign-in expiry to `session-expired` ("Provider credentials
  expired"), before the 401/403 rule. The AWS SDK refreshes an SSO token from its cached refresh
  token at most once per 30 s per SSO session (`lastRefreshAttemptTimes`); a request made meanwhile
  fails at once, so several Runs starting together all failed but one. `withExpiredCredentialRetry`
  (installed on both Bedrock stream functions in `pi-bundled-bedrock.ts`) re-sends a request that
  failed on expired credentials before it streamed anything, once, after 2 s, and first calls
  `clearBedrockClients()`: since the v1 performance work the patched transport reuses one client
  per configuration (see Pi Runtime Memory), so without that the retry would reuse the failing
  credential provider. Bedrock emits `start` only after
  `client.send` returns, so a credential failure is always the first event.
- Keys replaced in the shared AWS files (`~/.aws/credentials`, `~/.aws/config`, or the
  `AWS_SHARED_CREDENTIALS_FILE` / `AWS_CONFIG_FILE` paths) were not picked up until restart: the
  AWS SDK caches those files per process (`filePromises` in `@smithy/core/config`), so a new
  client read the old keys again. Two paths: temporary STS keys a login tool rewrites (saml2aws)
  fail as `ExpiredTokenException` and are retried after 2 s; a long-term IAM key a script rotated
  and deleted fails as `UnrecognizedClientException`, is not retried, drops the clients, and the
  next request uses the new key. The pi-ai patch gives each new client `credentialDefaultProvider:
  defaultProvider({ ...init, ignoreCache: true })`: the files are read again whenever a client
  resolves credentials, so once per client for static keys and on each refresh (about hourly) for
  SSO or assume-role, never per request; pi-ai 1.12.0 pins `@aws-sdk/credential-provider-node`
  3.972.82 while its Bedrock client takes `^3.972.82`, so a root (not pi-ai-scoped) `overrides`
  entry keeps one copy; scoped under pi-ai it left the client a nested older copy (until 1.6.0 a
  `packageExtensions` entry added it), and
  `pi-bedrock-rotated-credentials.unit.test.ts` checks both resolve to one copy. A retry that also
  fails on its credentials (expired or refused) drops the clients again, before the Run sees the
  failure; that saves the next request a failed attempt and the 2 s retry. Dropping is Host-wide
  (`clearBedrockClients`): every profile's client re-resolves credentials and reconnects. Same
  approach as the proposed upstream fix for Pi #11221; drop both on the Pi upgrade that has it.

## Filed under "Pi Runtime Memory"

- Pi 1.2.0's Sign in with ChatGPT (`openai-chatgpt`) sends OpenAI a stable installation ID and reads it from `ModelRuntime.login`'s fourth argument, `LoginOptions.getDeviceId`. Without it the flow throws "requires a device ID (UUID) for this installation" before opening the browser. `pi-provider-oauth-service.ts` passes `getDeviceId: () => settingsManager.getOrCreateDeviceId()` from `createOpenWaggleGlobalPiSettingsManager()` and flushes it, so the ID lives in `~/.pi/agent/settings.json` as Pi's own login stores it. `SettingsManager.flush()` never rejects: a failed write is only reported by `drainErrors()`, which the sign-in logs. `LoginOptions.agentName` (OpenAI's agent name hint) is not passed, so OpenAI's consent screen still says "Pi". Check new `LoginOptions` fields on every Pi upgrade.

## Filed under "Product And UX Memory"

- Provider auth UI is method-based. Keep provider-level availability separate from API-key configured state and OAuth connected state.

## Provider sign-in runs in the Session Host (revision 35, ADR 0079)

- `auth:*` are Host UI channels (`host-ui-machine-channels/provider-sign-in.ts`); the window relays them with `hostHandle`. The flows are `src/main/auth/provider-sign-in-flows.ts`, the Host operations `provider-sign-in-operations.ts`. A status goes out as the sessionless `provider-sign-in-status` event, which GUI main relays on `auth:oauth-status`. The sign-in page and a device code's page are a `client-request` (`requestClientAction`, purpose `provider-sign-in`); with no desktop app connected nothing opens, and the status still carries the link. `provider-connected` is recorded by the Host's recorder; so does the first-run dialog's **Connect Ollama** (`first-run-setup-operations.ts`).
- `auth:start-oauth` stays open for the whole sign-in over its per-call Host UI connection (host-ui-v1 has no response timeout). When that connection closes (the app quit), the Host interrupts the call and the flow stops, as it did when the app's process ended; without that a reopened app found "A sign-in attempt is already in progress" until Pi's callback wait ran out.
- No channel reads the current status, so `auth:get-account-infos`, which every window calls when it loads, publishes the last status of each sign-in still in progress. A window opened during a sign-in then shows its prompt and **Copy sign-in link**.
- The expiry checks (`startAuthLifecycle`) run in the Host while a desktop app holds the unscoped subscription (`isDesktopAppConnected`, polled each second): the first check 15 s after one connects, stopped 2 s after the last leaves, so a Host started by a Scheduled task never builds a Pi model runtime for them. `auth:get-account-info(s)` are read-only channels although Pi's `getAuth` may refresh an expired token: a repeat is harmless.
- While the Host drains for an update or `host stop --wait`, its settling channels (`HOST_UI_REVISION_35_PROVIDER_SIGN_IN_SETTLING_CHANNELS`) still run: `auth:submit-code` and `auth:cancel-oauth` end a sign-in that holds the drain open, and `auth:set-api-key`, `auth:disconnect`, `web-search:save-key` and `web-search:remove-key` are one short write. A new `auth:start-oauth` is refused with `host_draining`, since it would hold the drain open; this is the one change from when sign-in ran in the window. Settings shows the Host's reason without Electron's IPC prefix ("The Session Host is stopping … try again once it has stopped.").
- A draining Host still refuses `providers:get-models` (it loads Pi resources), so the catalog read that follows a key write fails then. `auth:set-api-key` answers the provider's `ProviderCredentialState`, read from the model runtime that wrote `auth.json` (no extension loaded: an extension provider's environment key is missed until the catalog reloads), and `updateApiKey` puts it in the row before reloading. A catalog load that fails in a way waiting heals (`sessionHostFailureHealsByWaiting`) keeps a list the store already holds without setting `loadError`, so Connections does not show "Failed to load providers" over a working list. Only when the held list is the one the load asked for (`loadedCatalog`: scope and project of the last successful load): the startup `available` list held when Settings first asks for `all`, or another project's list, still sets `loadError`, and `ensureFullProviderCatalog` asks again until an `all` list has loaded. Without that, Connections opened first during a drain showed only the runnable providers, with no error and no Retry.
- Cancel and a closed caller differ: cancel logs the provider out, even when Pi saved a credential after it; a caller that went away (the app quit) only stops waiting, so a credential Pi still saved stays. A submitted answer sets the sign-in's latest status back to in-progress, so a window opened after it does not ask again.

## Pi services are read once provider availability settles (Pi 1.7.0, #603)

- `createAgentSessionServices` awaits `modelRuntime.refresh()`, but the fire-and-forget refresh that `registerProvider` and `registerNativeProvider` start can claim a later availability sequence (each refresh awaits a `models.json` read first). The awaited pass then applies nothing, and the snapshot still lacks a provider that Pi did not mark configured early: a native extension provider whose key comes from `auth.apiKey.resolve`, with no stored credential. Read at once, the catalog listed the provider as signed out without its models, and the composer refused the send with "<Model> needs a sign-in to <provider>". Built-in providers are not affected; the QA faux provider (`OPENWAGGLE_AUTOMATION_PI_EXTENSIONS`) was, about 1 launch in 10 to 40.
- Every OpenWaggle services build goes through `createSettledAgentSessionServices` (`pi-settled-session-services.ts`): it wraps `modelRuntime.refresh` before Pi sees the runtime, and after `createAgentSessionServices` returns it waits for every refresh still running, and for those they start, up to `PI_PROVIDER_AVAILABILITY_SETTLE_TIMEOUT_MS` (3 s). The wait is usually 0 ms (p95 0.14 ms, max 0.75 ms over 100 builds). A build that ran out of time logs a warning and reports `availabilitySettled: false`: the catalog then shows the slow provider signed out, and `ProviderServiceLive`'s cache does not keep it, so the next read builds again.
- The window's catalog is reloaded only when a setting, sign-in or extension changes, so a send (`sessionModelSendError`) reads the catalog again before refusing a model, and so do compacting, a branch switch from the sidebar or the tree, and a branch summary (`sessionModelActionableAfterReload`). A tree selection made while that read runs drops the earlier one. That read waits for the newest catalog load to settle (`newestCatalogLoadSettled`, `provider-catalog-loads.ts`), not only its own: a load returns early once a newer one (a recovery or resync reload) replaces it, and the check then read the catalog it was meant to replace and refused a model once.
- A window also reads its catalog again on focus while it needs to (`useCatalogRereadOnFocus` in
  `ComposerModelPicker`, `rereadProviderCatalog`): its last load failed, or the composer's model is
  missing from its catalog or unavailable, as after a sign-in in the other window or the `pi` CLI.
  A window whose catalog runs its model never reads (a read that misses the Host's 10 s cache builds
  a Pi runtime; read on every focus, a Run streaming in the other window showed gaps over 200 ms
  (up to 540 ms) in 3 of 10 one-minute runs, none in 10 without). The re-read shares one read in flight, skips before the
  first load settles and while a load runs, gives way to a load started meanwhile
  (`catalogLoadsStartedCount`), and writes the store only when the read differs from the held list
  (JSON compare, 0.1 ms on 555 models) or replaces a failed load; a failed re-read keeps the list.
  `pi-provider-catalog-availability.unit.test.ts` checks the catalog of a keyless provider an
  extension registers, end to end; it does not catch removing the wait (0 of 15 runs), the gated
  test does.
- `pi-settled-session-services.unit.test.ts` holds the race in order with gates (the extension's provider refresh held, then the awaited pass's key lookup held until the newer pass has started); removing the wait fails it every time. To count the race without the gates, build the catalog 40 times in 6 parallel processes with an inline extension that registers such a provider and read `getProviderAuthStatus` right after each build.

## Filed under "Access Modes And Authorization Memory"

- Default models are deliberate (ADR 0074). `Settings.selectedModel` is the app-wide **Default
  model**; `selectedModelsByProject` (SQLite `settings_store`, keyed by `canonicalProjectPath`)
  holds only personal **Project default models**, set in Settings > Connections > Default model;
  the shared one is the top-level `defaultModel` in `.openwaggle/settings.json`, parsed leniently
  (`parseProjectDefaultModel`: an invalid value is logged and dropped, the file still loads;
  `getProjectPreferences` flags it `sharedDefaultModelInvalid` so Settings shows it to clear, and
  Session start never applies it), in the project folder's own file, like `providers` (not
  `projectSettingsKey`, which sends a monorepo package to the repository root, nor
  `resolveOwningProjectPath`, which would split it from the `providers` it is checked against).
  The write (`setProjectDefaultModel` through `project-config:set-preferences`
  `sharedDefaultModel`) and the Settings read use the validated real path; Session start reads the
  lifecycle project path; both name the same file. Clearing it when absent writes nothing. A write
  touching both stores writes the file first, so a malformed file fails before the personal
  change; a personal-only clear skips the folder check, so a deleted folder's row can be cleared.
  The renderer resolves `projectPathAliases` before reading `selectedModelsByProject`. Never nest
  it in `providers` or reuse `preferences.model`: older builds reject the former and
  migrate-then-strip the latter. Composer picks never write a default (no
  Session open: `setDraftSelectedModel(model, projectPath)` starts the draft); the provider-store
  catalog load and `loadProjectPreferences` never persist a model. One resolver,
  `resolveDefaultModel` (`@shared/utils/default-model-resolution`): personal, shared, app-wide,
  built-in, skipping a model whose provider the restriction refuses or that Pi does not report
  available (`projectModelAvailability`, a ProviderService `getAll(projectPath)` read; a failed
  or empty read treats all as available, like the renderer's `catalogAvailability`); Enabled
  models never disqualify a default. `ProviderServiceLive` keeps each catalog 10 s
  (`createProviderCatalogCache` in `pi-provider-service.ts`, not its own module, which put
  `main.startup.modules` over its budget; building a catalog builds a Pi runtime, 35-120 ms),
  keyed by project path, the OpenWaggle extension selection, and the mtime and size of Pi's `auth.json`,
  `models.json` and `settings.json` plus the project's `.pi/` and `.openwaggle/settings.json`: a
  sign-in happens in the Host (Settings, from revision 35) or the `pi` CLI, and the file stamp, not
  an event, is what lets a cached catalog see it at once. A catalog built before Pi's provider
  availability settled is not kept (#603). Used only when no specialization, Agent definition or parent
  model exists, in `resolveSessionModels`, and by the
  renderer (`projectDefaultModel`) for the composer and the Settings **In use** column. Each In use
  row resolves with its own project's catalog (`projectProviderModelsQueryOptions`,
  `providers:get-models` with the `available` scope, keyed by the signed-in providers so a sign-in
  reads them again), since project extensions can add providers; the open project's row reuses the
  provider store's catalog. Not a Host-resolved field on `project-config:get-preferences`: the
  window awaits that read at startup (`loadSettings`) and would then wait for a Pi catalog, and a
  second argument would need a Host UI revision. The composer's `projectSharedDefaultModel` is
  read again whenever a draft is shown and on window focus while one is
  (`useSharedDefaultModelRefresh`), so a `git pull` that changes `defaultModel` reaches the label
  the Host applies; `loadProjectPreferences` drops a read overtaken by a newer read (a project
  switch reads again, so a late read of the previous project never lands). A shared write bumps
  its own counter, so a read it overtook keeps the write's shared default but still applies its
  `providers`. A read that throws (an unreadable file) leaves the provider store as it was for the
  same project, and clears it for a different one (never another project's values); a missing
  file (`null`) clears it. **Remove** asks in the row before it clears a shared value, as an alert
  with focus on the confirm button, back on Remove after Cancel, and on the section heading once
  the row is gone; a failed removal leaves focus where it was. MCP's server Remove does the same,
  landing on the Servers heading. **None** in the Shared column and a personal-only Remove do not
  ask. Closing the project clears its file-side settings from the provider store. When no
  default resolves, `projectDefaultModel` reports `derived`: `enabled-model`, `app-wide` (no
  allowed enabled model, so the Host keeps the app-wide one), or `none` (empty, or refused by the
  restriction: the Host fails the launch). In use reads "No model available · No enabled model
  from an allowed provider" for `none`; the composer reads "Select model"; an empty All projects
  select shows a disabled "No default set" option (the built-in `DEFAULT_MODEL_REF` is `''`). The
  upgrade clears `selectedModelsByProject` once (`clearImplicitProjectDefaultModels`, marker
  `projectDefaultModelsCleared`, not a ledger migration); `preferences.model` is no longer read and
  the file writer still strips it. `authorizationMode` stays repo-local; `thinkingLevel` is never
  a project preference (it is Session state, see below).
- A Session's model lives in its execution profile (`session_execution_profiles.profile_json` `$.modelId`)
  and changes through the Host-owned `sessions:set-model` channel, which refuses
  (`session_run_active`) while a Run is starting, active, or stopping, or through a `message` or
  `start` that starts a Run on an idle Session with `input.modelId` (Local Session revision 34; the
  Hive tool's and MCP's `model`, the CLI's `--model`), written by `persistRunStartSettings` in the
  transaction that admits the Run, exactly like a `thinkingLevel`. Before this only the
  thinking level could be set that way: the Hive tool accepted a `model` on `start`/`message` but
  dropped it silently, so a parent could not move a Worker off a provider that failed its Run
  (OpenRouter 402) without cancelling it and spawning a new one. A queued `message`, `follow_up`,
  `steer` and `replace` refuse a model (`model_requires_idle_session`).
  The first Run in a discovered Pi Session nobody opened projects it and continues with the Pi
  file's model (ADR 0051), which would overwrite the model the message set: the executor passes
  `intent.modelId` as `RunStartChoice.modelId`, so `continueWithPiSessionSettings` keeps it and
  only clamps the file's thinking level to it (`pi-session-discovered-run-settings.integration`). Classic and Waggle Runs read it
  once at Run start, so a switch reaches only the next Run, including queued follow-ups. The
  renderer records each Run's model from `agent_start.model` (`runModelBySessionId`) to explain the pending
  pick above the composer and keep the context meter on the running model. That map survives an
  `agent_end` with `willRetry` (the Run continues on the same model through the auto-retry wait) and is
  cleared on a terminal `agent_end`, a failed or cancelled `auto_retry_end`, or run completion. Sends and enqueues await
  `settledSessionModelWrites` first, because the Host, not the send payload, picks the model. A Session
  pick never rewrites a default model.
- The Session thinking level follows the model (ADR 0044 notes): `$.thinkingLevel` in the execution
  profile, set through `sessions:set-thinking-level`, read and clamped at Run start, and recorded by Pi
  as `thinking_level_change`. Messages, queued Follow-ups, and `AgentSendPayload` carry no thinking
  level, and Follow-ups carry no Run authorization override. `SqliteSessionSettingsRepository`
  checks the active Run in the same transaction as the write, so a model or thinking change is
  refused (`session_run_active`) while a Run is starting, active, or stopping, but allowed while
  the queue waits. A `message`/`start` level is written with the Run's admission
  (`persistRunStartSettings`, same transaction as the starting Run). A desktop pick also
  persists Pi's global default and publishes the sessionless `default-thinking-level-changed` Host
  event; a caller's `thinking` on create/launch/spawn or an idle-start `message`/`start` never does,
  and extensions cannot set it (the broker refuses `thinkingLevel` in settings patches). A new
  Session starts from Pi's *global* `defaultThinkingLevel`: a project-level Pi default is never
  read, so a draft pick always sticks. Renderer: `useSessionThinkingLevel(sessionId)` returns
  `{ level, setLevel, canChange }` (a draft, `null`, reads/writes Pi's default). First send
  creates the Session at the level the draft shows (`draftThinkingLevel`: pending pick, else the
  default query) through the 4th `sessions:create` argument, sent as
  `specialization.thinkingLevel`, which never writes Pi's default; there is no module-global
  draft pick to go stale. First send locks the draft (`lockDraftForFirstSend`, `isMaterializing`)
  before its first await and reads the level only after `settledThinkingLevelWrites`, from the
  query cache (`readDefaultThinkingLevel`). A 4-argument `sessions:create` needs revision 21
  (`HOST_UI_REVISION_21_ARGUMENT_COUNTS` in `requiredHostUiRevision`). `useSessionSettingsChangeable(sessionId)` is the shared picker gate:
  false while a Run starts (first send from the moment `createSession` resolves, foreground send,
  worktree launch, or a queue action whose outcome was `started-run`, kept in
  `queued-run-start-store` until that Run's `agent_start`/settlement, or until a Host resync
  re-reads the Session's queue as idle: `reconcileQueuedRunStarts`), while the queue snapshot
  reports `activeRunId` (Runs started anywhere: CLI, other windows, agents), runs, or finishes
  (terminal `agent_end` or a failed `auto_retry_end` until the final `run-completed`). Sends,
  enqueues, draft creates, and every queue change that can start a Run (resume, `queue-adopt`,
  edit save/cancel, withdrawing a running queue's head) await `settledSessionSettingWrites` inside
  `withForegroundSend` (`mutateMayStartRun`). Locked pickers use `aria-disabled` plus an
  `aria-describedby` reason and take focus back from a list or menu the lock closes.
- Every Host Session already had `$.thinkingLevel` in its execution profile before revision 21
  (written at creation or cutover, and required by `decodeSessionExecutionProfile`), but beta.5 Runs
  used the message's level, so that stored value was stale. Pi's entries hold what each Session last
  ran with. `migrateLegacyThinkingLevels` (`adapters/sqlite-legacy-thinking-level-migration.ts`)
  runs first in `startHostBackgroundServices`, before the Host listens: (1) beta.5's desktop pick
  `settings_store.thinkingLevel` becomes Pi's global default if valid and Pi names none
  (`ThinkingLevelDefaultService.getConfiguredDefault`, unlike `getDefault` which falls back);
  (2) once, gated by the `sessionThinkingLevelsRestored` settings_store marker, every profile's
  level becomes the last projected `thinking_level_change` on its active path
  (`last_active_node_id`, else the newest node, where Pi opens the file), else its stored level,
  else Pi's default. Pi records a level after clamping it to the model, so a restored `off` gives
  way to a higher legacy level (the desktop pick, else the stored level; a desktop pick of `off`
  keeps `off`), and the pick survives a later switch to a reasoning model (`sessionLevel`); (3) the
  desktop pick key is deleted only after both succeeded. Pi restores exactly that
  entry when no level is passed (`sdk.js` `hasThinkingEntry`), but every Run now passes the stored
  level, so without the backfill a Session would silently switch levels on its first Run after the
  upgrade. It is not a ledger migration on purpose: a new migration id raises
  `SESSION_HOST_SUPPORTED_MAX_MIGRATION_ID` and fences older binaries out of the database.
  Failures are logged and retried at the next Host start.
- `sessions:set-thinking-level` publishes `session-list-changed` as soon as the Session write
  commits, then writes Pi's default; a failed default write is logged and never reported as a failed
  Session change (`default-thinking-level-changed` is published only on success).

## Provider restrictions bind every surface that resolves a model (November 2026, ADR 0071)

`resolveProviderRestriction` (`@shared/utils/provider-restriction`) is the one resolver, used by
the main process, the renderer and the Settings form. Scope values are
`Record<providerId, boolean>` with the reserved `only` key carrying a non-empty id list that
closes the scope to exactly those providers; nearest containing path scope wins per provider, the
project file's `providers` key outranks all app scopes, and `projectPathAliases` keep a moved scope
matching. A model the caller named (GUI `specialization.modelId` — the desktop app passes its
pick explicitly at create — an Agent definition's `model`, CLI/MCP `--model`) is refused at the
lifecycle choke point (`session-lifecycle-model-enforcement.ts`, operation
`enforce-provider-restriction`); a derived one (global/project default, spawn inheritance, fork's
source model) re-derives to the first enabled model of an allowed provider, so cross-scope spawns
keep working. The Title model falls back to Automatic. The renderer resolves the composer's model for a new Session with the same default resolver and
restriction (`project-model-selection.ts` `projectDefaultModel`), because the GUI's pick is named
and would otherwise be refused; it never persists that result.
Never write a restriction into `enabledModels`: the picker is the intersection only.

Existing Sessions are held to the restriction too (ADR 0071, amended November 2026): a Session's
stored model counts as named. `sessionModelProviderRefusal` (`project-provider-restriction.ts`)
checks it, and the last-answering-model fallback a gone model would continue on, in the classic
Run preflight (`agent-run/preflight.ts`, outcome `invalid-model`, code `provider-restricted`),
in `compactAgentSession` and a summarizing `navigateAgentSessionTree` (never fork, clone or a
plain navigation: no model call, and a fork's model is derived) and, for agents inheriting the
Session model, in `resolveWaggleRunModels`. `sessions:set-model` refuses through
`sessionModelSwitchRefusal`, and so does a `message` or `start` naming a model
(`refuseUnusableRunStartModel` in `dispatchAdmittedSessionControlCommand`, before attachments
bind and before admission, failing with `SessionModelChangeRefusedError` code
`model_provider_restricted` and the sentence naming the provider), then refuses a model the project's catalog does not list (`ProviderService.isKnownModel`, `model_not_found`): `isSessionModelRunnable` would let that Run fall back to the model that answered last, the one the caller wanted to leave. The schema also requires a canonical `provider/model` ref, as `sessionModelArgumentSchema` does for the picker. The check is outside the
admission transaction; the Run preflight checks the stored model again at Run start. Titles go through `titleRequestWithinProviderRestrictions`: Automatic
follows the Session model, so a refused Session model gets an allowed explicit Title model standing
in for it, or no title. The lifecycle choke point alone missed every existing Session, so an
unarchived or long-lived Session kept billing a provider its project had since refused. A folder
`only` list closes that folder alone: keeping providers to one folder needs an app-wide block too
(the diagnosis found a user with only the folder scope). In Settings, turning `only` on seeds the
list from `effect.restriction` (what the scope resolves to now); seeding from explicit `true`
entries alone closed an untouched scope to `only: []`, refusing every provider.
- Settings > Connections never drops a refused provider action (QA round 2 of #599). A failed API key save or clear keeps the editor open with the key in the field and an alert under it (`KeyEditor`); a refused sign-in code, cancel or disconnect shows an alert in the provider's row (`OAuthProviderRow.attempt`), and a refused code stays in its field. The row alert lasts only while the sign-in state and connection it was refused in last, and a new sign-in clears it, so a refused cancel does not sit next to "Connected" once that sign-in finishes. All read the Host's sentence through `ipcFailureMessage`. Before, each was a `void` promise with no catch. `ConnectionsSection.host-refusal.component.test.tsx` covers them with the real Electron error text.
- A response's `metadata.selectedModel` is the nearest `model_change` on its branch (`createEntryModelSelection`). Pi appends `model_change` for a new file and, at a prompt, only when the selection or the recorded model is virtual (`_recordModelSelection`; `getBranchSelection` takes a physical response as its own selection). So after a switch between two physical models (`message`/`start --model`, or the desktop picker) the field keeps naming the old model while `message.model` names the new one. Its only reader, the composer's routed-model label, ignores physical selections. Matching Pi needs the catalog in the projection to tell a virtual `model_change`.
- Pi's per-provider default model (`defaultModelPerProvider`, the model `pi` starts on after a sign-in) is not exported; `pi-default-models.ts` reads it through the public `createAgentSession`, in an in-memory Session with a runtime Proxy reporting one provider's models as the only runnable ones, asked twice in reverse order because a provider with no entry gets its first model. The catalog carries it as `defaultModelId`; `pi-default-models.unit.test.ts` pins Pi 1.11.0's answers (unchanged since 1.10.0) and checks the renderer's Pi id fixtures (`src/shared/__tests__/fixtures/pi-catalog-model-ids.ts`) against Pi's catalog; 1.10.0 dropped `claude-sonnet-4-5`. Never pick a "best" model by name sorting: reverse-alphabetical picked `claude-sonnet-5-5`, `o3-pro` and `gemma-4-31b-it` against Pi's `claude-opus-5-5`, `gpt-6.2-sol` and `gemini-4-argon`. `useAutomaticModels` (app root) turns on starting models whenever no enabled model can run, once per provider, so skipping the first-run dialog and connecting in Settings or with `pi` still leaves a model on (docs/specs/first-run-onboarding.md).

## Provider rate-limit waits are honoured and shared (#511, December 2026, ADR 0030 amendment)

- Pi's agent retry (`_prepareRetry`) waits `retryDelayMs(settings, attempt)`: 2, 4, 8 s, cap 60 s, no `Retry-After`. Its SDK-level retry (`provider-retry.js`) reads `retry-after-ms`/`retry-after` but runs only with `retry.provider.maxRetries`, which defaults to 0. Pi hands a response's status and headers only to extensions (`after_provider_response`, fired for 429s through `onErrorResponse` before the SDK throws), and calls `getRetrySettings()` afresh in `_willRetryAfterAgentEnd` and `_prepareRetry`.
- `src/main/adapters/pi/provider-rate-limit/`: `rate-limit-headers.ts` parses the wait (429 only; `retry-after-ms`, `Retry-After` seconds or HTTP date, then the reset of a limit whose `-remaining` is `0`: Anthropic RFC 3339 times, OpenAI durations like `6m0s`, `20ms`). `provider-rate-limit-extension.ts` is an inline extension `createPiRunSessionRuntime` adds to every Run: `message_end` of an error reply Pi will retry (`isRetryableAssistantError`) sets the Run's `retry.baseDelayMs` and `maxAgentDelayMs` to the wait through `settingsManager.applyOverrides` (each Run has its own SettingsManager), or `maxRetries: 0` plus a "try again in ~N min (at HH:MM)" line on the error (the `message_end` result replaces the message in place, so it is persisted) when the wait is over `PROVIDER_RATE_LIMIT_WAIT_CAP_MS` (2 min, 15 min since #735, see below); `before_provider_request` restores Pi's values and holds the request while `provider-backoff.ts`'s Host-wide record (provider id + base URL) has a wait, emitting `auto_retry_start` with `attempt: 0` and `rateLimitedBy`. Only requests with `ctx.signal` are held (an agent turn), so Pi's native compaction, which also calls `onPayload`, is never held where Stop could not end it.
- Like every Run extension factory, it is dropped in hidden automation unless `OPENWAGGLE_AUTOMATION_FIRST_PARTY_EXTENSIONS=1`: without it a QA run shows Pi's plain "Retrying (1/3) in 2s…" and ignores `Retry-After`. The extension is a plain `ExtensionFactory`, and `attach` takes a getter for the settings: run-lifecycle unit tests mock the session without `settingsManager` and call each extension factory as a function.
- Faux providers never call `onPayload` and always report status 200, so `before_provider_request` and a 429's headers need a real transport: `provider-rate-limit-extension.integration.test.ts` registers an `openai-completions` provider on a local HTTP server with `modelRuntime.registerProvider`.
- #735 (December 2026, ADR 0030 and 0092 amendments of 2026-12-26): the cap is 15 min. Over it, `providerWaitSentence` (`rate-limit-headers.ts`) adds "⟨Provider⟩ usage limit reached: resets in ~N h (⟨time⟩)." to a `rate-limited` reply, so the classifier reads `usage-limit-reached` and a classic Run pauses; any other class gets "⟨Provider⟩ asked to wait until ⟨time⟩ before the next request." (no limit, money or status words, so it keeps its class). The pause takes the exact reset from the headers, not the sentence: the rate-limit extension exposes `resetsAtOf(reply)` (keyed by `timestamp + errorMessage`), `classic-run.ts` creates the Run's rate-limit extension and hands `providerResetsAtOf` to `usage-limit-pause-extension`, and `createPiRunSessionRuntime` takes it as optional `rateLimits`. `rate-limit-headers.ts` warns once per 429 (logger `provider-rate-limit`) with allowlisted headers only (values cut at 120 chars, names over 80 dropped, at most 40). A 15-min hold ends nothing by itself: `before_provider_request` runs before the SDK timeout and undici's idle timeout (`httpIdleTimeoutMs`) covers only a request in flight.
- #735 answers: `{ choice: 'try-again' }` retries the step on the same model for any pause; `resumeAtUsageLimitReset` (default off, Settings > General) is the person's standing answer. `usage-limit-pause-resume.ts` arms a wall-clock wait (15 s steps, abort ends it) on each pause with `resumesAt` (usage limit only, reset ahead, at least 60 s after the Run's previous automatic resume), reads the switch when it fires, and settles with Wait for reset through `settleAgentLoopInteractionByHost` (no client reaches it). `deadlineDeferred` makes the broker's Run deadline recheck every 60 s while a resume is coming and the switch is on. The notice says "resuming at X" only when every Session in the group has a future `resumesAt` and the switch is on; there is no settings-change seam, so it refreshes at the next pause event. Local Session revision 41 (`sessions:usage-limit-resume-v1`). A Waggle turn on the over-cap text stays recoverable (`isRetryableAssistantError`), so the Waggle fails after two error turns, not one.

## Provider usage in the Session Summary (#511 part B, December 2026, ADR 0091)

- `providers:get-usage` (Host UI, revision 38, added before 38 shipped) answers a `ProviderUsageReport` or null (no reader → no Usage section). Readers live in `src/main/adapters/pi/provider-usage/`: `openai-codex` (`chatgpt.com/backend-api/wham/usage`, with `ChatGPT-Account-Id`), `anthropic` (OAuth → `api.anthropic.com/api/oauth/usage` with `anthropic-beta: oauth-2025-04-20`; anything else → the latest reply's `anthropic-ratelimit-*` rows, noted Host-wide by the part A extension's `after_provider_response`), `openrouter` (`openrouter.ai/api/v1/key`; never `/credits`, which answers zeros to an inference key).
- Pi 1.10's "Sign in with ChatGPT" is an OAuth credential on `openai` (token sharing, scope `chatgpt.tokens.use.direct`); the Codex client's sign-in is the legacy `openai-codex`. OpenAI refuses the `openai` token at `wham/usage` (`rejected_by_access_enforcement`, from OpenChamber's research, not tried here), so `openai` has no reader. OpenChamber's fallback reads the Codex CLI's `~/.codex/auth.json`; that is outside Pi's credentials and was not adopted.
- Credentials come from Pi's exported `readStoredCredential(providerId, authPath)`: a one-off read, no lock, no refresh. Never use `ModelRuntime.getAuth` here: it renews an OAuth token under the credential lock. An expired stored sign-in, or a 401, is reported (`sign-in-expired`, or `not-allowed` where the provider says so: Codex's `rejected_by_access_enforcement`, every OpenRouter 401) and nothing more is sent. A token the provider revoked before its stored expiry reads as `sign-in-expired`, but Pi does not renew it on the next message, since its timestamp has not passed: signing in again fixes it. API keys resolve through `resolveConfigValueOrThrow` (literal or `$VAR`; it is uncached), but a `!command` key is never run (`key-command`); with no stored key, the provider's environment variable (`OPENROUTER_API_KEY`).
- `endpoint-usage-reader.ts` holds the rules: `redirect: 'error'`, 15 s timeout, a 429 cooldown per credential fingerprint (`createUsageCooldowns`: `Retry-After` through part A's `providerRateLimitWaitMs`, else 5 min for Claude and 1 min otherwise, at least 10 s and capped at 1 h), reuse of the last read for 60 s (Summary polls) or 10 s (Refresh), one request in flight per credential, the last good rows kept, marked, on `rate-limited` and `unavailable`, and a refused credential (401 or 403) held, not sent again, until Pi stores another (a new fingerprint). Credentials and field parsing live in `usage-inputs.ts`; the Claude endpoint and the API-key header rows in `anthropic-usage.ts`. The Host UI operation is in `host-ui-provider-operation.ts`, and the startup-module budget is why the readers share files. The renderer polls every 5 min while the section is mounted (`queries/provider-usage.ts`).
- Tags are fixed in `@shared/domain/provider-usage-level` (80% near, 100% reached). The bar is decorative; the accessible value is a visually hidden `<meter>`, since React Doctor refuses `role="meter"` on a div.
- Fixture answers (`provider-usage/__tests__/fixtures/provider-usage-responses.ts`) come from OpenChamber's captures and the Codex CLI's decoded struct, not from an OpenWaggle credential; reading the maintainer's own accounts to record them needs the maintainer's approval.
- Hidden QA: automation drops every first-party extension factory, part A's rate-limit extension included (`pi-provider-resources.ts` `configuredExtensionFactories`), so an Anthropic API key's rows never fill in unless the app starts with `OPENWAGGLE_AUTOMATION_FIRST_PARTY_EXTENSIONS=1`. QA the headers path against a local Anthropic fixture: `models.json` `{"providers":{"anthropic":{"baseUrl":"http://127.0.0.1:<port>"}}}` plus an `api_key` in the QA profile's `auth.json`; the SDK posts to `/v1/messages`.
