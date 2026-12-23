# Source control

Change requests on GitHub and GitLab after ADR 0098 and ADR 0100 (issue #702): Provider credentials,
the change-request service and its drivers, Linked change requests, the agent's `pull_request_*`
tools, the Change request watch and the token a Run's shell gets.
Load when touching `services/source-control/`, `adapters/source-control/`,
`adapters/pi/pull-request-tools/`, `domain/change-request-watch/` or `session-host/change-request-watch-*`.
Git, worktrees and change-request creation from the Session Summary live in `git-and-worktrees.md`.

## Provider credentials (ADR 0098, #702)

- `services/source-control/provider-credential*.ts`: `resolveProviderCredential` tries a token saved in Settings, then the Host's environment (`GH_TOKEN`/`GITHUB_TOKEN` for github.com and `*.ghe.com`; `GH_ENTERPRISE_TOKEN` only for the host `GH_HOST` names), then `gh auth token` for the repository's remembered account, then the active one (no `--user`, which older gh lacks). CLI answers are cached 5 min (no sign-in 10 s); `invalidate(host, token)` drops only that token. Tokens are `Redacted`, and every failure and hint is built from source and account, never stderr.
- Saved tokens sit in `userData/source-control-tokens.host.json`, the MCP vault format sealed by the Host key (store `source-control-tokens`); Settings reads `savedAt` from the vault list, no settings key. A port joins the host as `..` in the entry name. `source-control:save-host-token|remove-host-token` are revision-40 channels routed through `host-ui-source-control-operation.ts` to the lazily loaded Git operations; refusals never echo the token.
- Every GitHub change-request read and write goes through `changeRequestService()` to the lazily loaded GitHub API driver (`github-change-requests-module.js`); GitLab uses the service over glab. Checkout alone stays on gh/glab (`checkoutChangeRequest`), so its sign-in failure says tokens do not count. ADR 0048 lives in `github-account-reads.ts`: a `cli` read answered not-found/forbidden (not SSO, rate limit or network) is tried once per other gh account via `credentialFor({ account })` (resolver `account`, read only), and the answering account is remembered (`rememberRepositoryAccount`, off the read's path); saved and environment tokens never retry. Their login comes from `provider-token-login.ts` (sha256-keyed, refusals kept 5 min), which Settings only reads: opening it asks no host. Settings checks a token only for a host its list shows as GitHub (`isDecidedGithubHost`). Caches carry no account, so credential changes call `invalidateAll`. The snapshot follower skips `readReported` changes and writes on `setImmediate`. Tests: `configureChangeRequestDrivers(drivers, { ttlMs: 0 })`.
- GitHub driver writes go through `session.mutate` (never repeated, ids-only selection, 'outcome not known' wording on lost answers); GraphQL repeats only `repeatable: true` documents with no `mutation`; a top-level FORBIDDEN/SAML null comes back as `reply.forbidden`; REST paths with empty/`.`/`..` segments are refused by client and driver.

## The agent's pull request tools (ADR 0100, #702 PR 2)

- Nine deferred tools in `adapters/pi/pull-request-tools/`. The main bundle holds registration, names, descriptions and schemas (`pull-request-tools-parameters.ts`); handlers load from `pull-request-tools-module.js`, which also holds the `source_control` tool's status and configure actions. The gh and glab CLI adapters load with `github-change-requests-module.js` behind a facade in `adapters/source-control/index.ts` that status reads build and never call.
- `source_control` and `pull_request_*` share one rules line (`SOURCE_CONTROL_RULE`, announced only by the source control extension). The first-turn prefix had 7 tokens of room for the Queen and varies by about 12 between runs here, so a new on-demand family shares or shortens an existing line. `tool_search` loads at most 8 matches, so a broad query never loads all nine.
- A handler gets the Host's services as a `backend` object and imports only types and declared peers. What the Session Host serves (`linkCreated`, `watches`) is installed into slots in `found-change-request-listener.ts`; a process without the Host answers null.
- Writes: `authorizePullRequestWrite` (requester `openwaggle:pull-requests`, capability `actions.execute`, resource `<grant>:<host>/<owner>/<name>#<n>`, with `@<head>` for merge and enable-auto-merge). No UI and not YOLO refuses. `invalidHeadPin` runs before any read: `trim()` on the pin once let spaces match every head.
- A URL target resolves through the ADR 0048 resolver, which also guesses (`host-name`, `repository-path`); `fromUrl` refuses those two sources, so a link in a comment cannot aim the agent's reads at an arbitrary host.
- A new link has no snapshot until its first read, so `startChangeRequestWatch` cannot tell a merged request; the tool refuses from the detail it just read.

## Change request watch (ADR 0100)

- Startup holds the due check, orchestration, delivery and persistence (`session-host/change-request-watch-{installer,poller,delivery}.ts`, `adapters/sqlite-change-request-watch-*.ts`, migration 102). Diffing and message writing (`domain/change-request-watch/`) ride in the lazy change-request module and use only the `@shared/schema` and `effect/Result` peers. A tick with nothing due loads nothing.
- The wake's transcript origin comes from `change_request_watch_wakes`, joined to the Run on `intent_json.idempotencyKey` and `callerId`, as `scheduled_task_runs` is. `recordWakeCaller` must run before the start request, or no wake shows as the Host's. A delivery that failed is finished with `wakeStarted`, since the Run may have committed.
- Delivery copies a Heartbeat's idle test and a Hive wake's authority: the latest Run's caller, re-checked with `messageCallerBlockReason`, mode only narrowed.
- A wake's text reaches a Run only through that origin, which is what marks the Run as having read outside content (`run-tool-record.ts`). Any path that sends the row's text again as a person's message loses the mark: three renderer paths skip a watch row for that reason, as they skip a Hive wake row: the error banner's Retry (`retryable-last-user-message.ts`), a stuck Worker card's Retry (`stuck-worker-send.ts`) and the prefill of "Edit from here" (`branch-from-message.ts`). A new resend path must skip it too.
- The message's "What to do" list (`watch-playbook.ts`) depends on the changes. A merge or close comes first and asks for no more work; every list keeps the line that says whose text is quoted.
- The message quotes strangers: logs are redacted through `WatchReads.redact`, one-line fields pass `watch-text.ts`, `quoted()` splits on every Unicode line break.

## A Run's shell gets `GH_TOKEN`

- Pi's spawn hook is synchronous, so the credential is added by wrapping `BashOperations.exec` (`agent-kernel/shell-provider-credential.ts`), which also owns `onData`: the literal token is replaced with `[redacted]` there, across chunk boundaries, before Pi stores the output. The repository is read once per Run, offline; the credential is resolved per command as a write through the resolver's cache.
