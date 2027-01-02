# Issues

Issue tracker contract, registry seam, built-in GitHub/GitLab/TanStack Source issue drivers,
linked issues persistence, `issue_*` agent tools, and renderer linked-issue UI (#702).
Load when touching issue tracker drivers, `session_issue_links`, Local Session revision 42,
`issue_*` tools, or linked-issue views across sidebar, Summary, composer `#`, and transcript links.

## Contract and URL parsing

- Shared types live in `src/shared/types/issue-tracker.ts`, `src/shared/types/issue-page.ts`, and `src/shared/types/linked-issue.ts`, with Effect schemas in `src/shared/schemas/issue-page.ts` and `src/shared/schemas/linked-issue.ts`.
- `IssueTrackerId` is an open `string` (built-ins `'github' | 'gitlab' | 'tanstack-source'`) so an extension can register a tracker later (#702 story 66).
- `src/shared/utils/issue-url.ts` parses GitHub (`/owner/repo/issues/N`), GitLab (`/group/.../repo/-/issues/N` and `/issues/N` on GitLab hosts), and TanStack Source (`/@owner/repo/issues/N` or `/issues/N` on TanStack Source hosts), falling back to plain URL links for unknown hosts. `linkedIssueKey` uses one canonical `issue:` prefix (lowercased) across all parsed path shapes so `/owner/repo/issues/N`, `/-/issues/N`, and `/@owner/repo/issues/N` always match driver refreshes and never mutate when a self-hosted host is configured later.
- GitLab addresses under `/-/` are `issues/N`, `issues/incident/N` and `work_items/N` (recent GitLab versions give issues the last); all three canonicalise to `/-/issues/N`, and the GitLab mapper (`gitlab-issue-driver-mappers.ts`) carries that one address in every row and detail. The legacy `/group/sub/project/issues/N` shape counts as GitLab only where a host test says so: `issue-page-api.ts`'s `resolveIssueTarget` asks `trackerForHost` first and parses with that answer (as `linked-issues.ts` does), so a configured GitLab, GitHub Enterprise or TanStack Source host is read by its Settings tracker, not by `isKnownIssueHost` alone.
- The Issues page's lists (`issue-page-list-api.ts`): a host-wide list (`listInvolvingViewer`) answers only for the signed-in viewer (GitHub `involves:@me`/`author:@me`/`assignee:@me`, GitLab `created_by_me`/`assigned_to_me`), so Assigned, Created and Involved never hold another person's issue, and "All" is no wider by itself. The first page of "All" therefore adds the issues of the open projects' repositories on the host (distinct repositories, at most 20, read with `service.list`), merged with the host rows by address, at most `limit` repository rows the host list does not hold (repositories have no cursor; the Repository filter pages the host search for older ones); later pages continue the host list alone. A host with no host-wide list reads the same repositories for every view. The projects come from the Pull requests page's catalogue (`liveProjectRepositories()`, every remote of every project, `origin` first): a project whose `origin` is on TanStack Source still names its `github` remote's repository (resolving only the primary remote once hid it, #702 follow-up). A lazy module's hand-listed peers miss a new shared import only at runtime (`(0, c5.webUrl) is not a function` in hidden QA): `issue-page-api.ts` and the GitLab mapper read no `@shared/utils` member the peers list lacks.
- Never trust a URL path shape (`/-/issues/`, `/@owner/repo/issues/`) or caller-supplied `tracker`/`host` on an untrusted host: `issue-tool-handlers.ts`, `issue-page-api.ts`, `issue-page-list-api.ts` (`query.page`), and `issue-page-write-api.ts` (`createIssueFromWindow`) verify the host against configured/known hosts, reject guessed sources (`host-name`, `repository-path`), and require the resolved provider to match. Background refresh (`linked-issue-refresh.ts`) checks `isTrustedIssueHostTarget` before calling drivers.

## Local Session revision 42 and Migration 107

- `v1.0.0-beta.59` already shipped revision 41; adding the 10 issue IPC channels (`linked-issues:{list,summaries,link,unlink}`, `issue:read`, `issues:{list,write,create,templates,linked-sessions}`) and `session-issues-changed` / `issues-changed` events required bumping `LOCAL_SESSION_CURRENT_REVISION` to `42` (`LOCAL_SESSION_ISSUES_REVISION` in `src/shared/types/host-ui-revision-42.ts`).
- Migration 107 (`src/main/services/issue-link-migration.ts`) creates `session_issue_links` with `idx_session_issue_links_issue` (FK cascade on `sessions(id)`) for many-to-many Session <-> Issue links, dismissal tombstones (`dismissed_at`), and cached snapshots (`snapshot_json`).
- `sqlite-session-issue-link-copy.ts` copies active links on `operation === 'fork'`, which covers both Session fork and `sessions:clone-to-new`.

## Registry seam, service, and lazy drivers

- `src/main/ports/issue-tracker-driver.ts` defines the `IssueTrackerDriver` port (capability flags, never throws, returns `IssueOutcome<T>`).
- `src/main/services/source-control/issue-tracker-registry.ts` provides the runtime registry seam (`registerIssueTrackerDriver`, `unregisterIssueTrackerDriver`, `getIssueTrackerDriver`, `listIssueTrackerDrivers`).
- `issue-tracker-service.ts` caches reads (10s TTL, in-flight coalescing, `fresh` invalidation) and emits `issues-changed` notifications for both UI channels and agent tools.
- The three built-in drivers stay inside the existing source-control lazy modules (`github-change-requests-module.js`, `gitlab-module.js`, `tanstack-source-module.js`) and reuse `resolveProviderCredential`:
  - GitHub: GraphQL + REST, plus `.github/ISSUE_TEMPLATE` YAML forms, Markdown templates, `config.yml` (`contact_links[].url` strictly filtered to `https:` via `httpsLink` and `issueContactLinkSchema`), and legacy `.github/ISSUE_TEMPLATE.md`.
  - GitLab: `glab api` GraphQL/REST and `.gitlab/issue_templates/*.md`.
  - TanStack Source: `/api/v1` REST endpoints with `isHeld` moderation screening on reads and all writes (create, comment, update, state changes per ADR 0109).

## Agent tools (`issue_*`)

- Registered on demand under `src/main/adapters/pi/issue-tools/` and loaded lazily inside `pull-request-tools-module.js` (excluded from chats alongside `pull_request_*`).
- Seven tools with strict flat TypeBox schemas (`additionalProperties: false`): `issue_list`, `issue_read`, `issue_create` (auto-links to the Session), `issue_comment`, `issue_update`, `issue_link`, `issue_unlink`.
- `issue_update` checks authorization per mutated grant (`edit`, `labels`, `assignees`, `close`/`reopen`) before executing any write, and previews every changed field so a `close` grant cannot silently cover edits, labels, or assignees. `issue_create` previews title, labels, assignees, and body.
- `ISSUE_REQUESTER_ID` (`openwaggle:issues`) is handled alongside `PULL_REQUEST_REQUESTER_ID` in `agent-authorization-labels.ts`, `pull-request-authorization.ts`, `agent-authorization-request.ts`, and `agent-authorization-grants.ts`: approvals show `"Change an issue"` / resource labels, and standing grants are stored on this machine only (ADR 0101), never in `.openwaggle/settings.json`.

## Renderer linked-issue UI

- All linked-issue components live inside the existing lazy `change-request-links` and `session-summary` chunks to protect `renderer.initial.bytes` and `renderer.chat-surface.bytes`.
- State colour tokens follow ADR 0021 / ADR 0105: `text-success` for open, `text-review` for closed (completed), `text-neutral` for closed as `not-planned`, and `text-text-tertiary` for unread or plain links. Never use `text-accent` for issue state.

## One page with two tabs (ADR 0112)

- The Pull requests and Issues pages are one sidebar page, `pull-requests-issues` (`shared/lib/sidebar-pages.ts`). `/pages/pull-requests` and `/pages/issues` redirect (`routes/pages.$page.tsx`) to it with a `kind` search param; `sanitizePageOrder` maps a stored `pull-requests` to it and drops `issues`. Its tabs sit in `SidebarPageFrame`'s bar (`tabsInBar`, `SidebarPageHeaderTabs` portals them), so the per-kind header controls (`PullRequestsHeaderControls`, `IssuesHeaderControls`) render through `SidebarPageHeaderActions` into the same bar and go icon-only under `@max-[36rem]/page-bar`, while the tabs take their short names by window (`max-md`), not by bar width, as C2 does (`usePageLayout` sets the list's 288/340/384 px by the page's width: under 600 one pane, 600, 700 and 876 px the steps).
- State: `page-kind-store.ts` (kind and each kind's selected item), `pull-requests-view-store.ts` and `issues-view-store.ts` persist with zustand's default storage, the window's `localStorage`, not `mainWindowStorage`. Only the active kind's body is mounted, so the other's queries do not run. The page must stay out of a Session pop-out, which `mainWindowStorage` exists to protect (`session-pop-out.md`); see the section below for why the import is avoided.
- The sidebar figure adds pull requests waiting for review to open issues assigned to the person (`needs-you-figure.ts`). `PullRequestsFigure` is a lazy chunk mounted after first paint, so its two reads (`useChangeRequestFigure`, `useAssignedIssuesFigure`) run after chat ready; the issues part shares the Assigned tab's foreground first-page list query, so it is capped at one page per host ("N+").
- `IssueDetail.fixedBy` is read in a second, best-effort request (`github-issue-driver-fixed-by.ts`; GitLab `closed_by`): a failure leaves the key out, never fails the detail. GitHub asks `first: 5` and the list is then sorted newest first, so the five shown are the host's first five. A request's "Closes" row is parsed from its description (`closing-issues.ts`); both rows call `navigate` to the other tab's address.
- The `Mod+Shift+[` and `Mod+Shift+]` chords (and the `{`/`}` a recorder stores for them) are in `RESERVED_SHORTCUT_KEYS`; ⌘1 to ⌘9 stay with pinned sessions. The page's listener is a plain `keydown` on `event.code`.

### Modules its lazy chunks must not import (chat-ready requests and asset files)

Measured on the merge of the two pages (renderer build against its base, chat-ready chunk lists by source map): a lazy import of `shared/lib/main-window-storage.ts` (persisted stores), of `shared/hooks/useStableHotkey.ts` or of `@tanstack/react-hotkeys` hooks each moved the module into a chunk of its own, +1 `renderer.chat-ready.requests` and `.chunks`. The page's stores use zustand's default `localStorage`, and its tab shortcut is a plain `keydown` listener. Small modules shared only by two lazy chunks (a hook, a key helper, an icon) add `renderer.assets.files`: two lazy chunks sharing `tab-keys`, `useOpenPageItem`, `useNeedsYou` or `page-view-storage` each added a file, and `renderer.assets.files` rounds to 4, so the budget held only once all four were written into their callers.

## List row fields (C2)

- `IssueSummary.commentCount` comes in each driver's list answer: GitHub `comments { totalCount }`, GitLab REST `user_notes_count`, TanStack Source `comments` on a `/issues` row (it was read as `commentCount`, so always 0). Source's `/repos/{o}/{r}/issues` answers `{ items, next }` with `next` as `?cursor=`, a hundred rows a page; a single issue's answer has `timeline`, no count, and objects in `assignees`. Source's host-wide `/search/issues` carries no comment count: its issue rows say 0 and the row hides a 0.
