---
status: proposed
---

# The Pull requests page writes through one channel pinned to the head, and the Host fetches its images

Date: 2026-12-24

Issue #702's Pull requests page (PR 4) lets a person act on any request their accounts can see, not only on one a Session owns. ADR 0098 put every read and write behind the change-request service in the **Session Host**, and ADR 0101 bound the agent's writes to its Session's access mode. The page has no Session, so this record says how a window writes, what it confirms, what the Host keeps for it, and how a private repository's images reach it.

## Decision

- **One write channel.** `change-requests:write` takes the request's address and one `ChangeRequestWrite`, a union discriminated by `action`: comment, edit-comment, reply, resolve-thread, react, update, set-labels, set-reviewers, ready, draft, close, reopen, delete-branch, disable-auto-merge, update-branch, merge, enable-auto-merge, rerun-checks, set-viewed-files and submit-review. The preload has one method for it. Each write goes through the change-request service, so it drops the request's cached reads and tells every window (`change-requests-changed`). It answers a `ChangeRequestWriteResult`: `done`, `refused`, `head-moved`, `cancelled` or `failed`, and never throws to the window.
- **The desktop app confirms the irreversible ones.** Merge, close and delete-branch are confirmed in the main process with a native dialog whose default is Cancel. The desktop handler asks the Host for a candidate first (`write-candidate`, read-only). The candidate either says the write is ready or returns the confirmation's text, read from the request as it is now. Only after the person confirms does the handler call `write-confirmed`. A window cannot skip the dialog: `change-requests:write` is the only write it can reach, and the Host's two phases are Host UI channels the desktop handler calls, not preload methods. A declined dialog answers `cancelled` with "Nothing was changed."
- **Pinned to the head.** Merge, enable-auto-merge and submit-review carry `expectedHeadCommit`, the head the person looked at. The Host reads the request fresh before each one. When the head has moved it answers `head-moved` with the new head and writes nothing. The merge checks are the ones the agent's `pull_request_merge` makes (`mergeRefusal` in `session-change-request-merge.ts`), so the page and the agent refuse the same merges with the same sentences.
- **Review drafts live in the Host.** A review's body and line comments are kept per request in the Host's database (migration 105: `change_request_review_drafts`, `change_request_review_draft_comments`), so a draft survives a restart and is shared by every window. Each comment records the head it was written on. Read against another head, it reads `outdated` and is kept until the person deletes it or submits. A submitted review clears its draft. Limits: 200 comments, 65,536 characters each.
- **Saved views stay in the window.** A saved view is a named list query (view, state, filters) with no Session and no secret. It is kept in the window's localStorage beside the Sidebar's own arrangement, holds at most 30 views, and a view that no longer decodes is dropped on load.
- **Work on this** makes a branch from the request's head by refs alone, under the repository's mutation lock, and creates a Session whose managed worktree is born on that branch, with the request linked to it (source `person`). The flow is described in `.agents/memory/source-control.md`.
- **Linked Sessions.** The page reads, for up to 100 request keys at once, the Sessions that link each request (title, project, watching, archived, and `onRequestBranch`). The read is desktop-only, read-only and Sessionless, and it is read again on `session-change-requests-changed`. `onRequestBranch` drives "Open in Changes" (story 33): the Host asks Git, at the time of the read, which branch the Session's ready Workspace has checked out (its project's checkout when it has none), and compares it with the head branch the link's snapshot holds, or with the `pr-<n>-<head>` name Work on this gives a fork's head. Work on this links with the head it read, so its Session answers true as soon as its worktree is born. A worktree not born yet answers false, so the window reads the linked Sessions that show a Session again when its worktree launch reports a worktree path past checkout (`agent:worktree-launch`), once per Session and path, and on the page's Refresh of a request they name. Each folder is read once per call, four at a time.
- **Keeping the page current.** A write that answers `done` with the request puts it in the page's detail at once, then reads the request again. While a detail is shown, its detail and checks are read again every 60 s while the window is visible (React Query's focus), and when the window is shown again after their 10 s stale time. No timer runs without a detail. The page's Refresh reads every shown section of the request, the shown lists and the figure with `{ fresh: true }` on `change-request:read`, `change-requests:list` and `change-requests:figure`, which drops the service's cached answer (10 s) first: the request's sections for a read, the host's lists and those of its repositories for a list or the figure. A fresh read tells no other window unless the answer changed.
- **A re-run check keeps its row.** GitHub lists a re-run's new run some seconds after it takes the request, so the read after the write can lack it. While the detail is shown, it reads the checks again about 5 s and 15 s after a `done` `rerun-checks`, and cancels those reads when it unmounts or shows another request. Until a read lists every re-run check by name, or for at most 2 minutes, a successful read without one answers the rows shown before the re-run.
- **A diff pinned to a commit.** The Code tab can ask for the changed files and a file's patch of the base against a named head commit (capability `diffAtCommit`), so a page pinned to the head the person reviewed keeps showing that diff after a push. GitHub reads it through its compare endpoint, which answers up to 300 files on one page. A host without the capability answers `unsupported`, and the screen keeps what it read.
- **The Host fetches images, on its own terms.** The window asks for one image of the description or of a comment by the address its Markdown names. The Host never fetches that address as given.
  - It reads the item's own `bodyHTML` and fetches only the `<img>` there that shows that image: the same address, a proxied copy whose `data-canonical-src` names it, or a signed copy whose file is named after the attachment.
  - The image's host must be one GitHub serves user content from: `private-user-images.githubusercontent.com`, `user-images.githubusercontent.com` and `camo.githubusercontent.com` for github.com; the instance and its own subdomains elsewhere. A redirect off that list is refused.
  - The fetch goes through the GitHub client's own `fetch` with no credential, under a 20 s deadline and a 5 MB cap. The cap is read as a stream and stops reading when the body passes it.
  - The bytes must be PNG, JPEG, GIF or WebP, decided by their first bytes and never by a header or a name, so an SVG is refused however it is labelled.
  - The answer is a `data:` URL, so no signed address and no script-bearing format reach the window. The driver keeps the last 48 images, up to 48 MB, keyed by request, item and address.
  - A refusal names its reason (`not-in-item`, `host-not-allowed`, `not-an-image`, `too-large`, `timeout`, `fetch-failed`, `unsupported`) and the screen shows the alt text with a link instead.

