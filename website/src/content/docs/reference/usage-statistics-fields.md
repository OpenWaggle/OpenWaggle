---
title: "Usage statistics fields"
description: "Every event and field in OpenWaggle's anonymous usage statistics and error reports, with the limits the app and the endpoint apply."
section: "Reference"
kind: "reference"
---

This page lists every event, field and value that OpenWaggle's anonymous usage statistics and error reports can contain, and the limits on them. The statistics endpoint rejects any event, field or value that is not on this page. [Usage statistics and error reports](/docs/configuration/usage-statistics) explains why OpenWaggle sends them and how to turn them off.

## Fields on every event

| Field | Values |
| --- | --- |
| `version` | App version, such as `1.0.0` |
| `build_channel` | Channel of the build you run: `stable`, `beta`, `rc` or `alpha` |
| `update_channel` | Update channel you follow: `stable`, `beta` or `alpha` |
| `os` | `darwin` for macOS, `win32` for Windows, or `linux` |
| `arch` | CPU architecture: `x64` or `arm64` |
| `day` | UTC date, such as `2026-10-02`. Never a time of day |
| `country` | Two-letter country code, or `XX` when Cloudflare cannot tell. The endpoint adds it from the request and then drops your IP address. The app never sends it |

`version` and `previous_version` must be release versions, such as `1.2.3` or `1.2.3-beta.4`, at most 64 characters. The only suffixes are `-alpha.N`, `-beta.N` and `-rc.N`. The endpoint rejects any other shape.

## Install events

