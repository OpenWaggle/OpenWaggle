---
status: accepted
---

# Source-control drivers call the provider's API, and the CLI is one credential source

Date: 2026-12-22

ADR 0012 put every provider call behind the `gh` and `glab` CLIs so that OpenWaggle stored no tokens, and ADR 0048 repeated it ("Provider access stays CLI-only"). That was enough for creating a change request, reading its summary and merging it. It is not enough for the integration we now want: a Pull requests page across repositories, the full conversation and review threads, line comments, checks with logs and re-runs, watching a change request, and agent tools over all of it.

The **Session Host** will call each **Source control provider**'s API itself. The provider's CLI stops being the transport and becomes one of the places a credential comes from. This supersedes the "No direct REST/GraphQL client and no OpenWaggle-managed provider tokens" non-goal of ADR 0012 and the CLI-only sentence of ADR 0048. The rest of both ADRs stands.

## Decision

**Transport is chosen per provider.**

| Provider | Transport |
| --- | --- |
| GitHub | GraphQL for reads and most writes; REST for check logs, re-runs and media |
| TanStack Source | Its REST API (`/api/v1`), ADR 0109 |
| GitLab | `glab api` |

GitLab stays on its CLI because `glab` already handles self-hosted instances, custom certificate authorities and the SSH-host mapping. Its driver can move to direct calls later without changing the contract.

One GitHub operation stays on the CLI for now: checking out a request's branch runs `gh pr checkout`, so it needs the `gh` sign-in even when a token serves every other call.

Since stage 2 of PR 5 of #702 every provider has a driver, and the CLI port of ADR 0012 (`SourceControlProvider`) keeps two methods: the CLI sign-in check that the create preflight reads, and checking out a request's branch (`gh pr checkout`, `glab mr checkout`). Its CLI create had no caller once the drivers created requests, and is removed. Reading, listing, merging and the branch and fork lookups go through the drivers only, and the CLI driver that wrapped the port is gone. TanStack Source has no CLI adapter, so the Host checks its requests out with Git (`services/git/change-request-git-checkout.ts`), with the resolver's token.

**One credential resolver per Source control host.** For GitHub it tries, in order: a token saved in Settings, a token in the Session Host's environment (`GH_TOKEN`, or `GH_ENTERPRISE_TOKEN` with `GH_HOST`), then `gh auth token` for the **Provider account** remembered for the repository. Every failure names the source and account it used. A GitHub App device sign-in may be added later as another source. A saved token is a secret and is stored like a provider API key, never in project files or logs.

**One provider contract with capability flags.** Each driver declares what its host supports, and the interface hides what a host lacks. A second provider is then a driver, not a second interface.

**One change-request service in the Host**, with a read cache, serves the interface and the agent's tools alike, so a person and an agent see the same state.

**The agent acts as the same account.** The credential chosen for a repository is passed to a Run's shell as the provider's token variable, unless the person set that variable themselves. Each `bash` or PowerShell command of a Run in a project gets `GH_TOKEN` for a repository on github.com or a `*.ghe.com` host, resolved as a write for that command through the resolver's cache, so it is the remembered Provider account or nothing. The shell gets nothing when it already has `GH_TOKEN` or `GITHUB_TOKEN`, when its `GH_HOST` names another host (gh sends `GH_TOKEN` to that host), for GitHub Enterprise Server, GitLab and TanStack Source (ADR 0109), and in a Chat. A command's output shows `[redacted]` wherever it prints the value it got (`run-shell-provider-credential.ts`, `shell-provider-credential.ts`).

**Kept from ADR 0048:** OpenWaggle never runs `gh auth switch`; a write is never retried as another account; signing in to a CLI stays the person's step in the terminal; provider detection never contacts a server the person has not confirmed. Git clone, fetch and push keep using Git's own credentials.

## Considered options

- **`gh api graphql` for everything.** It keeps ADR 0012 as written, but each request starts a process. A list of 30 change requests with their checks becomes dozens of processes, bursts of `gh` trip GitHub's secondary rate limit, conditional requests are not available so every poll costs quota, and a live event stream cannot be held open.
- **Direct calls with the CLI as the only credential source.** It avoids storing a secret, but a standalone Linux Host often has no `gh`, and a person could not connect by pasting a token.

## Consequences

- OpenWaggle owns rate-limit budgeting, retries, conditional requests and token redaction for GitHub.
- The user docs sentence "OpenWaggle always uses the CLI's stored sign-in and ignores those token variables" becomes wrong when the resolver ships, and changes in that same change. Until then the app behaves as ADR 0012 describes.
- The sign-in terminal tab still clears the token variables, because the CLI refuses to sign in while they are set.
- An environment token outranks the account picked for a repository, so the failure text must say so.
- GitHub calls go out through the Host's `fetch`, like its model calls. Unlike `gh`, it does not read `HTTPS_PROXY`, so a GitHub host that `gh` reached only through a proxy is not reached. Nothing in the Host sets a proxy dispatcher today; when one is added it covers these calls too.
- The main bundle's budgets change against origin/main (57772d4d2, after #713 reclaimed the budgets #703 and #705 raised), each by whole quanta: `main.startup.<entry>.bytes` of every entry (gui, session-host, hive, run, mcp) from 9,895,936 to 9,961,472 (+1 × 65,536), `main.startup.host-node.bytes` from 9,502,720 to 9,568,256 (+1 × 65,536), `main.startup.cli-node.bytes` from 9,240,576 to 9,306,112 (+1 × 65,536), `main.startup.modules` from 5,232 to 5,264 (+2 × 16) and `main.lazy-modules.bytes` from 11,403,264 to 11,534,336 (+2 × 65,536). Measured without rounding, the change adds about 60 KB to the window and Host entries and 51 KB to the CLI entry. What stays in the startup bundle is the credential resolver with the token store, the Linked change request records and the follower that keeps their snapshots fresh; the change-request service, its cache, the GitHub API client and both drivers load on first use in `github-change-requests-module.js`, which is the lazy modules' growth. Since PR 2 of #702 the gh and glab CLI adapters behind the `SourceControlProvider` port load in that file too, on the first call of a provider method. `preload.bytes` grows from 27,648 to 28,160 (+2 × 256) for the token and link methods: they add about 270 bytes, 13 more than one step holds. Every renderer budget stays unchanged.
