---
title: "Usage and cost"
description: "See what your sessions spent, by day, project, model and Hive, from the session files on your computer."
section: "Using OpenWaggle"
kind: "guide"
---

The Usage & Cost page shows how many tokens your sessions used and roughly what they cost, by day, by project, by model and by Hive. Open it when you want to know where your spending goes, or which session used up a day's budget. It counts every session in Pi's sessions folder, the ones from OpenWaggle and the ones from `pi` in a terminal, and it reads them from the session files on your disk.

## Open Usage & Cost

Choose **Usage & Cost** under **Pages** in the sidebar. Its row shows what your sessions spent today, once they have spent something, so you can keep an eye on it without opening the page. The figure is the same estimated spend the page shows for today, by your computer's clock, and it updates every 5 minutes. If you moved the page into **More**, open it from there. See [Open a page](/docs/using-openwaggle/sidebar#open-a-page).

![The sidebar's Pages section with the Usage & Cost row outlined, showing today's spend](/screenshots/usage-cost-sidebar-row.png)

The page opens beside the sidebar. Open a session in the sidebar to go back to it.

![The Usage & Cost page on its Projects tab, with the daily chart stacked by project and the project list below](/screenshots/usage-cost-page.png)

## Pick what to show

Three button groups at the top set what every tab shows:

- The origin: **All**, **OpenWaggle**, or **pi CLI & other** for sessions started outside OpenWaggle.
- The measure: **Cost** or **Tokens**.
- The date range: **7d**, **30d**, **90d** or **All**.

The page opens on the tab, measure and range you used last time, or on **Projects**, **Cost** and **30d** the first time. The origin, the projects you tick and a pinned day go back to their defaults when you leave the page.

When you change the range or origin, the page keeps the numbers it has, dimmed, and shows **Updating…** until the new ones arrive.

## Read the totals

The totals under the buttons sum up what you picked:

| Total | What it shows |
|-------|---------------|
| **Estimated spend** | The total cost. |
| **Tokens** | All tokens used. |
| **Sessions** | How many sessions used tokens. |
| **Worktrees** | How many worktrees those sessions ran in. |

A session counts when it used any tokens, even if it has no cost, for example with a model that has no price. If nothing used tokens in the range, the page says **No spending in this window**.

## See spending by project

The **Projects** tab has one bar per day, split by project. With a range longer than 120 days it shows one bar per week. Point at a bar to see each project's share of it. Click a bar to pin that day: the totals and the project list then show only that day. Click the bar again, or the **×** on the day's label, to unpin it. **Bigger chart** makes the chart taller.

The list under the chart shows each project with its sessions and worktrees. A session in a worktree counts toward the project the worktree belongs to, even after the worktree is removed. That includes worktrees made by herdr and Codex, as long as only one of your projects has the repository's folder name. Sessions from a temporary folder are grouped as **Temporary directory**, and sessions without a folder as **Unknown location**. The list shows 20 projects. Choose **Show more** to see the rest.

Tick projects to look at only those. With no project ticked you see them all. The chart, the totals and the other two tabs follow your ticks. **Show all projects** clears them.

## See spending by model

The **Models** tab lists each model once, even when you used it through more than one provider or region, such as Claude Opus 5.5 from Anthropic and from Amazon Bedrock in the EU. Point at a model's name to see every provider and model ID it adds up. It shows each model's tokens, its **Cache hit** (the share of input tokens read from the provider's prompt cache), its **$ / M tokens** (cost per million priced tokens), and its spend. The grid under it shows which projects used which models. The **tools/summaries** row, listed under **pi**, holds usage that belongs to no single model, such as model calls from scripts and summaries.

## See spending by Hive and session

The **Hives & sessions** tab lists your Hives, each with its Queen and all its workers counted together. Only Hives that had at least one worker are listed. **Most expensive sessions** lists single sessions, with their title and, for a session in a worktree, its branch.

## Recorded and estimated cost

The cost comes from two places:

- **Recorded** cost is what Pi wrote in the session file when the model answered.
- **Estimated** cost is worked out from the prices in Pi's built-in model catalog when the file has no cost for a reply. Models you add yourself in `models.json` are not in that catalog, so their replies without a recorded cost have no price.

Tokens from a model Pi has no price for are left out of the cost. When that happens, a note under the totals says what share of the tokens have no price.

All of these are estimates from model prices, not your bill. Your provider's bill has the final say.

## Keep the numbers current

The page scans your session files when it opens, and again every minute while it is visible. Click the refresh button at the top right to scan now. The footer says when the numbers were last updated, how many files the scan read, how many it took from its summaries because they had not changed, and how long it took.

OpenWaggle keeps a short summary of each session file, its tokens and cost per day and model, so it reads a file again only when the file changed. The first scan reads every file, which can take several seconds on a long history, and so does the first one after an update that changes how OpenWaggle reads the files. When an update only changes model prices, OpenWaggle reads again just the sessions that used those models. After that the page opens in a fraction of a second. Pointing at the **Usage & Cost** row in the sidebar starts the scan before you click.

If the scan fails, the page says **Usage & Cost is unavailable**. Choose **Try again** to scan again.

## What it reads

Usage & Cost reads the session files in the `sessions` folder of Pi's agent folder, `~/.pi/agent/sessions` unless [`PI_CODING_AGENT_DIR`](/docs/reference/environment-variables#pi) moves it. Sessions you keep in another folder with [`PI_CODING_AGENT_SESSION_DIR`](/docs/reference/environment-variables#pi) or Pi's `sessionDir` setting are not counted.

Everything happens on your computer. The page reads only files already on your disk, and nothing it shows leaves your computer. The session summaries are kept in `usage-cost/session-summaries.json` in OpenWaggle's data folder. They hold token counts, costs, session titles and folders. A session you did not name is titled with the start of its first prompt. Deleting the file only makes the next scan slower. It isn't related to OpenWaggle's anonymous [usage statistics](/docs/configuration/usage-statistics), which are a separate feature with their own setting.

To see the tokens and cost of the session you have open, hover its context meter. See [Context management](/docs/using-openwaggle/context-management#check-the-context-meter).
