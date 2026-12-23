# Usage & Cost layouts and a fast scan

Status: approved by the maintainer (December 2026). Owner: the Usage & Cost view (CONTEXT.md).

## Problems

1. Sessions in a removed managed worktree were listed under the worktree's UUID folder instead of
   their project: the scanner resolved a worktree through its `.git` pointer, which the removal
   deletes. Fixed by resolving through the worktree's Workspace record (CONTEXT.md: Owning
   project).
2. The page took 6.4 s to open on 30 days after a restart and 4.1 s on every open of All time
   (3,666 Pi session files, 4.2 GB). The scanner kept every usage record (355,000) in memory, only
   for the 1,500 most recent files, and kept nothing across restarts. The page showed a
   full-screen "Scanning" message until the whole scan finished, also when the range changed.
3. The page showed one fixed arrangement, and its sparklines and bars did nothing when clicked.

## Usage layouts

A **Usage layout** is one fixed arrangement of the page's data. The page has three, as tabs:

| Layout | Shows |
|---|---|
| **Projects** (default) | A daily chart stacked by project, and the project list under it. Ticking projects narrows the chart and the totals to them; no tick shows every project. Hovering a day shows its breakdown; clicking a day pins it, re-ranks the list to that day and turns the totals into that day's. A button makes the chart taller. |
| **Models** | Every model with tokens, cache hit rate, cost per million tokens and spend, and a project × model grid. A row is one model name from Pi's catalog without its region (`Claude Opus 5.5` adds up `anthropic/claude-opus-5-5` and Bedrock's `eu.anthropic.claude-opus-5-5`); a model Pi does not know is its own row by provider and id. |
| **Hives & sessions** | Each Hive's spend with its Workers counted in, and the most expensive sessions. |

Shared by every layout: the range (7, 30, 90 days, All time), the origin filter, a Cost/Tokens
switch, the totals strip (spend, tokens, sessions, worktrees) and the ticked projects, which filter
Models and Hives & sessions too.

The page remembers its layout, the Cost/Tokens switch and the range on this machine. Ticked
projects and a pinned day reset on every visit, so a filter left from an earlier visit never makes
the totals look wrong.

Every session is grouped under its owning project; a person never sorts worktrees out. A removed
worktree with no Workspace record is matched by its folder layout when that layout names the
repository: `~/.openwaggle/worktrees/<repo>/<id>`, `~/.herdr/worktrees/<repo>/<branch>` and
`~/.codex/worktrees/<id>/<repo>`. It joins the one known project with that folder name, and stays
on its own when two projects share the name or none has it.

The chart's layers use the theme's series palette (`--color-series-1` to `--color-series-6` and
`--color-series-other`), not its state colours.

## Loading

Host (Session Host owns the scan, ADR 0079):

- The scanner keeps one summary per session file: totals per local day, provider and model, with
  the Cost tier sums, plus the header facts (id, title, cwd, origin, first and last activity). No
  per-record list and no file-count cap.
- Summaries persist in `userData/usage-cost/session-summaries.json`. An entry is reused while its
  file's size and modification time match and Pi's price of every model it used (or its lack of one)
  is still the one in Pi's catalog: a Pi update re-reads only the sessions of models whose price
  changed. The whole file is dropped when its format version, OpenWaggle's parser version or the
  Host's time zone (days are local) differ. It holds token counts, costs, model, day, title and the session's
  folder, and no file contents. An unnamed session's title is the start of its first prompt (up to
  120 characters), as Pi's own session list shows it; the file is readable only by the user (0600).
  Deleting it only costs one full read.
- File stats run in parallel; parsing still yields to the event loop.
- `usage-cost:get-layout` (Local Session revision 40) answers one layout for a range and origin.
  `usage-cost:get-view` and `usage-cost:get-sessions` stay for the sidebar's today's spend and for
  older windows.

Renderer:

- The page frame renders at once. Each layout is its own query and loads the first time its tab
  opens. A changed range or origin keeps the previous numbers on screen, marked as updating,
  instead of blanking the page.
- Answers stay cached for 30 minutes after the page closes, so reopening shows the last numbers at
  once while they refresh.
- Pointing at the Usage & Cost row in the sidebar starts loading the remembered layout.

Targets on the maintainer's history: the page frame and cached numbers under 100 ms; fresh numbers
under 1 s, including the first open after a restart.

## Ranges

A range of N days is N local calendar days ending today, so a 30-day chart has 30 bars. All time
starts on the first day with usage.