## Considered options

- **One preload method per write action.** Rejected. Each method costs preload bytes, which every page loads, and twenty near-identical channels would each need their own validation. A discriminated union decodes in one place.
- **Confirming in the renderer.** Rejected. A compromised or buggy window could skip its own dialog. The main process owns the dialog and the Host's apply phase.
- **Merging at whatever head the host has.** Rejected. A push between reading and clicking Merge would merge code nobody on the page saw. GitHub's `expectedHeadOid` does the same check on the host, and the Host's check answers `head-moved` before anything is sent.
- **Drafts in the window's storage.** Rejected. They would be lost with a window's storage and not shared between windows. A draft also holds review text the person may not want in plain localStorage.
- **Showing images by their own address.** Rejected. A private repository's attachments need the person's GitHub session, which the window does not have. The window's content policy would also have to allow GitHub's image hosts. Signed addresses from `bodyHTML` expire in minutes.
- **Fetching the address the window sends.** Rejected. The Host would then fetch any HTTPS address a window names, which makes it a proxy. Taking the address from the item's own HTML limits it to what the host itself rendered.
- **Fetching with the person's token.** Rejected. The signed and proxied addresses need none, and a token sent to an image host could leak through a redirect.
- **Caching images in the service's section cache.** Rejected. One image outgrows a section's share (4 MB a section, 10 s TTL), so the driver keeps its own bounded cache.

## Consequences

- Twenty write actions add one preload method. With review drafts, Work on this and linked Sessions, slice 2 adds four preload methods in all.
- The image fetch and the compare read are GitHub's. The GitLab drivers answer `unsupported` for both until they implement them.
- On GitHub Enterprise Server, images on the instance's own host may need a signed-in browser session, which the Host does not have. They then answer `fetch-failed`, and the screen falls back to the alt text and a link.
- A pinned diff on GitHub shows at most 300 files. A file past them answers with a sentence that sends the person to GitHub.
- A shown detail costs the host up to three reads a minute while the window is visible: the detail with the person's permissions, and the checks. A Change request watch polls one request every 2 minutes (`WATCH_POLL_MS`) whatever the windows show. A Refresh costs one host read per shown section and per shown list page, past the cache. A re-run of checks costs two more checks reads while the detail is shown.
- `onRequestBranch` costs one local `git symbolic-ref` per Session folder per read of the linked Sessions, never a host call.
- Work on this creates its Session through the Local Session dispatcher. The standalone commands' bundle leaves that flow out, since a command never serves a window.
- The page's channels load with the pull request tools' module on their first call: their reads, writes, schemas, review drafts and their SQL, Work on this and the linked Sessions read. The startup bundle keeps their routing, the `change-requests-changed` publisher, the write dialog, the migration and the module's peers.
- Budgets: none recorded here. Against the stored budgets (main after ADR 0101), the branch measures, in a `perf-budgets` build:
  - `main.startup.{gui,session-host,hive,run,mcp}.bytes` at 10,225,638 (stored 10,223,616).
  - `main.startup.host-node.bytes` at 9,745,793 (stored 9,764,864).
  - `main.startup.modules` at 5,355 (stored 5,360).
  - `main.lazy-modules.bytes` at 11,718,297 (stored 11,665,408).
  - `preload.bytes` at 28,123 (stored 27,904).
  - `main.startup.cli-node.bytes` at 9,493,293 (stored 9,502,720).
  The maintainer records the budgets when the branch is integrated.
