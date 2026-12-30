# Usage statistics fields

This is the complete list of fields OpenWaggle **Usage statistics** may contain. The machine-readable definition is `src/shared/usage-statistics/contract.ts`; the statistics endpoint at `https://openwaggle.ai/api/v1/events` rejects any field or value not listed there, and this document must change with it. The user-facing privacy notice, `website/src/content/docs/configuration/usage-statistics.md`, must describe exactly this list. Decisions: ADR 0044 (no identifier), ADR 0045 (OpenWaggle endpoint, PostHog and Sentry), ADR 0046 (on by default).

## Sent with every event

| Field | Values |
|---|---|
| `version` | App version |
| `build_channel` | `stable`, `beta`, `rc`, `alpha` (Dev builds never send) |
| `update_channel` | `stable`, `beta`, `alpha` |
| `os` | `darwin`, `win32`, `linux` |
| `arch` | `x64`, `arm64` |
| `day` | UTC date; no time of day |
| `country` | Two-letter country code, added by the endpoint from Cloudflare's request data before it drops the IP; the app never sends it |

## Lifecycle events

| Event | Fields |
|---|---|
| `install.active` | `first_this_week`, `first_this_month`, `install_age` bucket (`0-7d`, `8-30d`, `31-90d`, `91-365d`, `>365d`), `entry_points` (any of `app`, `cli`, `agent`; the endpoint stores the combination as one value in contract order (app, cli, agent), e.g. `app+cli`, `app+agent`, `cli+agent`, `app+cli+agent`) |
| `install.new` | none; sent once, on an install's first report |
| `app.opened` | none |
| `update.installed` | `previous_version` |

The Session Host sends `install.active` at most once per UTC day, only on a day with at least one Run, and never when `CI` is set.

## Run events

