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
- **What a Git command with the token runs.** Git signs in with the resolver's token through a helper set at command scope that prints it from a variable (`git-host-credential.ts`), and Git hands that variable to everything it starts. A Run's agent can write the hooks and the config of the repository it works in.
  - A fetch or `ls-remote` that presents the token (Work on this, a Session's checkout and its adoption of a request's head) runs with the repository's hooks, automatic gc and maintenance, submodule fetches, `core.fsmonitor` and `core.alternateRefsCommand` off, and with HTTPS as its only transport (`GIT_ALLOW_PROTOCOL`), so no `ext::`, remote helper, `uploadpack` or `core.sshCommand` runs (`git-token-fetch.ts`). The token goes only to a remote whose address is HTTPS on the token's host. What is left: a repository setting that changes how TLS is trusted (`http.sslVerify`, `http.sslCAInfo`, a proxy, `http.curloptResolve`) can send the request, token included, to a server the agent runs. What the agent writes outside the repository, such as the person's global config or a folder on `PATH`, is outside this boundary.
  - A push keeps the person's `pre-push` hook, so it keeps the variable. A hook, filter or repository config that the push runs can read the token. Handing the token over on an inherited pipe that the helper drains once was tried with Git 2.54 and 2.56 on macOS. Against a host that asks for a sign-in on the push's ref advertisement, as TanStack Source and GitHub do, the helper drains the pipe before `pre-push` runs. Against a host that does not ask, the hook runs first and reads the token. Git for Windows starts its children with only the standard handles, so the helper there would never see the pipe (`core.restrictInheritedHandles` in Git's documentation; not tried). The variable stays until that has a design that holds on every system.
- **Where `src` is.** The install scripts put `src.mjs` in `~/.source/bin`, or in `%LOCALAPPDATA%\TanStackSource\bin` on Windows, beside a shim that runs `node <folder>/src.mjs`. The shim is a `sh` script, or `src.cmd` on Windows. OpenWaggle runs the same `node` command when that file is there, and `src` from PATH otherwise. Node starts no `.cmd` without a shell. Another tool on PATH may also be called `src` (Sourcegraph's CLI is), so the install folder comes first. `src` has no `--version`, so `src --help` tells whether it is installed.
- **A saved token is checked.** Saving a TanStack Source token in Settings asks the host who it signs in as (`GET /api/v1/user`, which answers `{ id, username, email }`), with no redirect followed. A refused token is not saved. Only a host Settings lists as TanStack Source is asked, as for GitHub. Settings saves no GitLab token: a save or remove for a GitLab host is refused with a sentence that says GitLab signs in through `glab` (next point).
- **Telling a TanStack Source host.** ADR 0048's order is unchanged. `source.tanstack.com` is a public host, like github.com and gitlab.com. Any other host is TanStack Source when `src` has a login for it, read where `gh` and `glab` hosts are read (`cli-host-config.ts`): the keys and logins of `hosts.json` in `$XDG_CONFIG_HOME/src`, `~/.config/src` or `%APPDATA%\src`, never a token value. A host two CLIs claim stays undecided. A git credential helper that `src auth setup-git` wrote (`... src.mjs' auth git-credential`) names TanStack Source too. Every one of these reads is local, and none contacts a server the person has not confirmed.
- **GitLab keeps `glab api` and its sign-in.** Every GitLab call runs `glab api`, for REST v4 and for `glab api graphql`. Its only credential is the `glab` sign-in, as today, and checking a request out stays `glab mr checkout`. `glab` already handles self-hosted instances, their certificate authorities and the SSH host mapping, which a direct client would have to rebuild. A JSON body goes to `glab` on its standard input (`--input -`), never on the command line.
- **A driver loads on first use.** Each driver's code loads on the first call for its provider and sits in no startup graph (ADR 0098's lazy module). The service registers each driver by its capability flags, which live in a leaf file of their own, before its module loads. A module that fails to load answers `unknown` with a sentence that names the provider, and the next call tries again.

## Stage 2: both drivers wired

- **Registered behind proxies.** `tanstack-source-module.js` and `gitlab-module.js` are lazy modules of their own beside `github-change-requests-module.js`. The registry holds a proxy for each (`change-request-lazy-driver.ts`): every method is there, the first call loads the module, and a method the loaded driver lacks answers `unsupported`. The service checks a flag before each call, so a proxy never answers for a capability its driver declares off.
- **Accepted limit: the service stays in the GitHub module.** The change-request service, its cache and the proxies are in `github-change-requests-module.js`, so the first call for any provider loads that file, with the GitHub driver in it. Splitting the service out would move about as many bytes as it saves and touch every caller of the lazy service.
- **Live events are followed while someone looks.** The Host opens a host's event stream (`subscribeEvents`) only while a request is held. A page detail read holds its request for 150 s, longer than the window's 60 s refetch, and each watch poller pass holds every watched request for 90 s. An event marks the request changed, and for a watched request it starts a poller pass at once (`change-request-live-holds.ts`, `change-request-watch-live-events.ts`). The watch reads TanStack Source requests too.
- **The window learns what a host can do.** A host list carries `capabilities` (`listStates`, `hostWideList`, `hostListFilters`, `checks`, `draftRequests`, `labels`) and the remote status carries `changeRequestCreation` (`create`, `draftRequests`), so the page hides what a driver declares off. The list's `checks` is the driver's `listChecks`, whether its rows say how their checks stand, not `checks`, whether a request's Checks tab works: TanStack Source's rows carry no rollup, so the page offers the Checks filter only beside another host.
- **The agent's tools refuse by name.** A write a host's flags leave out is refused before the person is asked, with a sentence that names the host, its provider and the operation in the provider's noun. A base change needs `editBase`, which TanStack Source declares off.
- **A watch until checks says when there is nothing to wait for.** A start whose head checks have all finished is refused with that sentence instead of a watch that ends on its first read.
- **The CLI driver is gone.** No provider is served by the wrapped `gh` and `glab` adapters any more. The `SourceControlProvider` port keeps the sign-in check and checkout (ADR 0098). Its CLI create (`openChangeRequest`, `gh pr create`, `glab mr create`) had no caller and is removed, with its parsers and the gh account runner's read retry that only its lookups used. The stacked action's **Create pull request** has a dependency of the same name, `StackedActionDeps.openChangeRequest`, which `stacked-action-run.ts` fills with `createChangeRequest`, through the change-request service and its driver.
- **Budgets.** On top of `113b2a483`, the drivers' credential hint moved from the startup graphs into the GitHub module (`provider-credential-hint.ts`, 1,505 bytes in each startup entry) and three small files joined a neighbour. Measured at the stage's last commit, against the stored budgets, before the trims and steps that Consequences records:

  | Metric | Measured | Budget |
  | --- | --- | --- |
  | `main.startup.gui.bytes` and the other window and Host entries | 10,250,007 | 10,289,152 |
  | `main.startup.host-node.bytes` | 9,763,759 | 9,764,864 |
  | `main.startup.cli-node.bytes` | 9,511,909 | 9,502,720 |
  | `main.startup.modules` | 5,380 | 5,376 |
  | `main.startup.package-modules` | 1,900 | 1,904 |
  | `main.lazy-modules.bytes` | 11,862,399 | 11,796,480 |
  | `preload.bytes` | 28,203 | 28,416 |
  | `renderer.initial.bytes` | 2,031,793 | 2,031,616 |

  The CLI entry was 3,240 bytes over at `113b2a483`. Stage 2 adds `git-patch-paths.ts` and `turn-diff-parse.ts` to it (7,536 bytes), the peers the TanStack Source module reads to split patches. The window and Host entries hold them already, so the lazy module cannot keep a copy of them. The two driver modules are the lazy modules' growth: `tanstack-source-module.js` is about 60 KB and `gitlab-module.js` about 66 KB, and the CLI driver's removal took about 27 KB out of `github-change-requests-module.js`. The renderer's 177 bytes were over before stage 2.

## Out of scope

Stacks, the merge queue, reverting a request, review guides, TanStack Source's fix requests and private shares, and issues (pull request 6).

## Considered options

- **TanStack Source through `src api`.** It would keep the CLI as the transport, as GitLab does. Every request would start a Node process, which costs more than a `glab` binary, and the event stream could not be held open. Its REST API is small and documented, and the Host's `fetch` already carries GitHub's calls.
- **GitLab through its REST API with a token.** It would bring GitLab in line with GitHub and TanStack Source. It would also have to redo what `glab` handles for self-hosted instances, and it would bring a second credential source to a provider whose users already sign in with `glab`. The contract lets the driver move later without the interface noticing.

## Consequences

- A GitLab call is one process, so a page of merge requests with their pipelines costs several `glab` runs. The driver keeps them few and runs them with a 60 s limit.
- The main bundle grows by the provider id's maps, the `src` host reading, the TanStack Source credential rules, the token check and the two module loaders. The drivers themselves load on first use.
- Budgets, measured in a `perf-budgets` build against main `b9a5e99a8`:
  - `main.startup.modules` steps from 5,376 to 5,392 (+1 x 16). Startup counts 5,387 modules (main 5,376). The 11 new ones are the two driver modules' loaders with their file names (`gitlab-module.ts`, `gitlab-module-file.ts`, `tanstack-source-module.ts`, `tanstack-source-module-file.ts`), the Source key migration (`tanstack-source-request-key-migration.ts`), the provider registry with its credential and sign-in helpers (`change-request-provider-runtime.ts`, `git-host-credential.ts`, `git-host-sign-in.ts`, `provider-token-check.ts`, `tanstack-source-cli.ts`) and the watch's live events (`change-request-watch-live-events.ts`). Each has its own importers, so no one move takes several out of startup, and folding them into neighbours would put adapter code in services.
  - `main.lazy-modules.bytes` steps from 11,796,480 to 11,927,552 (+2 x 65,536). The modules measure 11,874,819 bytes (main 11,746,439), 78,339 over. The growth is the two driver modules' own code: `gitlab-module.js` 74,066 bytes and `tanstack-source-module.js` 59,687. `pull-request-tools-module.js` grows by 5,393 (115,592; main 110,199) with the Git checkout and Work on this's head fetch, and `github-change-requests-module.js` shrinks by 10,766 (183,650; main 194,416) without the CLI driver. The modules repeat 7,293 bytes, none of which the main bundle holds, so no peer can share them without adding them to startup; sharing all of them would still leave the modules more than one quantum over.
  - Startup bytes take no step. Before the trims they were over: `host-node` 9,772,730 and `cli-node` 9,509,708 against 9,764,864 and 9,502,720. The standalone commands load no change-request driver, `lazyModule` is marked free of side effects so the bundler drops a loader no code calls, the Git checkout and Work on this's head fetch moved into the pull request tools' module, and the GitHub, GitLab, TanStack Source and pull request tools' modules are handed only the members of each peer they read. `main.startup.host-node.bytes` measures 9,764,533 of 9,764,864 (main 9,753,966), `main.startup.cli-node.bytes` 9,493,735 of 9,502,720 (main 9,501,974) and `main.startup.{gui,session-host,hive,run,mcp}.bytes` 10,250,859 of 10,289,152 (main 10,240,287).
- The first request for any provider loads the GitHub module, since the service is there.

### Known limits

What this change leaves as it is, each checked against the code at the end of stage 3:

- **Tested without a live write.** GitLab writes are tested against a fake `glab` and recorded replies only, and no write ran against a live GitLab. TanStack Source's merge, push and create never ran against a live host.
- **A synced repository lists twice.** The page keeps one row per request address (`pull-request-list-model.ts`, `groupOf`), so a repository TanStack Source syncs from GitHub lists each request once under each host.
- **A host with no credential stays off the page.** The page reads only the hosts with a credential in use (`connectedChangeRequestHosts`). Settings still lists the others.
- **GitLab's lists.** GitLab lists host-wide from `currentUser`'s lists. A host that refuses `includeAssigned`, `reviewStates` or `labelName` is asked again without them (`gitlab-driver-host-list.ts`): Mine then holds only the requests the person opened, and Needs my review every request that names them as reviewer. "Involved" leaves out the requests that only mention the person or that they only commented on, which GitLab cannot list.
- **A driver answers, it does not throw.** Every driver method answers a value or a typed failure (`change-request-driver.ts`). The service catches only a failed module load and a live-event subscription, so a driver that throws reaches its caller as an error, not as a failure the page can show.
- **Tool results name their provider.** A result that names its request also carries `provider`, and a GitLab request is `!12` in it. The results of `pull_request_create`, `pull_request_list`, the checks' `logs` and the watch's `list` name no request and no provider, so on GitLab their rows keep "pull request".
- **Approvals are keyed by host.** A saved approval names `host/owner/name#n`, with `#` on every provider (`pull-request-tool-authorize.ts`), so it does not change when a host's provider does.
- **TanStack Source rows.** Its search names no checks and no review state, so its rows show neither (`source-driver-search.ts`). It declares `listChecks` off, so the Checks filter is offered only beside another host, and then keeps none of its rows. Turning auto-merge on is off: Source's auto-merge takes no head pin. Only turning it off is offered.
- **The agent's verdicts.** `pull_request_review` checks the host's verdicts before asking the person, so on GitLab, which takes no request for changes, the agent can say so only in a comment review.
- **GitLab reviews.**
  - An approval sent with a message is two Conversation entries, the comment and the approval.
  - The Conversation has one review entry per reviewer, for where they stand now, not one per review they gave (`gitlab-driver-verdicts.ts`).
  - A push between the head check and the approve call leaves the comments posted and the approval refused, since the approval is a separate call pinned to the head (`gitlab-driver-review.ts`).
  - Line comments are published one draft at a time, so GitLab may notify once per comment (`gitlab-driver-review-drafts.ts`).
  - Update branch (a rebase) takes no head pin (`gitlab-driver-actions.ts`).
  - "Request changes" is not offered. The driver declares **Comment** and **Approve** only, though the newest GitLab takes a "requested changes" state when drafts are published.
  - A review whose note lies past the 500 discussions the activity reads (5 pages of 100) takes the request's update time, which can be later than the review (`gitlab-driver-verdicts.ts`).
- **GitLab writes GitLab cannot take back.**
  - GitLab stores the merge's `squash` on the request before it checks the merge, so a refused squash merge leaves the request set to squash.
  - Delete branch checks that the branch tip is the request's head, then deletes. A push between the two is lost, since GitLab has no conditional delete (`gitlab-driver-actions.ts`).
- **GitLab hosts on `https` only.** Links to people, jobs and the request are built with `https://` (`gitlab-driver-schemas.ts`, `gitlab-driver-checks.ts`). A self-managed host on plain `http` gets wrong links, and each job shows twice because the job check does not match.
- **Tool row labels before a result.** A `pull_request_*` call by number has no provider until its result names one, so the row says "pull request" and `#N`. A call from a codemode script in a GitLab Session, and a direct call that fails, keep that label (`tool-labels-pull-requests.ts`).
- **A linked request that cannot be read.** A request on a host with no credential stays **Not read yet** on its Summary row and card, with no reason, since a link keeps no read failure (`LinkedChangeRequestRow.tsx`).
- **CLI output has no size bound.** `cli-runner.ts` passes no `maxBuffer`, so a `gh`, `glab` or `src` run is read whole into memory, a long job log included. The GitLab driver is getting its own bound.
- **What the page reads.** The page lists open requests only (`usePullRequestLists.ts`). A branch's request is linked automatically only for a managed worktree's Session (`linked-change-request-sources.ts`), so a local Session is not linked from its branch.
