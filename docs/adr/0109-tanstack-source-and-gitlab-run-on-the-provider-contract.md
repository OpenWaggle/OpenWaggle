---
status: proposed
---

# TanStack Source and GitLab run on the provider contract

Date: 2026-12-26

ADR 0098 put every change-request read and write behind one provider contract with capability flags, and built the GitHub driver on it. GitLab still runs on the old CLI adapter wrapped as a driver, and TanStack Source, a forge built for coding agents, had a row in 0098's table and nothing else. Issue #702's pull request 5 (stories 60 to 62) gives both a driver on the contract. This record says which transport and credential each one uses, how OpenWaggle tells their hosts apart, and what stays out.

## Decision

- **Three provider ids.** `github`, `gitlab` and `tanstack-source`. Every exhaustive map in the Host and the window has the third entry: the name ("TanStack Source"), the CLI (`src`), the token variable (`SRC_TOKEN`), the words ("pull request"; GitLab keeps "merge request"), the host choice in Settings and in the agent's `source_control` tool. A place that read "not GitHub, so GitLab" now names its three cases. TanStack Source puts `@` before the owner in its addresses (`https://source.tanstack.com/@owner/repo/pull/7`). A remote's owner is read without it, and the address is written with it.
- **The interface follows the capability flags.** It hides what a driver declares off, a whole tab included. The provider id decides only wording and link shapes.
- **TanStack Source calls its REST API.** The Host sends `https://<host>/api/v1` requests with `Authorization: Bearer` through its own `fetch`, as the GitHub driver does. Live events come from the host's event stream through the contract's `subscribeEvents`.
- **TanStack Source's credentials, in ADR 0098's order.**
  1. A token saved in Settings.
  2. `SRC_TOKEN` from the Session Host's environment, for `src`'s default host only. That host is `SRC_HOST`, or `source.tanstack.com` when `SRC_HOST` is unset, which is where `src` itself sends the variable.
  3. The `src` CLI's login for the host: `src auth token --hostname <host>`, with `--user` for the account remembered for the repository when it is not the active one, then the active one for a read.

  OpenWaggle never runs `src auth switch`, and a write is never retried as another account (ADR 0048). A token `src` hands over is kept five minutes and dropped when the host answers 401, as a `gh` token is. `src` runs without the Host's `SRC_TOKEN` and `SRC_HOST`, so it hands back its stored login and not the variable. A Run's shell gets no TanStack Source token. ADR 0098 gives a shell `GH_TOKEN` for github.com and `*.ghe.com` only.
- **Where `src` is.** The install scripts put `src.mjs` in `~/.source/bin`, or in `%LOCALAPPDATA%\TanStackSource\bin` on Windows, beside a shim that runs `node <folder>/src.mjs`. The shim is a `sh` script, or `src.cmd` on Windows. OpenWaggle runs the same `node` command when that file is there, and `src` from PATH otherwise. Node starts no `.cmd` without a shell. Another tool on PATH may also be called `src` (Sourcegraph's CLI is), so the install folder comes first. `src` has no `--version`, so `src --help` tells whether it is installed.
- **A saved token is checked.** Saving a TanStack Source token in Settings asks the host who it signs in as (`GET /api/v1/user`, which answers `{ id, username, email }`), with no redirect followed. A refused token is not saved. Only a host Settings lists as TanStack Source is asked, as for GitHub. A GitLab token is still saved unchecked, since no GitLab call uses it.
- **Telling a TanStack Source host.** ADR 0048's order is unchanged. `source.tanstack.com` is a public host, like github.com and gitlab.com. Any other host is TanStack Source when `src` has a login for it, read where `gh` and `glab` hosts are read (`cli-host-config.ts`): the keys and logins of `hosts.json` in `$XDG_CONFIG_HOME/src`, `~/.config/src` or `%APPDATA%\src`, never a token value. A host two CLIs claim stays undecided. A git credential helper that `src auth setup-git` wrote (`... src.mjs' auth git-credential`) names TanStack Source too. Every one of these reads is local, and none contacts a server the person has not confirmed.
- **GitLab keeps `glab api` and its sign-in.** Every GitLab call runs `glab api`, for REST v4 and for `glab api graphql`. Its only credential is the `glab` sign-in, as today, and checking a request out stays `glab mr checkout`. `glab` already handles self-hosted instances, their certificate authorities and the SSH host mapping, which a direct client would have to rebuild. A JSON body goes to `glab` on its standard input (`--input -`), never on the command line.
- **A driver loads on first use.** Each driver's code loads on the first call for its provider and sits in no startup graph (ADR 0098's lazy module). Until a provider's driver is registered, every read for one of its hosts answers the registry's `unsupported` with a sentence that names the host.

## Out of scope

Stacks, the merge queue, reverting a request, review guides, TanStack Source's fix requests and private shares, and issues (pull request 6).

## Considered options

- **TanStack Source through `src api`.** It would keep the CLI as the transport, as GitLab does. Every request would start a Node process, which costs more than a `glab` binary, and the event stream could not be held open. Its REST API is small and documented, and the Host's `fetch` already carries GitHub's calls.
- **GitLab through its REST API with a token.** It would bring GitLab in line with GitHub and TanStack Source. It would also have to redo what `glab` handles for self-hosted instances, and it would bring a second credential source to a provider whose users already sign in with `glab`. The contract lets the driver move later without the interface noticing.

## Consequences

- A GitLab call is one process, so a page of merge requests with their pipelines costs several `glab` runs. The driver keeps them few and runs them with a 60 s limit.
- The main bundle grows by the provider id's maps, the `src` host reading, the TanStack Source credential rules and the token check. The drivers themselves load on first use. Stage 2 of pull request 5 measures the change against the budgets and moves what it can into the lazy modules.
- Settings, the Session Summary and the agent's `source_control` tool can name TanStack Source as a host's provider before its driver ships. Its requests then answer that OpenWaggle cannot read them yet.