| Event | Fields |
|---|---|
| `run.finished` | `entry_point` (`app`, `cli`, `agent`); `provider` and `model` (Pi built-in catalog IDs, otherwise `custom`); `thinking_level` (`off`, `minimal`, `low`, `medium`, `high`, `xhigh`, `max`); `access_mode` (`ask-for-approval`, `yolo`); `waggle` (boolean); `result` (`completed`, `failed`, `interrupted`); `failure_code`, only when `result` is `failed` (OpenWaggle's error classification code, one of `api-key-invalid`, `session-expired`, `insufficient-credits`, `usage-limit-reached`, `rate-limited`, `provider-down`, `model-not-found`, `provider-unavailable`, `connection-reset`, `connection-corrupted`, `session-not-found`, `no-project`, `persist-failed`, `context-overflow`, `runtime-package-manager-unavailable`, `pi-session-file-deleted`, `worktree-preparation-mismatch`, `workspace-setup-blocked`, `session-host-not-reached`, `session-host-unanswered`, `unknown`; never message text); `duration_s`; `input_tokens`; `output_tokens` |
| `run.compacted` | `mechanism` (`native`, `fallback`) |

## Visualization events

One `visualization.shown` per Inline visualization the app showed, sent when its frame ends, its source turns out to be unavailable, or the visualization leaves the transcript (ADR 0111). The window reduces what it saw to a structured summary on the person's machine; error messages, page source, file paths, URLs beyond a host name, Session ids and stack frames never leave it. A visualization scrolled past before it rendered, with no failure, sends nothing. It follows the Usage statistics switch and every fixed opt-out like every other event.

| Event | Fields |
|---|---|
| `visualization.shown` | `outcome` (`ok`: rendered with no failure; `errors`: it reported failures and kept running; `ended`: the host ended or marked its frame unresponsive; `unavailable`: its source could not be read); `end_reason`, only when `outcome` is `ended` (`navigated`, `protocol-lost`, `unresponsive`); `unavailable_reason`, only when `outcome` is `unavailable` (`invalid-path`, `missing`, `too-large`, `read-failed`, `session-missing`); `failure_kinds` (any of `script-error`, `unhandled-rejection`, `load-failed`, `request-refused`); `phases` (any of `load`, until the frame sees its first trusted pointer, key or touch event, and `interaction`, after it); `error_types` (built-in error constructors `Error`, `EvalError`, `RangeError`, `ReferenceError`, `SyntaxError`, `TypeError`, `URIError`, `AggregateError`, `DOMException`, anything else `other`); `error_categories` (any of `undefined-global`, `null-property-read`, `not-a-function`, `refused-request`, `failed-import`, `failed-resource`, `codex-only-api`, `other`, decided on the machine from the error's text, which is dropped); `libraries` (any of `d3`, `Chart`, `Plotly`, `mermaid`, `Sortable`, `L`, `maplibregl`, `THREE`, `lucide`, `echarts`, `Highcharts`, `vegaEmbed`, `anime`, `gsap`, `p5`, `katex`, `marked`, `hljs`, `Papa`, `jQuery`, `React`, `Vue`, `Alpine`, `Matter`, `Konva`, `math`, `dayjs`, `moment`, `Prism`, found in the source on the machine, and `other` for a script from anywhere else); `cdn_hosts` (any of `cdn.jsdelivr.net`, `fastly.jsdelivr.net`, `unpkg.com`, `esm.sh`, `esm.run`, `cdnjs.cloudflare.com`, `cdn.skypack.dev`, `ga.jspm.io`, `cdn.plot.ly`, `d3js.org`, `code.jquery.com`, `fonts.googleapis.com`, `fonts.gstatic.com`; any other host is `other`); `packages` (any of `alpinejs`, `animejs`, `chart.js`, `d3`, `dayjs`, `echarts`, `gsap`, `highcharts`, `highlight.js`, `jquery`, `katex`, `konva`, `leaflet`, `lucide`, `lucide-static`, `maplibre-gl`, `marked`, `matter-js`, `mathjs`, `mermaid`, `moment`, `p5`, `p5.js`, `papaparse`, `plotly.js`, `plotly.js-dist`, `plotly.js-dist-min`, `prismjs`, `react`, `sortable`, `sortablejs`, `three`, `three.js`, `vega-embed`, `vue`, read only from jsDelivr `npm/`, unpkg, esm.sh and cdnjs `ajax/libs/` URLs; any other package is `other`, a GitHub path gives none, and no version is ever sent); `provider` and `model` (as `run.finished`, only when the reply that showed it is known); `skill_version` (the visualize skill's published version, `1`, `2` or `3`; `2` is the short core with references of ADR 0111, `3` adds default 16px frame padding, `data-full-bleed` opt-out and layout warnings) |

Every field but `outcome` and `skill_version` is sent only when it has a value, and each list is sent only when it has items. The endpoint stores each list item as its own count, never joined to another field.

## Daily feature flags

Booleans for the day, sent with `install.active`: `worker_session`, `waggle`, `worktree`, `terminal`, `browser_preview`, `browser_agent_driven`, `project_action`, `inline_visualization`, `attachment`, `voice`, `fork_or_handoff`, `extensions_browsed` (the Browse tab of the Extensions page was shown; decision Q46). Plus:

- `mcp_servers`: MCP catalog IDs whose tools were called that day, otherwise `custom`; a server counts as a catalog server only when its name matches (`-` and `_` alike, as in Pi tool names) and its configuration, read when the call starts, launches exactly as the catalog entry
- `skills`: built-in skill names used that day, otherwise `custom`
- `extensions_enabled`: bucket (`0`, `1`, `2-5`, `>5`), no IDs

## Memory

Sent with `install.active` (#622 decision 18), as the day's last Run in the Session Host found them; absent from builds before Memory. Numbers and on/off states only: never note text, titles or search words.

- `memory_chats`: boolean, whether notes are on in Chats
- `memory_projects`: boolean, whether **Use my Personal notes in projects** is on
- `memory_notes`: bucket of how many Personal notes exist, expired ones included (`0`, `1-5`, `6-20`, `21-100`, `>100`); absent when the store could not be read
- `memory_saves`: bucket of notes the agent saved in the last 30 days, as Settings > Memory counts them (`0`, `1-5`, `6-20`, `21-100`, `>100`); absent when the Session Host's record of note changes could not be read
- `memory_saves_undone`: bucket of saves undone in the last 30 days, as Settings > Memory counts them (`0`, `1`, `2-5`, `>5`); absent when that record could not be read

`memory_saves` and `memory_saves_undone` come from the same record and the same 30 days, so the share of saves undone (decision 18's signal that the agent saves the wrong things) is estimated from the pair across installs. The save buckets are wider at the top because saves outnumber undos.
- `memory_provider`: the kind of provider that keeps notes (`comb`, `extension`, `mcp`), never its name

## Onboarding flags

Computed on the machine and sent once, as `install.onboarding`, after the install's first day ends: `provider_within_first_day`, `run_within_first_day`, `project_within_first_day`.

`install.onboarding` may also carry `heard_from`, the answer to the optional question "How did you hear about OpenWaggle?": one of `search`, `social`, `hacker_news`, `reddit`, `youtube`, `friend`, `github`, `newsletter`, `ai_assistant`, `other`. There is no free text. The [first-run dialog](first-run-onboarding.md) asks it on its last page, once, only while statistics are on and only for an install whose `install.onboarding` has not been sent; the choice is saved when the dialog closes. An install that predates statistics, or a profile that skips the dialog, is never asked. "Prefer not to say" and no choice send no `heard_from`. The answer stays in the GUI's `gui-heard-from.json`, where the Session Host reads it while `install.onboarding` is unsent; it is never read again after that, and turning statistics off deletes it. No other event carries it.

## Limits

The app bounds what one install sends for one UTC day: at most 20 `app.opened`, 5 `update.installed`, 150 Run events (`run.finished` and `run.compacted` together) and 100 `visualization.shown`, up to 32 entries each in `mcp_servers`, `skills` and every `visualization.shown` list. A day goes in one request of at most 300 events and 256 KiB, and a day too large for 256 KiB loses its latest Run and `visualization.shown` events first; events past a limit are dropped, never sent later. A day older than 35 days is dropped unsent, and each day is sent at most once: a request whose outcome is unknown is not repeated.

`failure_code` is the code the Run's terminal error classifies as, the same code the app shows the error by; `unknown` when the Run failed with no classified error. The endpoint refuses it on a Run that did not fail, and accepts a failed Run without it, as builds before the field send.

`access_mode` is the mode a Run resolved when it last asked for approval. A Run that never asked reports the mode it started under, from its own override, its Session's mode, the project default (from the project config, which a classic Run loads anyway and an explicit Waggle reads once when it starts; an unreadable one counts as `ask-for-approval`) and the global default, capped by the Session's execution ceiling. Grant and profile ceilings and revocations are consulted only when the Run asks for approval.

## Website

openwaggle.ai reports to the same PostHog project without cookies or local storage: page views, referring domain, channel (search, social, referral, direct), UTM tags, country, clicks on download and release links, and which install command (`install_command` or `homebrew_command`) a docs Copy button copied, never the copied text. A click on a Download button (a link to `/download`, which `functions/download.ts` redirects to the visitor's installer in the newest app release) counts as `release_asset`, even when the redirect ends on the installation page because no installer fits or no release was found; when the page itself pointed the button at the installation page (a phone, a tablet, a Chromebook), the click counts as `installation_page`. Search terms come from Google Search Console, which reports them in aggregate. To count visitors and link a landing page to a later download click on the same day, the endpoint derives a visitor key from a random salt that rotates every UTC day, the IP address and the browser's User-Agent; it never stores the IP or the salt beyond that day, so keys cannot be linked across days or back to an address. This applies to website visits only, never to app reports. The site's Content Security Policy in `website/public/_headers` allows only the statistics endpoint.

## Install script

`https://openwaggle.ai/install`, `/install/` and `/install.sh` are Pages Functions (`functions/install.ts`, `functions/install.sh.ts`, `functions/_lib/install-script.ts`), not `_redirects` rules, because Pages applies no `_redirects` rule to a path a Function serves. Every request, whatever its method, gets the same `302` to `https://raw.githubusercontent.com/OpenWaggle/OpenWaggle/main/scripts/install.sh` with `Cache-Control: no-store` and without the query string. Each `GET` that is not an obvious crawler (`isLikelyCrawler` in `bot-filter.ts`) sends one personless `install_script.fetch` event (constant `distinct_id`, `$process_person_profile: false`, `$geoip_disable: true`, the time of the fetch) through `waitUntil`, so PostHog never delays or breaks the redirect. Its properties: `ref`, the `?ref=` campaign tag lowercased when it matches `^[a-z0-9][a-z0-9-]{0,31}$`, `(invalid)` otherwise, and absent without `?ref=`; `client`, `curl` or `wget` from the User-Agent prefix, else `other`; and `country`, from Cloudflare's request data as for the website. The IP address and the User-Agent are never stored or forwarded. A terminal cannot send Do Not Track, so the privacy notice says plainly that these fetches are counted and how to fetch the raw script instead. The count includes re-runs that update, CI and scripts.

## Never sent

Prompts, model output, code, diffs, file paths, project, repository or branch names, custom provider, model, MCP server, extension or skill names, install, session, thread or turn identifiers, and error text. Error reports go to Sentry separately, scrubbed as described in ADR 0045.

## Provider attribution

When statistics are on, OpenWaggle labels its own OpenRouter requests `HTTP-Referer: https://openwaggle.ai` and `X-OpenRouter-Title: OpenWaggle`, so OpenRouter's public app rankings credit OpenWaggle. OpenWaggle sets these headers on its own requests and never writes its switch into Pi's global `~/.pi/agent/settings.json`. Pi's other product labels, NVIDIA's `X-BILLING-INVOKE-ORIGIN` and opencode's `x-opencode-client`, also name OpenWaggle, and `X-OpenRouter-Categories` is removed. When statistics are off, none of Pi's attribution headers are sent. Provider requests name Pi in their `User-Agent` (Pi version, operating system, runtime, architecture) either way, except GitHub Copilot requests, which send Copilot's own, and Claude subscription requests, which send Anthropic's command-line client `User-Agent` (`claude-cli`), and ChatGPT subscription requests also send `originator: pi`. Session titles, MCP sampling, Native compaction and codemode model calls carry no attribution; compaction and branch summaries carry the same labels as the conversation's requests. The `x-opencode-session` header Pi sends to opencode's provider is functional, not attribution, stays unchanged, and is listed in the privacy notice.

## Endpoint events and logs

- The endpoint writes one log line per request with the path (unknown paths as `(unknown)`, the three install script paths as `/install`, the Download redirect as `/download`), outcome (`accepted`, `rejected`, `forward_failed`, `skipped`, `error`), the name of a rejected field, accepted and rejected counts, status code and latency. It never logs the IP address, request headers or rejected values. Requests to `/events` are counted only in the daily buffered totals; requests to `/extensions` (the extension list) are only logged and send nothing to PostHog, whatever their method or outcome, though an exception in their handler still reports to Sentry, like any endpoint exception; other `/api/v1/` routes send an `endpoint.request` event with the same fields in their own single batch; the Download redirect sends nothing; the install script sends only its `install_script.fetch` event, and a skipped fetch (not a `GET`, a crawler, or PostHog not configured) or a failed one only its log line; unknown paths and methods are only logged.
- The endpoint accepts only requests shaped like the app's: one day per request, at most one each of `install.active`, `install.new` and `install.onboarding`, 20 `app.opened`, 5 `update.installed`, 150 `run.*` and 100 `visualization.shown` events. It requires the expected content type, rejects requests whose `Origin` is a web origin outside `/web`, and also `null` on `/events`, `/snapshot` and `/flush`, and forwards only to PostHog's and Sentry's EU hosts.
- A Cloudflare rate-limiting rule on `/api/v1/`, `/install` and `/download` processes client IP addresses for abuse protection only; the privacy notice lists it.
- Persistent request logging (Cloudflare Workers Logs or Logpush) stays off for the endpoint, because Cloudflare's automatic request metadata can include the client IP. The endpoint's own structured log lines, visible in Cloudflare's live log stream, never include it.
- Exceptions inside the endpoint go to Sentry.

## Storage

The endpoint never forwards a request as it arrived. It stores each accepted request as one short-lived buffer entry; the daily flush, triggered by the snapshot workflow, aggregates all buffered entries into counts per day, event, field and value (integers become a sum and a count per day, event and field) and forwards only those counts. A day's totals are sent once at least 5 reports of that day can be sent together, and in any case once the day is 2 full UTC days old, so a small install base gets its numbers two to three days after the day. Within a flush, a value, list item or integer sum is published only when at least 5 distinct reports contributed to it. Smaller values are merged into `(other)`, and when `(other)` would stand for fewer than 5 reports, the published values with the fewest reports are folded into it as well; if nothing remains, the breakdown is dropped and only the event total is published. Small integer sums are left out. A short lease makes overlapping flush calls unlikely; the workflow's concurrency group is the guarantee. Reports that lack a value count as their own group for the 5-report rule. Event totals are always published, so an aged day with fewer than 5 reports publishes only how many times each event happened. Facts that occur at most once per install in a UTC ISO week or UTC month are published per period instead of per day (`functions/_lib/flush-periods.ts`): `weekly.install.active` (an install's first `install.active` of the week, with `install_age`), `weekly.install.onboarding` (the first-day steps and `heard_from`) and `monthly.install.active` (total only). When a day is published, those rows of each entry are copied into a `period:` entry keyed from the buffer key; a week or month is published under the same rules once its last day is 2 full UTC days old, filed at 12:00 UTC on its first day. The daily totals leave those fields out, so no field is published for both a day and the period containing it. No period publishes a context field or country: every event of a report carries them daily, so a weekly breakdown by them could be subtracted from the days'. A period entry expires 45 days after its period ends. Each published row has a UUID derived from the exact set of reports it came from, and the flush records that set before sending, so a retried flush resends identical rows that PostHog deduplicates. A buffer entry holds one install's report for one day until it is flushed, at most 45 days after that day. A period entry holds the once-per-period rows of one install's day (onboarding steps, `heard_from`, `install_age`) until its week or month is published, at most 45 days after the period ends. While they wait, these are the only stored records that could single out an install, and the privacy notice says so. Requests to `/events` are counted only inside these buffered totals.

## Retention

- PostHog keeps statistics for the longest period the PostHog plan allows. They identify no one, so no shorter limit is required; the privacy notice states the period in effect.
- Sentry keeps error reports for the period its plan sets, and the privacy notice states it. Error reports can contain personal data that scrubbing missed, so a period longer than debugging needs must be justified in the notice.
