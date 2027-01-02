---
title: "The Pull requests & Issues page"
description: "Find the pull requests that wait on your review and the issues assigned to you, read and review a request, change or merge it, and start a session on it from the Pull requests & Issues page."
order: 4
section: "Using OpenWaggle"
kind: "guide"
---

The **Pull requests & Issues** page lists the open pull and merge requests you take part in, and the issues you are involved in, on every GitHub, GitLab and TanStack Source host you connected, whether or not a session works on them. Two tabs in the page's top bar, **Pull requests** and **Issues**, switch between the two lists. Most of this guide is about pull requests. [Issues](#issues) covers the other tab. Pick one to read its conversation, review its code, re-run its checks, merge it, or start a session on its branch. It is the place to go through your review queue. To open a request for a session's own branch, or to follow one from a session, use the [Session Summary and the inspector](/docs/developer-workflow/pull-requests) instead.

The page reads each host with its own credential. For GitHub that is the one you chose in [Choose the GitHub credential](/docs/developer-workflow/pull-requests#choose-the-github-credential). Everything you do here acts as that account, as if you did it on the host's site. [What each host offers](#what-each-host-offers) lists what GitLab and TanStack Source do differently.

## Open the page

Click **Pull requests & Issues** under **Pages** in the sidebar. Its row shows how many things wait on you, which is the pull requests that wait on your review plus the open issues assigned to you, as [Open a page](/docs/using-openwaggle/sidebar#open-a-page) describes. Point at the number to read it split, such as **3 pull requests need your review · 2 issues assigned to you**.

The page opens on the tab you used last, with that tab's list tab, filters and open item as you left them, also after you restart the app. A link to one request opens the **Pull requests** tab, and a link to one issue opens the **Issues** tab. `Cmd+Shift+[` and `Cmd+Shift+]` (`Ctrl+Shift+[` and `Ctrl+Shift+]` on Windows and Linux) go to the previous and the next tab, and each tab shows its chord beside its name when the bar has room. In a narrow window, as narrow as the sidebar's sheet, the tabs read **PRs** and **Issues**. When a tab has focus, the Left and Right arrow keys move between them too. Each tab keeps its own list tabs, filters, saved views, search and open item while you are on the other.

The old **Pull requests** and **Issues** addresses still work. They open this page on their tab.

The list sits on the left and the open request on the right. Until you pick one, the right side says **Choose a request to read it here.** When the page is narrower than 600 pixels, it shows one side at a time. Wider, the list is 288, 340 or 384 pixels wide as the page grows. Picking a request opens it over the list. The **X** button in its header, **Back to the list**, takes you back to the row you came from. `Escape` does the same, except while you type in a field or a menu is open, where it acts on the field or the menu.

If no source control host is connected, the page says **No source control host connected** and offers **Open Connections**, which opens **Settings > Connections**.

The page lists a host once OpenWaggle has a credential for it. A host with none, such as a GitLab host that `glab` is not signed in to, stays off the page. **Settings > Connections > Source control** still lists it, so you can sign in there.

## Find a request

Three tabs sit above the list. Each counts its requests, with a **+** when a host has more than the first page.

- **Needs my review** lists the requests whose authors asked you for a review.
- **Mine** lists the requests you opened or are assigned to.
- **All** shows both groups, then **Other**, the requests that mention you or that you commented on. A request shows once, in the first group that holds it. A request of yours, or one waiting on your review, can show under **Other** until its own group has read it. Point at the **Other** heading to read this.

The list holds open requests only, newest change first. It reads up to 50 requests per host at first, and **Show more** at the end of a group reads the next ones. When several hosts have more, each gets its own button, such as **Show more from github.com**.

**All hosts**, in the bar at the top of the page, picks one host to list, or all of them. **Refresh** beside it reads the lists and the open request again from the hosts. Both work on the tab you are on.

The search box above **+ Filter** narrows the list as you type. It matches a request's title, repository, number and author, in the rows the list holds, and **Clear search** in the box empties it. The list keeps the text while you are on the **Issues** tab, but not after you restart the app.

**+ Filter** under the search box adds a filter:

- **Project**, the requests of one project's repository. It offers the projects of the rows shown and your recent projects.
- **Checks**, **Passing**, **Failing** or **Running**.
- **Draft**, **Drafts only** or **No drafts**.
- **Label**, one label's name.
- **Author**, a login.

Each filter shows as a chip with its value. Click the chip to change it, or its **X** to clear it. **Clear all** shows once two filters are on, the host included. The page keeps your tab and filters, also after you restart the app.

### What a row tells you

A row shows the request's state icon and its title, then the repository and number and when it last changed. Below that are the author, a checks icon, the review state (**Approved**, **Changes requested** or **Review required**), and up to two labels when the list is wide enough. Point at the checks icon to read it, such as **Checks running**. A folder icon with a slash after the repository means the repository is not a project in OpenWaggle. See [Requests outside your projects](#requests-outside-your-projects).

When sessions work on the request, a last line says how many, such as **1 session**, **watched by 1 session** or **3 sessions, 1 watching**. Click it to open the session, or pick one from its menu when there are several.

### A request on both GitHub and TanStack Source

TanStack Source can sync a repository from GitHub, so each of its pull requests is on both hosts. When both copies have the same repository, number and head commit, the list shows them as one row and counts them once: in the tabs, under the group headings, and in the number on the sidebar's **Pull requests & Issues** row.

The row opens one copy. That is the copy your project's `origin` points to. When no project points to either copy, or each copy has its own project, it is the GitHub copy. The row's checks, review state, labels and draft state are those of the copy it opens, and it takes the later of the two copies' update times. Its sessions line counts the sessions on both copies. A request whose review was asked on one host only shows once under **Needs my review**, as the copy the row opens, even when that is the other host's copy.

After the number, a small button opens the other copy: **+ SRC** on a row that opens GitHub, **+ GH** on a row that opens TanStack Source. It has a darker border than the plain **SRC** mark. **SRC** at the start of a row is not a button. It means the row opens a TanStack Source copy, or that the request is only on TanStack Source. `Tab` moves from a row to its button, and `Enter` opens the other copy. When that request is open, the detail stays on its tab, as it does with the switch below.

An open request that is on both hosts shows **Showing the copy on**, with **GitHub** and **TanStack Source**, above its header. When the detail is wide enough, **Each copy is read from its own host.** follows on the same line. Each copy is read from its own host, so its checks, reviews, comments and actions are that host's. Click the other host to open its copy, on the same tab when that host has it. **Back** returns to the copy you had open. The switch stays while OpenWaggle reads the lists again or one of the hosts cannot be read, and goes once both hosts answer and the copies have parted, or a filter leaves one of them out.

The copies show as two rows when:

- Their head commits differ, for example until TanStack Source syncs a push. They join again once both have the same head.
- You choose one host in **All hosts**. The list then reads only that host, so the row opens that host's copy and has no button for the other.
- A filter matches one copy and not the other, such as a label that only one host's copy has. The request then shows as the copy that matches. The **Checks** filter leaves TanStack Source requests out, so under it the request is its GitHub copy.
- OpenWaggle read one copy and not the other. TanStack Source's lists do not name a request's head commit. While a GitHub host is connected, OpenWaggle therefore also reads the first 100 open pull requests of their repositories, up to 10 repositories for each list it reads, and gives those reads 3 seconds. A request past the first 100, in an eleventh repository, or whose read fails or takes longer, shows as two rows until a later read finds both heads. Until then, the sidebar's number can count it twice.

The pull requests part of the sidebar's number finds matching copies among the up to 20 requests it reads from each host. While GitHub cannot be read, the number keeps GitHub's last count and has nothing to match TanStack Source's requests with, so a request on both hosts can count twice until GitHub answers again.

### Save a view

To come back to a tab and its filters, click the bookmark button at the end of the tabs, **Save view**. OpenWaggle suggests a name from the tab and filters, such as `Mine · Failing`. Change it if you like, then choose **Save view**.

Saved views show under the tabs. Click one to open its tab and filters. The view that matches what the list shows is highlighted. Each view's menu has **Rename** and **Remove**, and **Undo** brings back a view you just removed. OpenWaggle keeps up to 30 saved views on this computer.

### When a host cannot be read

A host that fails gets one quiet row in the list, with the host's name and its reason, and the other hosts' requests still show. **Open Settings > Connections** appears when you need to sign in. Otherwise **Retry** reads it again. When the host limits how often OpenWaggle reads, the row says when to try again.

A host that cannot answer a tab, such as one that cannot tell which requests wait on your review, says so in one line with nothing to press. It is not a failure, and the other hosts' requests show as usual.

## Read a request

The request's header shows its title and number, a state badge (**Open**, **Draft**, **Merged** or **Closed**), and a sentence such as "mkoval wants to merge 3 commits into `main` from `fix-login`". A request from a fork names its branch with the fork's owner, such as `octo-dev:fix-login`. Each branch name has a copy button. Next come the repository, when the request last changed, and the actions. Under them, **Reviewers** shows who was asked and where each stands, **Labels** the labels, **Closes** the issues its description says it closes, and **Merge** what blocks a merge. Click an issue in **Closes** to open it on the **Issues** tab.

When the detail is narrow, **Details** beside the branches shows or hides the repository, reviewers and labels, so the actions and the tabs stay in view.

The actions stay on one line at every width. As the detail narrows, the host's button, such as **GitHub**, and then **Watch** show their icon alone, then the buttons lose their icons, then **Watch** and the host's button move into the **…** menu. Once a session works on the request, **Open in Changes** and **Work on this** follow them. **Watch** shows only once a session works on the request, and **Open in Changes** only while that session has the request's branch checked out. A **Work on this** that starts the first session stays in the line. On the narrowest detail, the merge button says its method's short name, such as **Squash**. A button keeps its name when it shows its icon alone or moves into the menu, so pointing at it or a screen reader still says what it does. An action that is off in the line is off in the menu too, and choosing it says why under the actions.

The detail has four tabs: **Conversation**, **Code**, **Checks** and **Commits**. Each tab's label carries a count: comments, changed files, failed checks or passed out of all, and commits. The Left and Right arrow keys, `Home` and `End` move between them. A tab shows only when the request's host can read that part, so a host that keeps no checks has no **Checks** tab. **Conversation** always shows, since it starts with the description. When it is the only tab, the detail shows it without a tab row.

The open request's details and checks update every minute while the window is showing. A change you make here shows at once, in every window. OpenWaggle reads the lists, and the number on the **Pull requests & Issues** row in the sidebar, again 5 seconds after it sees a request change. That covers a change made in any window or by an agent, and one OpenWaggle notices when it reads the request, for example while a session watches it. It also reads the number every 5 minutes. Use **Refresh** when you want the latest at once.

### The conversation

**Conversation** starts with the request's description, then lists comments, reviews, review threads and events such as pushes, in the order they happened. A review thread shows the lines of code it is about. A resolved thread starts folded.

- To comment, write in **Leave a comment** at the end and choose **Comment**.
- To answer a review thread, choose **Reply**. **Resolve** marks the thread resolved, and **Unresolve** opens it again.
- To react, choose **Add a reaction** and pick one of eight. Click a reaction you gave to take it back.
- To edit your own comment or review, use its pencil, **Edit this comment** or **Edit this review**.

`Cmd+Enter` on macOS or `Ctrl+Enter` on Windows and Linux sends, and `Escape` cancels. If the host refuses, the sentence shows under the field and your text stays.

The description and comments show their Markdown formatted. A table fits its comment and wraps its text. When the detail is narrow, or a table has more columns than fit, the table scrolls sideways inside its comment, and the page itself never scrolls sideways.

When a session works on the request, a review comment on a line offers **Ask the agent**. It opens the session and adds the comment, with its code, to the composer. Nothing is sent until you send it.

Images in the description and comments show inline, also in private repositories. OpenWaggle fetches each image itself, only from GitHub's own image addresses, and only PNG, JPEG, GIF and WebP up to 5 MB. An image it cannot show reads as its alt text with **See it on GitHub**. On GitHub Enterprise Server, images stored on the server itself can need a browser that is signed in, so they may show as that link. OpenWaggle fetches no images from GitLab or TanStack Source, so there each image reads as its alt text with **See it on GitLab** or **See it on TanStack Source**.

### The code

**Code** shows the changed files as a tree beside one file's changes. Type in **Filter files** to narrow the tree. When the detail is narrow, **Files** shows the tree in place of the file. The button at the left of the toolbar, **Hide list**, hides the page's list so the code gets the whole width. Press it again to bring the list back.

Check **Viewed** on a file once you have read it. OpenWaggle marks it viewed on GitHub too, and the toolbar counts the files you viewed. GitLab and TanStack Source keep no viewed marks, so their files have no **Viewed** box.

The tab keeps showing the commit it opened on, so the code does not change under you while you review. When someone pushes, a bar says **This pull request has new commits.** and names the commit you see. **Load new commits** moves the tab to the new head.

The tree reads the request's files 100 at a time. The toolbar counts what it has read, such as `100 of 327 files`, and **Load more files** at the end of the tree reads the next 100. GitHub lists at most 3,000 files for a request. For a larger one, the toolbar says `Only 3,000 of 3,109 files listed`, the end of the tree says **GitHub lists only the first 3,000 files, so 109 more files are not listed here.**, and **See all files on GitHub** opens the whole list.

After a push, the tree reads no more pages until you choose **Load new commits**, and its end says how many files it has not listed. A file you had not opened yet still shows as it was at the commit you see. For that, OpenWaggle asks GitHub to compare the commit with the base branch, and GitHub compares only the first 300 files. A file past them says so and sends you to GitHub. TanStack Source cannot read an older commit, so there such a file says **This file was not read before the new commits arrived. Load them to read it.**

### Write a review

1. In **Code**, click a line, or select a range of lines, to open a comment box.
2. Write the comment and choose **Add to review**. It shows as a draft on its lines. You can edit or delete it.
3. Add as many comments as you need. The bar above the files counts them, such as **2 draft comments, kept until you submit the review.**
4. Choose **Submit review**. Add a summary if you like, pick **Comment**, **Approve** or **Request changes**, and choose **Submit review**.

The form offers only the verdicts the host and your permissions allow. With one left, it offers no choice and names it, such as **This review is a comment.** That is what you see on your own pull request on GitHub, which takes only a comment there.

OpenWaggle keeps a review's draft on this computer until you submit it. It stays after you quit the app, and every window shows the same draft. A draft holds up to 200 comments.

A draft comment whose lines are gone after **Load new commits** becomes outdated. The bar counts them, such as **1 outdated comment**, and lists them with **Delete**. Submitting the review does not send outdated comments.

A comment you were still writing when you chose **Load new commits** moves above the files and keeps its text. It cannot go on the old lines. Select lines in the new commits to put it there, or choose **Discard**.

Once the host takes the review, OpenWaggle removes from the draft the comments it sent, the outdated comments and the summary. A comment or summary you wrote in another window while the review was sending stays in the draft.

### Checks and commits

**Checks** lists the checks of the head commit, grouped as **Failed**, **Waiting for approval**, **Running**, **Passed** and **Skipped**. On GitHub, a workflow run from a fork, a first-time contributor or a bot can wait for a maintainer to approve it before it starts. GitHub lists no check for such a run, so OpenWaggle reads it from the head commit's workflow runs and shows it under **Waiting for approval**, with no **Log** and no re-run. Above the list, a line says how many runs wait. If you maintain the repository, **Approve and run** approves them all, so they start. OpenWaggle asks first, in a dialog that starts on **Cancel** and names whose code the runs would run. Read the changes before you approve. If new commits arrived since you opened the request, it approves nothing and says so. If GitHub refuses a run, for example because your account cannot approve it, the line shows GitHub's reason. The agent never approves a run. It tells you that the runs wait, so you decide. The list's row says what GitHub's checks say, so it shows such a request as passing. Each check can show the last lines of its log, with a link to the whole log on the site that ran it. A check whose log or re-run its host does not keep shows no **Log** or re-run button, and its link opens it on the site that ran it. On GitHub that is a commit status or another service's check. On GitLab it is a status another service set, and a pipeline row has no **Log** of its own, since its jobs hold the logs. On TanStack Source it is a check copied from GitHub. **Re-run failed** runs every failed check that can re-run, and each such failed or passed check has its own re-run button. The host takes a few seconds to list a re-run. Until it does, for up to 2 minutes, the check moves under **Running**, reads **Re-running…** and offers no **Log**. When the host refuses to re-run a check, the check's row says why, and the check stays where it was.

**Commits** lists the request's commits, oldest first, each with its checks, author, time and short SHA. **Load more commits** reads the rest of a long list.

## Change a request

A control shows only when the host can make that change and, where the host says, your permissions on the repository allow it. TanStack Source does not say what you may do, so it shows every control it has, and refuses a change you may not make.

- **Title and base branch.** Click the pencil beside the title, **Edit title**. The title turns into a **Title** field in place. While the request is open, a **Base branch** field sits beside it, on a host that can move a request to another branch. GitLab calls it **Target branch**. Change either, then choose **Save**.
- **Description.** The header does not edit the description. Click the pencil on the description's card at the top of **Conversation**, **Edit description**, change the text in place and choose **Save**.
- **Labels.** Click the pencil on the **Labels** row, **Edit labels**, and click a label to add or remove it.
- **Reviewers.** Click the pencil on the **Reviewers** row, **Edit reviewers**. Type in **Search people and teams** and click a person or team to ask them, or to stop asking. You can change reviewers only while the request is open.

`Cmd+Enter` or `Ctrl+Enter` saves the title and the description, and `Escape` cancels. A label or reviewer changes as soon as you click it.

The **…** button at the end of the actions, **More actions for this pull request**, holds the actions a narrow detail moved out of the line, then the rest:

- **Link to session…**, when the repository is a project here. It lists every session of the project, newest first, without archived ones, 50 at a time. **Load more sessions** at the end of the list shows the next 50. Type in **Search Sessions** to search all of them by title or by a request they link, as the [sidebar's search](/docs/using-openwaggle/sidebar#search) does. Text from the project's folder path matches every session. Click a session to link the request to it. A session that already links the request is checked and offers **Unlink** instead. The list stays open, so you can link several. Press `Escape` to close it.
- **Mark ready for review** on a draft, and **Convert to draft** on an open request.
- **Update branch with a merge** and **Update branch by rebase**, when the base branch has commits the request lacks.
- **Close pull request**, and **Reopen pull request** once it is closed.
- **Delete branch**, once the request is merged or closed.

## Merge a request

The merge button names its method, such as **Squash and merge**. Its arrow, **Merge options**, picks **Create a merge commit**, **Squash and merge** or **Rebase and merge**, among those the repository allows. When the repository allows auto-merge, the menu also offers **Merge when checks pass**, and **Turn off auto-merge** once it is on.

The **Merge** row in the header says **Nothing blocks a merge.**, or lists what does, such as a failing required check or a missing approval. A red cross marks what someone has to fix: conflicts, a failed required check, a required job that waits for an environment's reviewer, requested changes or a missing approval. A dashed circle marks what clears by itself, such as a required check still running or GitHub still working out whether the request can merge. When workflow runs wait for approval, a note under the row says so: the checks they start are not counted until someone approves them. A draft gets the draft mark. While something blocks it, the merge button is off, and pointing at it shows why. The reasons are the same as the inspector's, listed under [Check and merge a request](/docs/developer-workflow/pull-requests#check-and-merge-a-request).

### What asks before it acts

A merge, closing a request and deleting its branch each open a dialog first, with **Cancel** chosen. The dialog names the request and its branches, and for a merge the method and the head commit. Press `Escape` or choose **Cancel** to stop, and nothing changes. Every other change on this page happens as soon as you choose it.

### When new commits arrive while you look

A merge, **Merge when checks pass** and a review are tied to the head commit you looked at. Just before it sends one, OpenWaggle reads the request again. If someone pushed in the meantime, it sends nothing and says so:

- A merge says **New commits arrived (now at abc1234), so this was not merged. Look at them in Commits or Code, then merge again.**
- **Merge when checks pass** says **New commits arrived (now at abc1234), so auto-merge was not turned on. Look at them in Commits or Code, then try again.**
- A review says **This pull request has new commits, so the review was not sent. Your comments and summary are kept.**

The page has already read the request again by then. Before you merge again, look at the new commits in **Commits**, or choose **Load new commits** in **Code**. For a review, choose **Load new commits**, check your comments on the new code, and submit again.

## Work on a request

**Work on this** starts a session on the request's branch. OpenWaggle creates the session in the project that holds the repository, in a new worktree, titled with the request's number and title, and opens it. The request is linked to the session, so it shows in the session's [Summary](/docs/using-openwaggle/session-summary#follow-the-sessions-pull-requests) and its row.

The worktree's branch depends on where the request comes from:

- A request from a branch of the repository itself gets a local branch with the same name, which tracks that branch. A push from the session updates the request.
- A request from a fork gets a local branch named `pr-NUMBER-BRANCH` (`mr-NUMBER-BRANCH` on GitLab), which tracks nothing.

OpenWaggle makes the branch without touching the project's own folder. It refuses, and says what to do, when the branch is checked out in another folder, when your local branch has commits the request lacks, when the request is merged or closed, or when another OpenWaggle process is changing the repository and does not finish in time. That refusal names the process.

If **Work on this** already started a session on the request's branch in that project, and you have not archived it, choosing **Work on this** again opens that session instead of starting another.

Sometimes OpenWaggle creates the session but a later step fails. It still opens the session, with a message over it that stays until you close it. The message says one of these:

- The worktree could not be put on the request's branch, so the session's first run starts on a branch of its own. Check out the request's branch there.
- Your local branch already tracks another branch, so OpenWaggle left it as it was. A push goes there, not to the request.
- The request could not be linked to the session. Link it from the session to watch it there.

Once a session works on the request, the header offers:

- **Open Session**, which opens the newest session that works on it.
- **Open in Changes**, which opens that session's Changes panel, when its worktree has the request's branch checked out.
- **Work on this**, which opens the session it started before while that session is still on the request's branch, and otherwise starts a new one.
- **Watch**, which tells that session when the checks fail or pass. It shows **Watching** while it runs. Click it again to stop. Once every check on the head has finished, **Watch** is off, since a watch would end at once. While a check still runs, **Watch** stays on, even after another has failed. Choosing it says so under the actions. Watch again after the next push. See [Watch a request](/docs/developer-workflow/pull-requests#watch-a-request) for what a watch sends.

## Requests outside your projects

You can read, review, change and merge any request your account can see, whether or not its repository is one of your projects. When it is not, the header shows **Not a project** beside the repository and the row shows the folder icon.

Choosing **Work on this** on an open request outside your projects opens **Clone and work on this**. Pick a parent folder with **Choose…** or by typing a path, then check the folder name and full destination path. OpenWaggle remembers the last parent folder you cloned into and falls back to the parent of your most recent project.

OpenWaggle checks the destination as you edit it:

- If the folder does not exist yet, choose **Clone and work on this** to clone the repository over HTTPS using the host's configured credential, add it as a project, and start a session on the request's branch.
- If the folder already holds a clone of the same repository, choose **Add project and work on this** to add that folder as a project and start the session without cloning again.
- If the folder already exists and holds something else, OpenWaggle warns you and keeps the action off until you pick another folder or name.

While a clone runs, OpenWaggle shows its progress and **Cancel** stops the clone and removes the partial folder it created. If the clone fails because of authentication, permissions or the network, OpenWaggle shows what happened and offers **Try again**. Once the repository is added, its rows lose the folder icon and the header loses **Not a project**.

## Issues

The **Issues** tab lists the issues you take part in on the same hosts. Its tabs are **Assigned**, **Created**, **Involved** and **All**, with **Open**, **Closed** and **All** beside them for the state. A search box and **+ Filter** narrow the list, and **Save view** keeps a tab and its filters, as on the **Pull requests** tab. The tab picks up a host from **All hosts** and **Refresh** in the bar, and **New issue** in the bar starts an issue from a template. Pick an issue to read it, comment, change its labels and assignees, close it or reopen it, and link sessions to it.

An issue that a pull or merge request will close shows **Fixed by** under its labels and assignees, with each request's number and title and its state. Click one to open it on the **Pull requests** tab. TanStack Source has no such link, so its issues show no **Fixed by**. OpenWaggle reads the link in a second request, so an issue still opens when the host cannot give it.

### Work on an issue

**Work on this** in an issue's header starts a session on the issue. An issue has no branch, so OpenWaggle creates a new session in the project that holds the issue's repository, in a new worktree, titled with **Issue**, the issue's number and its title. It opens the session and links the issue to it, so the issue lists the session beside it.

The session's composer already holds a message for you to edit and send. It names the issue by number and title, gives its address, and quotes the first 1,200 characters of its description, cut at a word and ended with an ellipsis when it is longer. OpenWaggle does not send it.

When the issue's repository is not one of your projects, **Work on this** opens **Clone and work on this**, the same dialog as for a request outside your projects. Once the clone finishes and the repository is a project, OpenWaggle starts the session in it. If the folder or its repository is gone, or the issue's host is one OpenWaggle cannot read, it says what to do under the header and starts nothing. A closed issue can be worked on too. If the session starts but the issue cannot be linked, the session opens with a message over it that stays until you close it. Use **Link session** in the issue to link it.

**Watch** in an issue's top bar tells a session about the issue. It reads **Watching** while the watch runs, and a click stops it. The session hears when someone other than the session's own account comments, when the issue closes or reopens, and when its labels or assignees change. Starting a watch links the issue to the session first, and the session's **Linked items** list shows an eye on the issue's row that does the same. The watch goes on after the issue closes, since a reopen is news too. It stops when you unlink the issue, after 10 messages in a row that held only comments, or after 8 failed reads. A bot notice that asks for nothing sends nothing, as it does for a request. Ask the agent in the session to watch an issue and it uses its `issue_watch` tool. [Watch a request](/docs/developer-workflow/pull-requests#watch-a-request) says how a watch reads and what its message holds.

## What each host offers

The page works the same way on GitHub, GitLab and TanStack Source, but a control or a tab the host cannot fill does not show. GitHub has everything this page describes. This table lists where the other two differ.

| | GitLab | TanStack Source |
| --- | --- | --- |
| Request and number | Merge request, `!212`, with **GL** before the repository | Pull request, `#212`, with **SRC** before the repository |
| Credential | Your `glab` sign-in only | A token saved in Settings, then `SRC_TOKEN` on `src`'s default host, then your `src` sign-in |
| Review verdicts | **Comment** and **Approve** | **Comment**, **Approve** and **Request changes** |
| Merge methods | **Create a merge commit** and **Squash and merge**. **Update branch by rebase** is the only update | All three, and both updates |
| **Merge when checks pass** | Yes | No. **Turn off auto-merge** stops one turned on elsewhere |
| **Delete branch** | On a merged or closed request, while the branch still exists | No |
| Base branch | Changed in **Target branch** | Cannot be changed |
| Code after a push | Read at the commit you see | A file you had not opened waits for **Load new commits** |
| **Viewed** box and inline images | No. An image links to GitLab | No. An image links to TanStack Source |
| Reactions | On comments, not on reviews or approvals | None |
| Checks icon and review state on a row | Shown | Not shown. Open the request to see its checks |
| Commits | Each with its checks | The newest 250, with no checks per commit |

OpenWaggle needs GitLab 16.3 or later for merge requests. GitLab lists merge requests across the host under the same tabs. **Other** leaves out the merge requests that only mention you or that you only commented on, because GitLab cannot list those. A self-managed GitLab older than 17.11 does not offer every filter these tabs ask for. OpenWaggle then asks again without it. Before 17.11, **Mine** holds only the merge requests you opened. Before 17.3, **Needs my review** also holds the ones you already reviewed. Before 17.2, OpenWaggle applies the label filter to the merge requests it read.

TanStack Source lists pull requests across the host too. Each tab reads up to 100 requests for each way you take part: you opened it, it is assigned to you, your review was asked, or it mentions you. **Other** leaves out the requests you only commented on. A request you opened on GitHub that TanStack Source synced counts as yours. A request in a repository that TanStack Source syncs from GitHub shows as one row, as [A request on both GitHub and TanStack Source](#a-request-on-both-github-and-tanstack-source) describes. The **Checks** filter leaves out TanStack Source requests, because the list does not say how their checks stand. OpenWaggle does not show a comment that TanStack Source holds for a maintainer to review, and does not open a held request, so read those on TanStack Source.

On GitLab and TanStack Source, OpenWaggle applies some filters to the requests it read instead of asking the host. A filtered group can then show fewer requests than it read, and **Show more** can still find more.
