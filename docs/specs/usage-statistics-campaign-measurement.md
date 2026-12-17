# Measuring a campaign with anonymous usage statistics

Status: audit done (8 December 2026). The maintainer approved all four proposals and the install-command copy count the same day; each section below ends with what shipped. ADR 0044, ADR 0045, the privacy notice (`website/src/content/docs/configuration/usage-statistics.md`) and the fields reference changed with them. The audit describes the pipeline before those changes. [Reading the numbers](../usage-statistics-setup.md#reading-the-numbers) says what PostHog holds today and how to read it.

## Audit

Evidence: the last 40 runs of the Usage Statistics Snapshot workflow (29 October to 8 December 2026), the flush code in `functions/_lib/`, and the app's report builder (`src/main/domain/usage-statistics/usage-statistics-report.ts`).

- **1 to 4 installs report a day.** The app sends one request per install per UTC day, and the endpoint stores each as one entry. Every run flushed 0 to 7 entries and left 5 to 21 waiting, so no day has reached `FLUSH_MIN_DAY_ENTRIES` (5).
- **Every app day arrives 7 to 8 days late.** A day under 5 entries is published once it is 7 full UTC days old (`FLUSH_AGED_DAY_DAYS`), at the next daily run. GitHub starts the 05:23 UTC cron 6 to 12 hours late, which costs nothing more.
- **Only event totals reach PostHog.** With under 5 entries a day, `MIN_CONTRIBUTING_ENTRIES` withholds every breakdown and every sum. Exact today: installs that reported (`endpoint.requests` `_count`), installs that ran a run (`install.active` `_count`), new installs, installs whose first day ended, and event counts of opens, runs and updates.
- **Never published so far:** weekly and monthly actives (`first_this_week`, `first_this_month`), the onboarding steps, `install_age`, version, OS, country, provider, model, feature flags, and token and duration sums.
- **The runbook's weekly-actives insight was always empty** at this scale. It now explains the limit, and `bun run stats:report` shows a range instead: at least the busiest day, at most the sum of the days.
- **Easy misreading.** Each PostHog event of app statistics is one published total. An insight that counts events instead of adding up `count` returns the number of published rows.
- **No repository traffic.** `STATS_GITHUB_TOKEN` is not set, and every run logs it. `github.traffic` and `github.referrer` are empty.
- **Campaign to download.** A `download_click` carries UTM tags only when it happens on the page the campaign link opened. The home page's **Download OpenWaggle** button links to the installation page, and the downloads happen there, without tags. The daily visitor key links the two, which the report's website query does. Copying the install command, the main install path on macOS and Linux, was not counted at all. It is now (`install_command`, `homebrew_command`). Since 15 December 2026 the home page's button and the header's **Download** link go to `/download` (`functions/download.ts`), which redirects to the visitor's installer in the newest app release, so the click on the campaign's landing page is itself the `release_asset` download, with its UTM tags. It counts the click, not a finished download: a click whose redirect ends on the installation page (no installer for the system, or no release found) is still `release_asset`. The other platforms stay as secondary links under the button.
- **Campaign to install: no link.** Nothing connects a visit to an install, by design (ADR 0044).
- **Nothing found broken or silently dropping data.** No run failed or stalled. The flush matches the published rules. A report that arrives after its day was published goes out in its own batch and adds to that day, which is why insights must sum `count`.

## Proposal 1: weekly totals for once-per-week facts

Some values occur at most once per install per ISO week: `install.active` with `first_this_week = true`, `first_this_month = true` (once a month at most), `install.new` and `install.onboarding`. Among entries that hold one of them, distinct entries in one week are distinct installs. A weekly 5-entry threshold on those values therefore keeps the guarantee the daily one gives.

1. When the flush publishes an entry, it also writes a `wk:<monday>:<uuid>` KV entry with only those rows: `install_age` of a `first_this_week = true` day, `install.new`, and the three onboarding steps. It expires with the buffer entries.
2. Once the ISO week has ended and is 7 days old, the flush adds up the week's entries and publishes them under the same small-cell rules, filed at Monday 12:00 UTC.

This gives exact weekly actives from 5 weekly active installs instead of 5 a day, the weekly onboarding rate from 5 new installs a week, and retention by install age. It costs one more KV entry per install-week, a change to ADR 0044's "per-day counts", and the notice's "OpenWaggle's dashboard receives only daily totals".

Adding up a whole week of daily entries for every field would be simpler and is unsafe. One install's 5 busy days would pass the 5-entry rule alone and publish its provider, model and feature mix.

Shipped (`functions/_lib/flush-periods.ts`, `flush-period-flow.ts`), with these changes to the plan:

- `first_this_month` can be true twice in one ISO week that spans two months, so months get their own `period:month:` entries and `monthly.install.active`, a total with no breakdown: its installs overlap the weeks', and two overlapping breakdowns could be subtracted.
- Published as their own events, `weekly.install.active` (total and `install_age`), `weekly.install.onboarding` (steps and `heard_from`) and `monthly.install.active`, so daily insights do not double count.
- The daily totals no longer publish `first_this_week`, `first_this_month`, `install_age` or the onboarding steps. A field published for a day and for its week would let the week minus the day describe the few installs of the other days.
- No weekly breakdown of new installs by OS, version or country. Every event of a new install's first-day report carries those fields daily, so the week minus the days would describe a small day's new installs. Leaving them out of those reports' daily totals instead was tried and rejected in review: `_count` minus the published breakdown then reveals the left-out reports, such as one new install's number of app opens. New installs by OS and country appear daily once 5 new installs report a day.
- Period keys derive from the buffer key, so a resent day writes the same entry again. A day is not sent until its period entries are stored. A week or month goes out once its last day is aged (`FLUSH_AGED_DAY_DAYS`), from a call with no day left to send.
- Weekly actives are exact at any size, because event totals are always published.

Known limits of the small-cell rules, which apply per event and per value. Already true before this work: two events of the same installs on the same day (for example `install.active` and `install.new` by `os`) can in principle be subtracted once both pass the threshold, from about 10 installs a day. New with `heard_from`: the rules check each value and the entries lacking it, but not the entries that hold no value of an optional field, so `weekly.install.onboarding` `_count` minus its published `heard_from` values shows how many installs did not answer that week, never an answer. Only an optional single-choice field has this gap: a feature flag has one value, which the rule already checks against the entries lacking it, and MCP server or skill lists count items, not entries, so the difference is only a bound. Checking that group too (`isPublishableGroup` on the union of a breakdown's values) would close it at the cost of fewer `heard_from` breakdowns, an ADR 0044 decision.

## Proposal 2: an optional "How did you hear about OpenWaggle?" choice

One skippable question in onboarding, with fixed choices and no free text: search, social media, Hacker News, Reddit, YouTube, a friend or colleague, GitHub, a newsletter or blog, an AI assistant, other, prefer not to say. The app sends the answer once, as a field of `install.onboarding`.

It is the only install-side campaign signal that needs no identifier. It is self-reported, and under the small-cell rules it stays withheld below 5 new installs a day, so it pays off only with Proposal 1 or a larger install base. It reverses the "Deliberately not collected" entry in `usage-statistics-fields.md` and the notice's "The app asks no survey questions either", needs a contract field, onboarding UI and an app release, and the Electron QA that comes with UI.

Shipped as the optional `heard_from` field of `install.onboarding`, published weekly with Proposal 1. The app had no first-run flow then, so the question shipped as a dismissible card on the Welcome screen. It now sits on the last page of the [first-run dialog](first-run-onboarding.md), under the same rules (statistics on, `install.onboarding` unsent), and the dialog records the onboarding steps through the same observations. A profile that skips the dialog is not asked. The endpoint must be deployed before an app release that sends the field, since an older endpoint rejects unknown fields.

## Proposal 3: count install-script fetches, by campaign

`https://openwaggle.ai/install` is a `_redirects` rule, so nobody counts its fetches. A Pages Function on that path could count each fetch and redirect as today, with an optional `?ref=<source>` for campaign posts (`curl -fsSL "https://openwaggle.ai/install?ref=hn" | bash`), keeping no address or User-Agent.

That links a campaign to a terminal install attempt directly. The count includes re-runs that update, CI and bots, and a terminal cannot send Do Not Track, so the notice would have to name it plainly.

Shipped as `functions/install.ts` and `functions/install.sh.ts` (`functions/_lib/install-script.ts`): one personless `install_script.fetch` event per GET with `ref`, `client` (`curl`, `wget`, `other`) and `country`; crawlers and HEAD requests are not counted. The `_redirects` rules stay as the fallback for when Functions fail open.

## Proposal 4: a shorter wait for small days

Lowering `FLUSH_AGED_DAY_DAYS` from 7 to 2 would bring app totals to PostHog 2 to 3 days after a day ends. A small day still publishes event totals only. Fewer late reports would join their day before it goes out, though, so more days would go out as one install's totals. This changes ADR 0044.

Shipped: `FLUSH_AGED_DAY_DAYS` is 2, for days, weeks and months alike. The maintainer accepted the trade-off above.

## Manual steps

- Set the `STATS_GITHUB_TOKEN` repository secret: a fine-grained token for `OpenWaggle/OpenWaggle` with Administration: Read only (runbook step 6).
- Create a PostHog personal API key with Query Read and run `bun run stats:report`.
- Optionally build the dashboard in [PostHog dashboard](../usage-statistics-setup.md#posthog-dashboard).
- Point campaign links at openwaggle.ai with UTM tags, never straight at GitHub ([Campaign links](../usage-statistics-setup.md#campaign-links)).
