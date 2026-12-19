---
status: accepted
---

# The Session Host reads provider usage with the stored credential and never renews it

Issue #511 asks OpenWaggle to show how much of a provider's usage allowance is used before a request fails. Part A (ADR 0030, amended for #511) made Runs honour a provider's rate-limit wait. ADR 0026 left the Session Summary without a Usage section because OpenWaggle had no truthful quota source; this ADR amends it. It records part B: how OpenWaggle reads usage, where it shows it, and the rules that keep a usage read from harming the sign-in it reads with.

## Context

An audit of one user's work from 4 to 16 December 2026 found 52 failed Runs among 497; the last error was a provider rate limit in 43 and ChatGPT subscription exhaustion in 9. The person learned of the limit only when a request failed.

Pi exposes no usage reading. It hands a response's status and headers to extensions (`after_provider_response`), which part A already uses, and it stores credentials in its `auth.json`. Pi renews an OAuth sign-in only when a model request needs it, inside a lock, because the providers rotate the refresh token on every exchange.

OpenChamber (`packages/web/server/lib/quota/`) reads usage for many providers and documents the safety rules it learned. A usage read must not renew a stored sign-in: a background renewal can spend the refresh token another client still holds and sign it out. A bearer request must not follow a redirect. A 429 from a usage endpoint needs a cooldown per credential, so no surface asks again before it ends. Credentials and payloads stay on the server. OpenChamber removed Google, because reading its quota outside its own clients got accounts suspended.

The endpoints, as of December 2026:

- `GET https://chatgpt.com/backend-api/wham/usage`, which the Codex CLI reads, answers a ChatGPT Plus or Pro sign-in made with the Codex client: Pi's legacy `openai-codex` provider. It gives a primary window (5 hours), a secondary window (a week), credits and a workspace spend limit. OpenAI refuses the token of Pi's current Sign in with ChatGPT, on the `openai` provider, with `rejected_by_access_enforcement`, and publishes no usage endpoint for it.
- `GET https://api.anthropic.com/api/oauth/usage` answers a Claude subscription sign-in: 5 hours, the week, per-model weeks and extra usage. An Anthropic API key has no usage endpoint, but every reply carries `anthropic-ratelimit-*` headers with the per-minute request and token limits.
- `GET https://openrouter.ai/api/v1/key` answers any inference key with its spending limit, what remains of it this period, and its spend this month. `/credits` needs a management key and answers zeros to an inference key.

## Decision

- **Usage is machine work, so the Session Host reads it (ADR 0079).** The port is `ProviderUsageService` (`src/main/ports/provider-usage-service.ts`), with one `ProviderUsageReader` adapter per provider under `src/main/adapters/pi/provider-usage/`. The window asks through the Host UI channel `providers:get-usage` (provider id, and `refresh` for the person's Refresh), which joins the unreleased revision 38. The answer is a `ProviderUsageReport` of normalized rows, or null when OpenWaggle has no reader for the provider. No credential, header or provider payload crosses to the window.
- **Readers in this decision:** `openai-codex` (the Codex endpoint), `anthropic` (the Claude endpoint for an OAuth sign-in, otherwise the latest reply's rate-limit headers), and `openrouter` (`/key`). Google gets no reader. Sign in with ChatGPT on `openai` gets none while OpenAI offers no endpoint that accepts it. A provider without a reader shows no Usage section; OpenWaggle never estimates usage it cannot read.
- **The stored credential is read, never renewed.** A reader reads Pi's `auth.json` with Pi's own one-off `readStoredCredential`: no store, no lock, no write, no refresh. An OAuth sign-in whose stored expiry has passed is reported as expired and nothing is sent. A 401 is reported as an expired sign-in, or as not allowed where the provider's answer says so (OpenAI's access enforcement, any OpenRouter key), and nothing else is asked. A credential the provider refused (401 or 403) is not sent again until Pi stores another, by a renewal or a new key. The next model request through Pi renews the sign-in as it always does.
- **An API key is resolved as Pi does, except a command.** A literal key or `$VARIABLE` reference resolves through Pi's resolver, and with no stored key the provider's environment variable is used. A key Pi would get by running a shell command (`!…`) is not resolved: a poll would run that command every few minutes. The section says so instead.
- **Bearer requests refuse redirects** (`redirect: 'error'`) and time out after 15 seconds.
- **One cooldown per credential after a 429.** The cooldown follows the provider's `Retry-After` when it names one, else 5 minutes for Claude's endpoint and 1 minute for the others, at least 10 seconds (Refresh's floor) and at most an hour. It is keyed by a SHA-256 fingerprint of the credential, so a new sign-in is not held back, and no read sends that credential before it ends, Refresh included.
- **How often.** The window reads when the Summary opens (older than a minute) and every 5 minutes while the section is shown. The Host reuses its last read of a credential for a minute when the window asks by itself, and for 10 seconds when the person presses Refresh, and reads in flight for one credential share one request. A transient failure (a cooldown, a network or provider error) keeps the last rows read with the same credential, marked with the problem and the time they were read.
- **An Anthropic API key's rows come from replies.** The part A extension notes the `anthropic-ratelimit-*` rows of each Anthropic reply in a Host-wide record in memory, keeping rows only. Before the first reply after the Host starts, the section says it fills in after the next reply. Reading that record costs no request, so the window reads it every 30 seconds instead of every 5 minutes.
- **Placement and tags.** The rows show only in the Session Summary's **Usage** section, for the provider of the Session's current model: provider and plan, one row per usage window with a bar, the percent used and the reset, and when the numbers were read. A window is tagged **Near limit** at 80% used and **Limit reached** at 100%. The thresholds are fixed, with no setting. Nothing shows in the composer, the header or the sidebar.

## Consequences

- A person sees the windows of the subscription or key their Session runs on, and the tag before the limit refuses a request. The 5-hour and weekly windows of a Claude or Codex subscription, the part of the audit that ended Runs, are covered; the ChatGPT sign-in most users now have is not.
- A usage read can never sign a Pi client out, and it cannot hand a bearer to another origin. The cost is that an expired sign-in shows no numbers until a model request renews it.
- Each shown Summary costs at most one request per provider every 5 minutes, and the Host's one-minute reuse keeps several windows or Sessions on one provider from adding more.
- A custom base URL (a gateway in front of OpenRouter or Anthropic) is not followed by the usage endpoints: they are fixed origins. A gateway's key is then refused and the section says the provider does not let it read usage. An Anthropic API key's rows are the exception, since they come from replies: they show the `anthropic-ratelimit-*` headers of whichever Anthropic connection replied last in the Host, a gateway's included when it passes them on. The record is not tied to a key either: after the person changes keys, the rows of the old key show until the next reply.
- An older revision-37 Host refuses the channel with "The connected Session Host does not support reading provider usage."; the section then shows nothing.
- Adding a provider means one reader, its parsing tests against a recorded answer, and a row in the docs table. Reading another tool's credentials, such as the Codex CLI's own sign-in in `~/.codex/auth.json`, would go outside Pi's credentials and needs its own decision.