| Event | When the app sends it | Fields |
| --- | --- | --- |
| `install.new` | Once, with a new install's first report | None |
| `install.active` | At most once per UTC day, only on a day with at least one run | See [`install.active` fields](#installactive-fields) |
| `install.onboarding` | Once, after a new install's first day ends | `provider_within_first_day`, `run_within_first_day`, `project_within_first_day`, and `heard_from` when you answered |
| `app.opened` | Each time the app opens | None |
| `update.installed` | The first time a higher version runs | `previous_version` |

The three onboarding fields are `true` or `false`. The app works them out on your machine. Each says whether the install connected a provider, started a run, or opened a project during its first day.

`heard_from` is your answer to the optional question "How did you hear about OpenWaggle?", which the last page of the welcome dialog asks until a new install sends `install.onboarding`. No other event carries it.

| Answer in the app | `heard_from` |
| --- | --- |
| **Search engine** | `search` |
| **Social media** | `social` |
| **Hacker News** | `hacker_news` |
| **Reddit** | `reddit` |
| **YouTube** | `youtube` |
| **A friend or colleague** | `friend` |
| **GitHub** | `github` |
| **A newsletter or blog** | `newsletter` |
| **An AI assistant** | `ai_assistant` |
| **Other** | `other` |
| **Prefer not to say**, or no choice | Not sent |

A downgrade, or a channel switch that installs an older build, does not send `update.installed`.

### `install.active` fields

| Field | Values |
| --- | --- |
| `first_this_week` | `true` on the install's first active day of that week |
| `first_this_month` | `true` on the install's first active day of that month |
| `install_age` | `0-7d`, `8-30d`, `31-90d`, `91-365d` or `>365d` |
| `entry_points` | Where that day's runs started: any of `app` (the desktop app), `cli` (terminal commands) and `agent` (runs another agent started) |
| Feature flags | `true` for each [daily feature flag](#daily-feature-flags) the install used that day |
| `mcp_servers` | Catalog MCP servers whose tools the agent called that day, otherwise `custom` |
| `skills` | Built-in skills used that day, otherwise `custom` |
| `extensions_enabled` | Number of enabled extensions as a range: `0`, `1`, `2-5` or `>5`. Never their names |
| Memory fields | Whether notes are on and how many exist. See [Memory fields](#memory-fields) |

The app works out `first_this_week` and `first_this_month` on your machine, so the maintainer can count weekly and monthly active installs without an install ID.

The endpoint stores `entry_points` as one combined value, in the order `app`, `cli`, `agent`: for example `app+cli`, `app+agent`, `cli+agent` or `app+cli+agent`. The totals never show how many installs used more than one.

The app sends a feature flag, `mcp_servers` and `skills` only when they are `true` or not empty.

### Memory fields

These go with `install.active`. They describe Memory as the day's last run found it. They are numbers and on/off states only. Note text, titles and search words are never sent.

| Field | Values |
| --- | --- |
| `memory_chats` | `true` when notes are on in chats |
| `memory_projects` | `true` when **Use my Personal notes in projects** is on |
| `memory_notes` | Number of Personal notes, expired ones included, as a range: `0`, `1-5`, `6-20`, `21-100` or `>100` |
| `memory_saves` | Notes the agent saved in the last 30 days, as a range: `0`, `1-5`, `6-20`, `21-100` or `>100` |
| `memory_saves_undone` | Saves you undid in the last 30 days, as a range: `0`, `1`, `2-5` or `>5` |
| `memory_provider` | The kind of provider that keeps your notes: `comb` (built in), `extension` or `mcp`. Never its name |

The two save counts are the ones the [**Memory** page](/docs/using-openwaggle/sidebar#open-a-page) shows. The app leaves out `memory_notes` when it cannot read your notes, and `memory_saves` and `memory_saves_undone` when it cannot read its record of note changes. Versions before Memory send none of these fields.

## Run events

The app sends `run.finished` when a run ends.

| Field | Values |
| --- | --- |
| `entry_point` | Where the run started: `app`, `cli` or `agent` |
| `provider` | Provider ID from Pi's built-in catalog, such as `anthropic`, otherwise `custom` |
| `model` | Model ID from that provider's built-in catalog, such as `claude-sonnet-4-5`, otherwise `custom` |
| `thinking_level` | `off`, `minimal`, `low`, `medium`, `high`, `xhigh` or `max` |
| `access_mode` | `ask-for-approval` or `yolo` |
| `waggle` | `true` if the run was part of a Waggle conversation |
| `result` | `completed`, `failed` or `interrupted` |
| `failure_code` | Why a failed run failed, as one of the [failure codes](#failure-codes). Sent only when `result` is `failed` |
| `duration_s` | Run length in whole seconds, from 0 to 604,800 (one week) |
| `input_tokens` | Input token total for the run, from 0 to 1,000,000,000,000 |
| `output_tokens` | Output token total for the run, from 0 to 1,000,000,000,000 |

A provider outside the catalog makes both `provider` and `model` `custom`.

`access_mode` is the mode in force when the run last asked for approval. A run that never asked reports the mode it started under: its own override, its session's mode, the project default, or the global default, limited by the session's ceiling. A project config that cannot be read counts as `ask-for-approval`.

### Failure codes

`failure_code` is the code the app shows a failed run's error by. It is never the error's text. A failed run whose error matched no code sends `unknown`.

| Code | Failure |
| --- | --- |
| `api-key-invalid` | The provider refused the API key |
| `session-expired` | The provider credentials expired |
| `insufficient-credits` | The provider account has too few credits |
| `usage-limit-reached` | The plan's usage limit with the provider is used up until it resets |
| `rate-limited` | The provider rate-limited the request |
| `provider-down` | The provider answered with a server error or said it was overloaded |
| `model-not-found` | The provider does not have the model |
| `provider-unavailable` | The app could not reach the provider |
| `connection-reset` | The provider's connection dropped or timed out during the reply |
| `connection-corrupted` | Part of the reply failed its encryption check |
| `session-not-found` | The session no longer exists |
| `no-project` | Waggle started without a project |
| `persist-failed` | The reply finished but could not be saved |
| `context-overflow` | The conversation no longer fits the model's context window |
| `runtime-package-manager-unavailable` | npm could not run while Pi extensions loaded |
| `pi-session-file-deleted` | The session's Pi session file cannot be used |
| `worktree-preparation-mismatch` | The worktree no longer matches its saved preparation |
| `workspace-setup-blocked` | The workspace's setup had not finished |
| `session-host-not-reached` | The app could not reach its Session Host, so the message was not sent |
| `session-host-unanswered` | The Session Host did not answer the message, so it may not have been sent |
| `unknown` | Any other failure |

The app sends `run.compacted` when it compacts a conversation's context. Its one field, `mechanism`, is `native` when the model compacts its own context, or `fallback` for the portable summary.

## Visualization events

The app sends `visualization.shown` for each [inline visualization](/docs/using-openwaggle/visualizations) it showed. It sends the event when the visualization's frame ends, when its source turns out to be unavailable, or when the visualization leaves the conversation. A visualization you scrolled past before it rendered, with no failure, sends nothing.

The app works out every value on your machine. Error messages, page source, file paths, URLs beyond a host name, session IDs and stack traces never leave it.

| Field | Values |
| --- | --- |
| `outcome` | `ok` (it rendered with no failure), `errors` (it reported failures and kept running), `ended` (the app ended or marked its frame unresponsive) or `unavailable` (its source could not be read) |
| `end_reason` | Only when `outcome` is `ended`: `navigated`, `protocol-lost` or `unresponsive` |
| `unavailable_reason` | Only when `outcome` is `unavailable`: `invalid-path`, `missing`, `too-large`, `read-failed` or `session-missing` |
| `failure_kinds` | Any of `script-error`, `unhandled-rejection`, `load-failed` and `request-refused` |
| `phases` | When the failures happened: `load` (until you first click, press a key or touch the visualization), `interaction` (after that), or both |
| `error_types` | The built-in error classes `Error`, `EvalError`, `RangeError`, `ReferenceError`, `SyntaxError`, `TypeError`, `URIError`, `AggregateError` and `DOMException`. Any other class is `other` |
| `error_categories` | What each failure was: `undefined-global`, `null-property-read`, `not-a-function`, `refused-request`, `failed-import`, `failed-resource`, `codex-only-api` or `other`. The app picks one from the error's text and drops the text |
| `libraries` | Libraries the source uses, found on your machine: `d3`, `Chart`, `Plotly`, `mermaid`, `Sortable`, `L` (Leaflet), `maplibregl`, `THREE`, `lucide`, `echarts`, `Highcharts`, `vegaEmbed`, `anime`, `gsap`, `p5`, `katex`, `marked`, `hljs`, `Papa`, `jQuery`, `React`, `Vue`, `Alpine`, `Matter`, `Konva`, `math`, `dayjs`, `moment` and `Prism`. A script from anywhere else is `other` |
| `cdn_hosts` | The hosts it loads from, from a fixed list: `cdn.jsdelivr.net`, `fastly.jsdelivr.net`, `unpkg.com`, `esm.sh`, `esm.run`, `cdnjs.cloudflare.com`, `cdn.skypack.dev`, `ga.jspm.io`, `cdn.plot.ly`, `d3js.org`, `code.jquery.com`, `fonts.googleapis.com` and `fonts.gstatic.com`. Any other host is `other` |
| `packages` | Known library packages named in jsDelivr `npm/`, unpkg, esm.sh and cdnjs `ajax/libs/` URLs, from a fixed list: `alpinejs`, `animejs`, `chart.js`, `d3`, `dayjs`, `echarts`, `gsap`, `highcharts`, `highlight.js`, `jquery`, `katex`, `konva`, `leaflet`, `lucide`, `lucide-static`, `maplibre-gl`, `marked`, `matter-js`, `mathjs`, `mermaid`, `moment`, `p5`, `p5.js`, `papaparse`, `plotly.js`, `plotly.js-dist`, `plotly.js-dist-min`, `prismjs`, `react`, `sortable`, `sortablejs`, `three`, `three.js`, `vega-embed`, `vue`. Any other package is `other`. The version is never sent, and a GitHub path gives no entry |
| `provider`, `model` | The provider and model of the reply that showed it, as in `run.finished`. Sent only when the app knows the reply |
| `skill_version` | Which version of the built-in `visualize` skill this build gives the agent: `1`, `2` or `3`. This build sends `3` |

The app sends `end_reason`, `unavailable_reason`, the lists, `provider` and `model` only when they have a value. The endpoint counts each list item on its own, so the totals never show which libraries or errors came together.

## Daily feature flags

These go with `install.active`. The app sends a flag only when the install used that feature that day.

| Flag | Feature |
| --- | --- |
| `worker_session` | Worker sessions in a Hive |
| `waggle` | Waggle |
| `worktree` | Managed worktrees |
| `terminal` | The built-in terminal |
| `browser_preview` | The browser preview |
| `browser_agent_driven` | An agent driving the browser preview |
| `project_action` | Project actions |
| `inline_visualization` | Inline visualizations |
| `attachment` | Attachments on messages |
| `voice` | Voice input |
| `fork_or_handoff` | Forking a conversation or handing off a session |
| `extensions_browsed` | **Browse** on the **Extensions** page |

## Catalog values

Provider, model, MCP server and skill values outside the public catalogs become `custom`, in the app and again at the endpoint.

| Value | Catalog |
| --- | --- |
| `provider`, `model` | Pi's built-in providers and their models |
| `mcp_servers` | OpenWaggle's curated MCP catalog, by catalog name, such as `playwright` or `chrome-devtools` |
| `skills` | Skills built into OpenWaggle. Today that is only `visualize` |

An MCP server counts as a catalog server only when its name matches a catalog name, with `-` and `_` treated alike, and it runs exactly as the catalog installs it: the same command and arguments, or the same URL. Any other server is `custom`, including a server of your own that only shares a catalog name.

## Limits

| Limit | Value |
| --- | --- |
| `app.opened` | 20 events per day |
| `update.installed` | 5 events per day |
| Run events | 150 per day, `run.finished` and `run.compacted` together |
| `visualization.shown` | 100 per day |
| Install events | 1 per day each of `install.active`, `install.new` and `install.onboarding` |
| List entries | 32 in `mcp_servers`, 32 in `skills`, and 32 in each `visualization.shown` list |
| ID length | 128 characters, for a provider, model, server or skill ID |
| ID characters | Letters, digits, `.`, `_`, `:`, `/`, `@` and `-`, starting with a letter or digit |
| Request events | 300 in one request |
| Request size | 256 KiB |
| Oldest day | 35 days back, for what the app sends and what the endpoint accepts |
| Newest day | 1 day ahead of the endpoint's own UTC day |

The app drops events past a daily limit and never sends them later. A day too large for one request loses its latest run and `visualization.shown` events first. Each request covers one UTC day. A list such as `mcp_servers` may not repeat a value.

## Never sent

[What OpenWaggle collects and why](/docs/configuration/usage-statistics#what-openwaggle-collects-and-why) lists what usage statistics never contain.

## Error reports

An error report covers one of these:

- an error the app reports on purpose
- an error that nothing else handled, which the report tags as `unhandled`
- an Electron helper or renderer process that ended abnormally, reported only by its process type, exit reason and exit code

A report keeps only these fields:

| Field | Contents |
| --- | --- |
| Error type | The error's class name. A type defined by code outside the app, such as a Pi extension, becomes `Error` |
| Code | A short code, such as an HTTP status (`http-429`) or a Node.js code (`ECONNRESET`) |
| Process exit | For an Electron helper or renderer process that ended abnormally, its type, such as `GPU`, why it ended, such as `crashed`, and its exit code |
| Stack trace | Scrubbed as described below |
| Time and process | When it happened and which OpenWaggle process reported it |
| App | App version and build channel |
| Method | For an unhandled rejection from one of the app's own API calls, the method's name, such as `getSettings`, taken from OpenWaggle's own bridge |
| System | Operating system name and version, CPU architecture, and the Electron, Chrome and Node.js versions |

The app drops the message text of every report, because a message can quote your files, commands or model output. For a process that ended abnormally, the endpoint writes a new message from the process type, exit reason and exit code. The one exception is a handled error that the app reports as an application error, which it does only where the message cannot hold your content. Today that is two kinds of report. One is when the app's own visualization code fails, which sends a fixed message such as `Inline visualization request failed`, never an error from a visualization's page. The other is a startup failure: when the app or its Session Host fails to start, or the Session Host stops on an error, the app reports a summary built only from fixed values. It names the process, the type of each error in the chain, any Node.js error code, and, for a built-in Windows helper, the step it reached, its exit code and signal, and a Windows error code, for example `session-host: Error <- WindowsUserOnlySecurityError stage=compile exit=1`. Any other error type becomes `Error`, unless it is built in or one of the app's named startup errors. The summary never includes an error message, path or helper output.

### What the app replaces

Before a report leaves your machine, the app replaces:

| Placeholder | What it replaces |
| --- | --- |
| `~` | Your home directory, in each form listed below |
| `<tmp>` | macOS per-user temporary folders under `/var/folders`, and your temporary directory, such as Windows `%TEMP%` |
| `<scratch>` | OpenWaggle scratch and evidence folders |
| `<id>` | UUIDs, such as session and run IDs |
| `<hex>` | Other hexadecimal runs of 16 or more characters |
| `<external>` | Stack frames from code outside the app, such as a Pi extension, a worktree or any other folder |

The app recognizes your home directory as `/Users/<name>`, `/home/<name>`, `/var/home/<name>`, `/root`, `/System/Volumes/Data/Users/<name>`, `C:\Users\<name>` with either separator, `\Users\<name>` without a drive, `\\wsl.localhost\<distro>\home\<name>`, `\\wsl$\<distro>\home\<name>`, `\\wsl.localhost\<distro>\root`, and `/mnt/<drive>/Users/<name>`. A Windows name ends only at a separator, a character Windows forbids in names, or the end of a line, so the app replaces names with spaces or apostrophes whole.

An external frame keeps its file name only when the file is named `index`, as in `<external>/index.js`. The app drops its function and module names, and reduces debug information for that code the same way. Shared folders stay as they are: `/Users/Shared`, and `Public`, `Default`, `Default User` and `All Users` under `C:\Users`.

The app also removes user details, request data, the server name, breadcrumbs, the list of loaded modules, local variables and source lines. The locale, time zone, memory figures, boot and start times, and device name never leave. The app sends no screenshots or session replays, and native crash dumps stay on your machine.

Sentry's session tracking is off, and only error events leave the app. Before Sentry receives a report, the endpoint removes your IP address and applies the same scrubbing again. It forwards only error events, so session data, attachments, crash dumps and replays never reach Sentry. It drops any report it cannot scrub.

## Provider request headers

Pi labels requests to a few model providers with extra headers. The labels go to that provider with your request, never to OpenWaggle. The statistics switch decides them.

| Provider | Statistics on | Statistics off |
| --- | --- | --- |
| OpenRouter | `HTTP-Referer: https://openwaggle.ai` and `X-OpenRouter-Title: OpenWaggle` | None |
| NVIDIA NIM | `X-BILLING-INVOKE-ORIGIN: OpenWaggle` | None |
| opencode | `x-opencode-client: OpenWaggle` | None |

The OpenRouter labels let OpenRouter's public app rankings credit OpenWaggle. OpenWaggle removes the `X-OpenRouter-Categories` header that Pi would otherwise add. It leaves headers you configured yourself alone, and it never writes its switch into Pi's `~/.pi/agent/settings.json`. Setting `PI_TELEMETRY` to anything other than `1`, `true` or `yes` turns statistics off, and the requests then carry none of these labels.

Session titles, MCP sampling requests made for an MCP server, native compaction requests, and model calls from codemode scripts carry no labels. Conversation summaries made for compaction, and branch summaries, carry the same labels as the conversation's own requests.

These headers do not depend on the switch:

| Requests | Header |
| --- | --- |
| Most providers | `User-Agent` naming Pi, with the Pi version, operating system, runtime and processor architecture, such as `pi/1.7.0 (darwin; node/v24.0.0; arm64)` |
| Amazon Bedrock | `pi/1.7.0` added to the AWS SDK's own `User-Agent` |
| GitHub Copilot | Copilot's own `User-Agent` |
| Claude subscription | Anthropic's command-line client `User-Agent`, `claude-cli` |
| ChatGPT subscription | Pi's `User-Agent` and `originator: pi` |
| opencode | `x-opencode-session` with the Pi session ID, which opencode uses to tell sessions apart |

## Endpoint routes

The app sends statistics to `https://openwaggle.ai/api/v1/events` and error reports to `https://openwaggle.ai/api/v1/errors`. The endpoint is a Cloudflare Pages Function, deployed with the website.

The endpoint accepts only requests shaped like the app's own. It requires the expected JSON or Sentry envelope content type, and it forwards only to PostHog's and Sentry's EU hosts.

| Request `Origin` | `/web` | `/errors` | `/events` and the job routes |
| --- | --- | --- | --- |
| None, as the app sends statistics | Refused | Accepted | Accepted |
| `null` | Refused | Accepted, because Electron's network layer can send it | Refused |
| `https://openwaggle.ai` | Accepted | Refused | Refused |
| Any other `http` or `https` address | Refused | Refused | Refused |

`/web` accepts only beacons from openwaggle.ai pages. During development it also accepts a loopback page when the endpoint runs on loopback.

Web pages cannot send app requests anyway. The required content type makes the browser ask the endpoint first, in a CORS preflight, and the endpoint refuses it.

## Storage and publishing

The endpoint never forwards a statistics request as it arrived. It stores each accepted request in Cloudflare KV as one entry of counts, under a random key that ties it to no install and no arrival time. An entry holds one install's report for one UTC day. It stays until the daily job publishes it, and at most 45 days after its day ends. The expiry comes from the day, not from when the entry arrived.

Once a day, OpenWaggle's GitHub workflow runs an authenticated job that adds up each day's entries.

| Step | What happens |
| --- | --- |
| Totals | Counts for each event, field and value. A number field such as `duration_s` becomes a sum and a count |
| Publish time | A day goes out once at least 5 reports of that day can be added up, and in any case once the day is 2 full UTC days old |
| Threshold | A value, list item or number sum appears only when at least 5 distinct reports contributed to it |
| Small values | Merged into `(other)`. If `(other)` would stand for fewer than 5 reports, the next smallest values fold in too. If nothing is left, the job drops the breakdown |
| Missing values | Reports without a value, such as installs that did not use a feature, count as their own group for the threshold |
| Small sums | Left out |
| Event totals | Always published, so a 2-day-old day with fewer than 5 reports publishes only how many times each event happened |

A few facts happen at most once per install in a UTC week (Monday to Sunday) or a UTC month, so a week's or month's reports of them come from distinct installs. The job adds those up per week or month instead of per day, under the same threshold:

| Published event | From | Fields |
| --- | --- | --- |
| `weekly.install.active` | An install's first `install.active` of the week | Total and `install_age` |
| `weekly.install.onboarding` | `install.onboarding` | Total, the three first-day steps and `heard_from` |
| `monthly.install.active` | An install's first `install.active` of the month | Total only |

The daily totals leave these fields out and keep every other field, so no field is published for both a day and its week, where the difference would describe the few installs of the other days. No week or month publishes the version, channels, operating system, architecture or country, because every event of a report carries them in the daily totals. The monthly total has no breakdown, because its installs overlap the weeks'.

When the job publishes a day, it copies only those rows of each report into a weekly or monthly entry, under a key derived from the report's own key, so a retried flush writes the same entry again. A week or month goes out once its last day is 2 full UTC days old, filed at noon UTC on its first day. Reports of it that arrive later go out in a later batch and add to it. Weekly and monthly entries expire 45 days after their week or month ends.

Before it sends a batch, the job records the exact set of entries in a flush manifest. Each published row carries a UUID derived from that set of reports and from what the row counts, so a retried flush resends identical rows and PostHog drops the repeats. Once PostHog accepts the batch, the job deletes the entries. If a delete fails, it writes a small `flushed:` marker for that entry instead, so the entry is never published twice, and it keeps the manifest until every entry is deleted or marked. The markers and the manifest hold no counts and expire with their entries.

Each record in PostHog is a total for one field and value. Every total arrives under one fixed ID that all installs share, filed at noon UTC on its day, or on the first day of its week or month, with person profiles and PostHog's own location lookup turned off.

## Endpoint logs

The endpoint writes one log line for each request it handles, with only these fields:

| Field | Values |
| --- | --- |
| `path` | The route, `/install` for any of the [install script](#install-script-downloads) addresses, `/download` for the [Download buttons](#app-downloads), or `(unknown)` for a path it does not serve |
| `outcome` | `accepted`, `rejected`, `forward_failed`, `skipped` or `error` |
| `field` | The name of a rejected field |
| `accepted`, `rejected` | How many events it accepted and rejected |
| `status` | The HTTP status code |
| `latency_ms` | How long the request took |

It never logs your IP address, request headers, or the values you sent. The endpoint counts requests to `/events` only inside the daily totals, as `endpoint.requests`. Requests to `/extensions`, the extension list that **Browse** and the website's extensions page read, are only logged and send nothing to PostHog. Requests to the other `/api/v1/` routes also send an `endpoint.request` event with the same fields to PostHog. A download of the install script sends only its `install_script.fetch` event, and a Download button's redirect sends nothing. A request to a path it does not serve is only logged. Cloudflare's stored request logs stay off for the endpoint, because they can include the client IP address. Exceptions inside the endpoint go to Sentry.

## Website statistics

The openwaggle.ai website reports to the same endpoint, at `/api/v1/web`, and to the same PostHog project. For each visit it records:

| Item | Recorded as |
| --- | --- |
| Page views | The path and time, without query strings or fragments |
| Referrer | The referring page's origin and host name, such as `https://example.com`, never its path |
| Channel | `search`, `social`, `referral` or `direct` |
| Campaign | UTM tags in the link you followed |
| Country | Two-letter country code |
| Download clicks | The kind of link, never the link itself: `github_releases`, `release_asset`, `install_script` or `installation_page`. A click on a **Download** button counts as `release_asset`, even when it ends on the installation page |
| Install command copies | Which command a docs **Copy** button copied, never the text: `install_command` for the install script or `homebrew_command` for Homebrew. Other code blocks send nothing |

To count visitors, and to connect a landing page with a download click later that day, the endpoint derives a visitor key from your IP address, your browser's User-Agent, and a random salt for the current UTC day. PostHog receives the key, never the address or User-Agent. The salt expires at the next UTC midnight, or up to a minute later when the endpoint creates it in the last minute of a day, because Cloudflare KV keeps a value for at least a minute. The endpoint never uses a salt after its day ends. App reports never use a visitor key.

If Cloudflare KV is unavailable, the endpoint uses a salt kept only in the memory of that server instance for that day, and never writes it anywhere. Visitors served by different instances then get different keys, so the visitor count may run a little high.

The site's Content Security Policy allows only the statistics endpoint. The endpoint drops any beacon that carries `DNT: 1` or `Sec-GPC: 1`.

## App downloads

The website's **Download** buttons link to `https://openwaggle.ai/download`, which redirects with a `302` to the installer for your system in the newest app release on GitHub. The page's script adds `?platform=` with `mac-arm64`, `mac-x64`, `windows` or `linux`. Without it, the endpoint picks the installer from the `User-Agent` and `Sec-CH-UA-Platform` headers, and `Sec-CH-UA-Arch` when the browser sends it. It sends a phone, a tablet, a crawler or an unknown system to [Installation](/docs/getting-started/installation). It stores and forwards neither those headers nor your IP address, and it sends no event. The click itself is the page's `release_asset` download click, with the UTM tags of the page you clicked it on, even when the redirect ends on the installation page. Where the page already knows no installer fits, the button links to the installation page and the click counts as `installation_page`.

## Install script downloads

`{{install-url}}`, `/install/` and `/install.sh` redirect to the install script on GitHub with a `302`, without the query string. A Pages Function deployed with the endpoint answers them. For each `GET`, it sends one `install_script.fetch` event to the same PostHog project:

| Field | Values |
| --- | --- |
| `ref` | The `?ref=` campaign tag, lowercased: 1 to 32 letters, digits and `-`, starting with a letter or digit. Another value becomes `(invalid)`. Left out without `?ref=` |
| `client` | `curl` or `wget` when the User-Agent starts with `curl/` or `wget/`, otherwise `other` |
| `country` | Two-letter country code, or `XX` when Cloudflare cannot tell |

The endpoint reads the User-Agent only to set `client` and to skip obvious crawlers, and never stores or forwards it or your IP address. Each event carries the same fixed ID as the published totals and the time of the download, with person profiles and PostHog's own location lookup turned off. `HEAD` and other methods get the same redirect and are not counted. A terminal cannot send Do Not Track, so the count does not depend on it. The redirect never waits for PostHog. The event goes out after the response, and a failure shows only in the [log line](#endpoint-logs).
