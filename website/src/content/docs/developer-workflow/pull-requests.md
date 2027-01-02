---
title: "Pull and merge requests"
description: "Open a pull or merge request from a session, check its status, watch it and merge it, and set up GitHub, GitLab or TanStack Source hosts and accounts."
order: 4
section: "Using OpenWaggle"
kind: "guide"
---

OpenWaggle can open a GitHub or TanStack Source pull request or a GitLab merge request for a session's branch, show its checks and reviews, and merge it, without leaving the app. For GitHub it calls GitHub's API with a [credential you choose](#choose-the-github-credential): a token saved in Settings, a token variable, or your `gh` sign-in. For TanStack Source it calls its API with the [first credential it finds](#choose-the-tanstack-source-credential): a token saved in Settings, `SRC_TOKEN`, or your `src` sign-in. For GitLab it runs the `glab` command-line tool, so `glab` must be installed and signed in to the remote's host. Start from the **Workspace** section of the [Session Summary](/docs/using-openwaggle/session-summary).

## Create a request

1. Open the Session Summary and choose **Create PR**, or **Create MR** on GitLab.
2. Check the source and target branches. If you are on the default branch, check the feature branch name OpenWaggle proposes.
3. Edit the title and description. The title starts as the session's title.
4. If local changes should go into the request, check **Commit and push local changes**.
5. Choose **Create PR** or **Create draft PR** (**MR** on GitLab). `Cmd+Enter` on macOS or `Ctrl+Enter` on Windows and Linux runs **Create PR**.

Before it creates a branch, commits or pushes anything, OpenWaggle checks that it can reach the remote's host with your credential. If it cannot, the panel says why and turns those actions off.

If the repository has a pull request template, OpenWaggle fills the description from it. GitHub reads a `pull_request_template.md` from each of `.github`, `docs` and the repository root, and every `.md` file in a `.github/PULL_REQUEST_TEMPLATE` folder. The first one found, in that order, is the default. TanStack Source reads a `pull_request_template.md` and a `PULL_REQUEST_TEMPLATE` folder in `.source`, and when `.source` has none, the same two in `.github` only. GitLab templates are the files in `.gitlab/merge_request_templates`. When there is more than one, a **Template** menu lists them, with **None (blank)** to start empty. Your edits are never replaced silently. Choosing another template after you typed asks you to confirm first. Your text and template choice start over when the repository or provider of the composer changes. OpenWaggle reads at most 20 templates and only files inside the repository. A template longer than 64 KB is cut at the last line break before that size (when that keeps at least half of it, otherwise at the last whole character before that size), and nothing tells you it was cut. A template over 1 MB is left out.

If the repository asks for Conventional Commit titles, or its `CONTRIBUTING.md` or `AGENTS.md` says how to write a request, the panel shows that rule under the title or the description, with the file it came from.

If you leave the description empty, OpenWaggle writes a short summary, with the changed-file totals when local changes will be committed. Once the request exists, it appears under **Pull requests** (**Merge requests**) in the [Session Summary](/docs/using-openwaggle/session-summary#follow-the-sessions-pull-requests) and under the session's outputs.

**Open PR in browser** (**Open MR in browser**) is there when the remote supports it, as a way around the CLI. It opens the provider's new-request page with the branch, target, title and description filled in. It does not commit, push or create anything in OpenWaggle.

If the provider creates the request but OpenWaggle cannot add it to the session's outputs, keep the panel open and choose **Retry adding PR to Outputs**. That records the request that already exists. It does not create a second one. If you close the panel instead, the request is still fine at the provider, but it may be missing from this session's outputs.

## Check and merge a request

To go through every request you take part in, whether or not a session works on it, use the [Pull requests & Issues page](/docs/using-openwaggle/pull-requests-page). It also reviews code, edits a request and starts a session on one. The inspector described here follows the requests of one session.

Click the request's row under **Pull requests** in the Summary, or in the **Linked items** panel, to open the request inspector in the right sidebar. Above its tabs it shows the title, whether the request is open, draft, merged or closed, its number, and its head and base branches. If the session has several requests, you can switch between them there. The inspector has three tabs. Use the Left and Right arrow keys, `Home` and `End` to move between them. Each request keeps the tab you chose in each session while the sidebar stays open.

A tab shows only when the request's host can read that part. **Overview** is always there.

- **Overview** says what blocks a merge, one sentence each: conflicts, a required check that failed, is still running or waits for an environment's reviewer, a missing approval or a request for changes, and draft status. Workflow runs that wait for approval get a note, since the checks they start are not counted yet. A check that fails but is not required does not block the merge, and the Overview says so. When the host refuses a merge, the Overview gives the host's reason, or says the host has not given one, and **Merge** stays off. If the host does not say which checks are required, a failed check may block the merge, and the Overview says that only when nothing else explains the refusal. Below are the merge controls, the author, the review state and the head commit, and the changed files with **Open in Changes**, which shows the branch diff in the Changes panel when the session has that branch checked out.
- **Checks** lists every check on the head commit, grouped as failed, waiting for approval, running, passed and skipped, with failed checks first and their summary in full. Each check says whether it is required and how long it took, and its icon opens it on the provider's site. Where the host keeps them, you can read the end of a check's log and re-run checks and approve workflow runs that wait for a maintainer, as in the page's [Checks tab](/docs/using-openwaggle/pull-requests-page#checks-and-commits). The tab's label counts the failed checks.
- **Conversation** lists comments, reviews and review threads, oldest first, with their Markdown text. Resolved threads start folded. Each entry opens on the provider's site. You can also comment, reply, resolve threads, react and edit your own comments there, as [the conversation](/docs/using-openwaggle/pull-requests-page#the-conversation) on the page describes. TanStack Source has no reactions. The tab's label counts the unresolved threads.

The checks and the conversation update when OpenWaggle learns the request changed. The rest of the inspector does not refresh by itself, so refresh it when you want the latest state. When the host limits how often OpenWaggle reads, the tab says when you can try again and shows **Try again** from that time on. Until then the refresh button is off, and hovering it shows the time.

**Open on GitHub**, **Open on GitLab** or **Open on TanStack Source** opens the request on the provider's site. When the provider says the request can merge, the **Overview** offers its merge methods: on GitHub, those of merge, squash and rebase that the repository allows; on GitLab, merge or squash as the project allows. On TanStack Source it offers all three, since Source does not say which the repository takes, and a method the repository refuses, such as a merge commit where history must stay linear, gets Source's refusal when you merge. OpenWaggle asks you to confirm, checks the request and its head commit again, and then sends the merge to the provider. When the merge is off, the **Overview** says what blocks it, such as a provider rule that the checks and reviews do not explain. A merged or closed request shows no merge controls and no mergeability.

The **…** button beside **Merge**, **More actions for this pull request** (**More actions for this merge request**), holds the request's other changes. When the request cannot merge, or is merged or closed, it sits beside the button that opens the request on the provider's site. It offers what the host and your permissions allow, as [on the Pull requests page](/docs/using-openwaggle/pull-requests-page#change-a-request):

- **Merge when checks pass** when the repository allows auto-merge, and **Turn off auto-merge** once it is on. If someone pushed since the inspector read the request, OpenWaggle turns nothing on and tells you to look at the new commits on the provider's site.
- **Mark ready for review** on a draft, and **Convert to draft** on an open request.
- **Update branch with a merge** and **Update branch by rebase**, when the base branch has commits the request lacks.
- **Close pull request**, and **Reopen pull request** once it is closed.
- **Delete branch**, once the request is merged or closed.
- **Unlink from session**, or **Unlink and stop watching** when the session [watches the request](#watch-a-request). It asks nothing. The inspector then shows the session's next request, or closes when none is left.

OpenWaggle asks you to confirm before it closes a request or deletes its branch. When the host refuses a change, the inspector shows the host's reason above the buttons. After a change, the inspector reads the request again.

In **Conversation**, a review comment on a line offers **Ask the agent**. It adds the comment, with its code, to this session's composer. Nothing is sent until you send it.

The inspector names the account that read the request, for example **via @jdoe_acme**.

## Watch a request

A watch keeps an eye on one request for one session and tells the session when something needs it. To start one, ask the agent in the session, for example "watch this pull request until it merges". It uses its [`pull_request_watch` tool](#let-the-agent-work-on-requests), and you can ask it to stop the watch the same way. A watch runs until the request merges or closes, or, if you ask for only the checks, until the checks on the request's head commit finish. Starting it again with the other choice changes when it ends. A session has one watch per request.

OpenWaggle reads the request every 2 minutes. It sends the session a message when, since its last message:

- a check failed,
- every required check passed,
- a check waits for a person to approve it, such as a GitHub deployment waiting for a reviewer of its environment,
- no checks started on a new head commit within 10 minutes, if checks ran on the request before. It says so once for each commit. A push that only changes files your workflows skip, such as a docs-only change, can bring this message too,
- someone other than the session's account commented or reviewed,
- the request now conflicts with its base branch,
- the request merged or closed.

Your own comments and pushes, checks that are still running and changes it already reported send nothing.

A bot's notice that asks for nothing sends nothing either: a CodeRabbit summary, its note that a review started, or its note that it reached its review limit, and a Vercel table where every deployment is ready, building or skipped. A CodeRabbit summary that lists a failed pre-merge check, a failed Vercel deployment, and any bot's review or comment on a line still send a message.

After a push, GitHub can take a few seconds to show the new commit on the request. Until it does, the watch says nothing about checks and reads the request again about every 30 seconds, for at most 5 minutes. While it waits, it does not report the checks of the commit your push replaced. After 5 minutes it reports what GitHub shows.

The message names each failed check with the last lines of its log, and quotes each comment and review with its author, file and line. It ends with what the agent should do: fix what the branch broke and answer the review comments. A message is never permission to merge, force push or dismiss a review, and the project's own rules come first. A message stays under 16 KB. When there is more, it says what it left out.

In the transcript the message starts with a **Watch** chip showing the request's number and title, so you can tell it from one you typed. If the session is running, has a follow-up waiting, or you last used it from the pi CLI, OpenWaggle keeps the changes and sends them as one message once the session is idle. A watch is not a [scheduled task](/docs/using-openwaggle/scheduled-tasks) and does not appear among them.

An issue has the same kind of watch, through the agent's `issue_watch` tool or the **Watch** button on the [Issues tab](/docs/using-openwaggle/pull-requests-page#issues). It reads the issue every 2 minutes and sends the session a message for a new comment, a close or reopen, and a change of labels or assignees. It quotes comments the same way and keeps running when the issue closes.

A watch stops by itself:

- after its message about the merge or close,
- once the checks finish, if it was watching the checks. A check that waits for a person does not keep the watch going, and the last message names it,
- when a head commit shows no checks for 10 minutes after the first read that found it without any, if it was watching the checks. Its last message says no checks started on that commit,
- when you archive or delete the session,
- after 10 messages in a row that held only comments,
- after 10 messages in a row that each brought a failed check. A message that says the required checks passed, and brings no failed check, starts the count again. Its last message says the checks keep failing, and asks the agent to tell you instead of trying another fix,
- after 8 failed reads in a row. Its last message says why it stopped.

When the host's rate limit stops a read, the watch waits until the host allows reads again, and that read does not count as failed. Watches are kept when the app restarts, and the next message holds only what changed since the last one.

## Let the agent work on requests

In a project session, the agent has its own pull request tools, so it reads and changes requests through OpenWaggle instead of running `gh`, `glab` or `src`. Ask it to "read the review comments on my PR" or "open a draft PR for this branch", and it uses the same host and credential as the Session Summary.

| Tool | What the agent does with it |
| --- | --- |
| `pull_request_read` | Reads a request: summary, conversation, review threads, checks, changed files or the diff |
| `pull_request_list` | Lists a repository's requests, or yours across the host |
| `pull_request_checks` | Lists checks, reads the end of failed logs, or re-runs failed checks. Says which workflow runs wait for a maintainer's approval, which only you can give |
| `pull_request_create` | Opens a request for a branch that is already pushed |
| `pull_request_update` | Changes the title, description, base, draft state, labels or reviewers, or closes or reopens it |
| `pull_request_respond` | Comments, replies in a review thread, or resolves a thread |
| `pull_request_review` | Approves, requests changes or comments, with line comments |
| `pull_request_merge` | Merges, or turns auto-merge on or off |
| `pull_request_watch` | Starts or stops a [watch](#watch-a-request) of a request for the session, or lists the session's watches |

The agent names a request by its link, by its number, or not at all. With no request named, it works on the request for the session's branch. A number without a repository means the repository of the session's remote. A link to github.com, gitlab.com, source.tanstack.com or a `*.ghe.com` host always works. A link to another host works only if OpenWaggle already knows that host's provider from your choice, a project choice you approved, a `gh`, `glab` or `src` sign-in or credential helper, or the host's request refs. A host name that contains `github` or `gitlab`, or a repository path deeper than *owner/repository*, is not enough. To use such a host, set its provider in **Settings > Connections > Source control**.

Reading never asks you, and neither does starting or stopping a watch, because a watch changes nothing on the host. Every change follows the session's access mode. With **YOLO**, it goes ahead. With **Ask for approval**, OpenWaggle shows what the agent wants to do, such as the comment it will post, and waits for you. An approval covers one kind of change to one request. Allowing a comment on #12 does not allow a merge of #12 or a comment on #13. Merging, closing and approving each need their own approval. An approval to merge, or to turn on auto-merge, covers only the head commit it names, so after a push the agent asks again. For a request on a host other than github.com, the approval names the host too. If a run has no window to ask in, the agent changes nothing unless the session is in **YOLO**.

Before it opens a request, the agent can call `pull_request_create` with `inspectTemplates` set to true. That reads the repository's writing rules and lists its templates, and changes nothing, so it asks you for nothing. The list carries each template's name and path; naming one in `template` adds that template's text. When the agent leaves the description out, OpenWaggle fills it from the template named in `template`, or from the repository's only or default template. The answer names the template it used, the others it found and the title and description rules. If the agent passes its own description, no template is reported as used.

`pull_request_create` never pushes. The agent pushes the branch first, and the new request appears under the session's outputs. To merge, the agent passes the head commit it last read. If someone pushed since then, OpenWaggle refuses the merge and the agent reads the request again. The tool tells the agent to merge only when you asked for it.

A long answer, such as a large diff or many review threads, is cut at 32 KB. The answer says which part was cut and how to ask for the rest, and the whole answer is saved in the session's scratch directory.

## Choose where requests open

By default, clicking a request's row opens the inspector. **Open on GitHub**, **Open on GitLab** or **Open on TanStack Source** in the row's **…** menu opens the request on the provider's site instead, and so does `Cmd`-click on macOS or `Ctrl`-click on Windows and Linux.

To open requests on the provider's site by default, go to **Settings > Connections > Source control** and set **Open pull and merge requests in** to **Provider website**. The row then swaps the two. A click opens the site, and **Open in OpenWaggle** in the menu or a modified click opens the inspector. The site opens wherever **Open web links in** sends web links.

A project can set its own default in its settings file, shown [below](#share-host-settings-with-a-project). Your choice in Settings wins over the project's. You can also ask the agent to change either one.

## Fix a request that cannot load

When OpenWaggle cannot read a request, the row and the inspector say what is missing and offer one fix. The provider's site stays one click away in every case.

| Problem | What OpenWaggle offers |
| --- | --- |
| CLI missing | The install command for `gh`, `glab` or `src`, and **Save a token in Settings** for GitHub and TanStack Source |
| Signed out | **Sign in to** and the host name |
| No access | The accounts it tried, and **Sign in with another account** |
| Unknown host | A one-time question: GitHub, GitLab, TanStack Source, or **None of these** |

For GitHub and TanStack Source, a missing CLI shows only when no token is saved or set. With a saved token, TanStack Source needs `src` for nothing, so its notice offers the token first. GitHub still checks a pull request's branch out with `gh`, so its notice offers `gh` first.

OpenWaggle looks for a missing CLI again when the window gets focus back. **Sign in to** runs `gh auth login --hostname` with that host, or the `glab` or `src` equivalent, in a new terminal tab of the session. **Sign in with another account** adds an account to the CLI when none of the accounts it tried can see the repository. Choose **None of these** for a host that is not GitHub, GitLab or TanStack Source, and OpenWaggle stops asking.

The sign-in terminal tab clears the token variables of that one CLI first: `GH_TOKEN`, `GITHUB_TOKEN`, `GH_ENTERPRISE_TOKEN` and `GITHUB_ENTERPRISE_TOKEN` for `gh`, `GITLAB_TOKEN`, `GITLAB_ACCESS_TOKEN` and `GITLAB_PRIVATE_TOKEN` for `glab`, or `SRC_TOKEN` for `src`. `gh` refuses to sign in while `GH_TOKEN` is set. In PowerShell the variables stay cleared for the rest of that tab. The CLI handles single sign-on in your browser. For GitLab, OpenWaggle always uses `glab`'s stored sign-in and ignores the GitLab token variables.

When GitHub refuses a credential, the message names the one OpenWaggle used. A refused saved token says to replace or remove it in Settings. A refused token variable names the variable. If an organization requires single sign-on for the token, the message carries GitHub's link to authorize it.

## Choose the GitHub credential

For a GitHub host, OpenWaggle uses the first of these that exists:

1. A token you saved for the host in **Settings > Connections > Source control**.
2. A token variable in the environment OpenWaggle started with. `GH_TOKEN` and `GITHUB_TOKEN` apply to github.com and GitHub Enterprise Cloud hosts (`*.ghe.com`). `GH_ENTERPRISE_TOKEN` and `GITHUB_ENTERPRISE_TOKEN` apply only to the host that `GH_HOST` names.
3. Your `gh` sign-in for the host. OpenWaggle asks `gh` for the token of the account it remembered for the repository, then of the active account.

A saved token and a token variable apply to every repository on the host, so they come before the account you picked for a repository. Each GitHub host row in Settings names the credential in use under the host name, for example **Signed in as @jdoe** for the `gh` sign-in or **Token for @jdoe · saved 20 Dec** for a saved token. OpenWaggle asks GitHub for a token's account once, the first time **Settings > Connections** shows the host after OpenWaggle starts, unless saving or using the token already named it.

To save a token, choose **Add token** on the host's row, paste it and choose **Save**. The field says what the token needs and links to the page where GitHub creates one. OpenWaggle checks the token with GitHub first and does not save one GitHub refuses. It sends a token only to a host this list shows as GitHub. For any other host, add it as a GitHub host first. The token is stored encrypted on this computer and is never shown again. **Replace token** saves a new one. **Remove token** asks first, then deletes it.

With a saved token or a token variable, you do not need `gh` to create, read or merge pull requests. Checking out a request's branch still runs `gh`.

The agent's shell commands use the same credential. When the project's remote is on github.com or a `*.ghe.com` host, each command the agent runs with its `bash` or `powershell` tool gets it as `GH_TOKEN`, so `gh` in the agent's shell acts as the same account as OpenWaggle. For your `gh` sign-in, that is the account you picked for the repository, never another one. If you picked none, it is the active account. OpenWaggle looks the credential up for each command, so a token you save or replace in Settings reaches the agent's next command. If a command prints the token, the agent sees `[redacted]` in its place.

The agent's commands get no `GH_TOKEN` from OpenWaggle in these cases:

- The agent's shell already has `GH_TOKEN` or `GITHUB_TOKEN`, from the environment OpenWaggle started with or the workspace setup. The agent's commands use that one.
- The agent's shell has `GH_HOST` set to another host. `gh` would send the token there.
- OpenWaggle finds no credential, or `gh` is not signed in to the account you picked.
- The remote is on GitHub Enterprise Server, GitLab or TanStack Source, or the folder has no remote.
- The session is a chat.

OpenWaggle's GitHub, GitLab and TanStack Source requests go through the proxy in **Settings** > **Connections** > **Network proxy**, or through `HTTPS_PROXY` when none is saved. See [Use a proxy](/docs/configuration/app-settings#use-a-proxy).

## Choose the TanStack Source credential

For a TanStack Source host, OpenWaggle uses the first of these that exists:

1. A token you saved for the host in **Settings > Connections > Source control**.
2. `SRC_TOKEN` in the environment OpenWaggle started with. It applies only to `src`'s default host, the one `SRC_HOST` names, or source.tanstack.com when `SRC_HOST` is not set.
3. Your `src` sign-in for the host.

You save, replace and remove a TanStack Source token the same way as a GitHub token. OpenWaggle checks it with the host first and does not save one the host refuses. With a saved token you do not need `src`, because OpenWaggle also fetches and pushes a request's branch with that token. The agent's shell commands get no TanStack Source token from OpenWaggle.

## How OpenWaggle recognizes a host

OpenWaggle works with github.com, gitlab.com, source.tanstack.com, GitHub Enterprise Server, self-hosted GitLab and self-hosted TanStack Source. In most cases it works out which provider a remote belongs to without any setup. It checks, in this order:

1. Your own choice for the host.
2. A choice the project declares, once you approve it.
3. github.com, gitlab.com, source.tanstack.com, and GitHub Enterprise Cloud hosts (`*.ghe.com`).
4. Hosts you are signed in to with `gh`, `glab` or `src`.
5. A `gh`, `glab` or `src` Git credential helper for the host, a repository path deeper than *owner/repository* (GitLab), or a single `@owner` segment (TanStack Source).
6. A host name that contains `github` or `gitlab`.
7. The merge-request refs the remote advertises (`refs/merge-requests/*`, GitLab only). OpenWaggle remembers the answer for the host.

If none of these answers, the Session Summary asks you once. OpenWaggle does not probe `refs/pull/*` because GitHub Enterprise, GitHub-synced TanStack Source, Gitea and Forgejo all advertise it, so unknown self-hosted servers ask instead of assuming GitHub. Bitbucket, Azure DevOps, Codeberg and gitea.com remotes, and Azure DevOps or Bitbucket Server repository paths, count as other forges and are never asked about, unless a check higher in the list says otherwise. If a non-public host is still matched to the wrong provider on a sign-in or missing-CLI notice, click **Wrong provider?** to switch it in place.

OpenWaggle resolves SSH host aliases from `~/.ssh/config` to the real host first, and `glab`'s `ssh_host` setting maps an SSH host back to its GitLab instance. It never contacts the API of a server you have not confirmed just to identify it.

**Settings > Connections > Source control** lists every host OpenWaggle knows, including hosts from project settings you approved, how it decided each host's provider, and the accounts the CLI holds. There you can change a host's provider to GitHub, GitLab or TanStack Source, mark it as **None of these**, add a host before you clone from it, or forget a provider you chose or OpenWaggle detected.

## Use several accounts on one host

If `gh` holds more than one account for a host, for example a personal account and a GitHub Enterprise Cloud account on github.com, OpenWaggle first tries the account it remembered for the repository, then the active account. When that account cannot see the repository, it tries the others, each with its own stored token, for that one read. OpenWaggle remembers the account that could read the repository. A rate limit, a single sign-on refusal or a network failure does not move on to another account. A saved token or a token variable for the host comes before all of them.

Creating, merging and checking out a request never switch accounts. They run once, as the account that last read the repository, and the merge confirmation names it. If `gh` no longer holds that account, OpenWaggle refuses and names it. OpenWaggle never runs `gh auth switch`, so the active account in your own terminal stays the same.

## Work from a fork

When your branch lives on a fork, OpenWaggle also looks for its request in the repository the fork came from and in a remote named `upstream`. It remembers the repository it finds. TanStack Source does not say where a fork came from, so there OpenWaggle looks only in the fork. Link the request by its address with **Link a pull request**.

## Share host settings with a project

A project can declare its hosts, and where its requests open, in `.openwaggle/settings.json`:

```json
{
  "sourceControl": {
    "hosts": { "git.acme.io": "gitlab" },
    "changeRequestOpenDestination": "website"
  }
}
```

The first time a project declares hosts, the Session Summary asks you to approve them, and they change nothing until you do. You approve each host on its own. A host you approved stays approved when the project adds another, and only a new or changed host asks again. OpenWaggle never stores accounts in project files.

These settings belong to the project, not to one session. OpenWaggle stores them for the repository's main checkout, so they apply to every session of the project, new worktrees included. A host the agent declares from a worktree session applies to the whole project at once. A shared open setting written in a worktree takes effect once that change reaches the main checkout.

You can also tell the agent, for example "our GitLab is git.acme.io and open merge requests on the website". Its `source_control` tool reads the current setup and changes it after you approve. Signing in is always your step. The pull request tools never add a host. They use the hosts listed here.

## If you cannot create a request

- Check that the remote is on GitHub, GitLab or TanStack Source and that OpenWaggle has a credential for that host. For GitHub that is a saved token, a token variable or a `gh` sign-in. For TanStack Source it is a saved token, `SRC_TOKEN` or a `src` sign-in. For GitLab it is a `glab` sign-in. **Settings > Connections > Source control** shows which provider OpenWaggle chose for the host and why.
- On a detached `HEAD`, create or check out a branch first.
- A new feature branch needs at least one commit, or local changes selected under **Commit and push local changes**.
