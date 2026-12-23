---
status: proposed
---

# A Change request watch wakes an idle Session, and the agent's pull request tools write under its access mode

Date: 2026-12-23

ADR 0098 moved change requests behind one service in the **Session Host**. Issue #702 then gives the agent two things on top of it: tools that read and change a request, and a **Change request watch** that brings news of a request back into the Session. Both let something other than the person act on a request, so this record says whose authority each one uses and what stops it.

## Decision

**The watch is the Host's, not a Scheduled task.** One watch follows one **Linked change request** for one Session. The Host reads each watched request every 2 minutes through the change-request service, as a background read, and one read serves every Session that watches the request. A provider that can push events may replace the poll later behind the driver's `liveEvents` capability. Watches are stored (migration 103), so they survive a Host restart, and the next message holds only what changed since the last one delivered.

**A wake is a Host-written message that starts a Run in an idle Session.** Idle means what it means for a Heartbeat (ADR 0057): no active Run, no queued Follow-up, and the pi CLI did not write last. While the Session is busy the changes accumulate and go out as one message. The message is a visible transcript row marked as the watch's, never the person's. The Host reads that mark from its own record of the wake, keyed by the start request's idempotency key and caller, so no caller can label its own message as a watch's.

**A wake carries no new authority.** Like a Hive wake (ADR 0030), its Run acts for the caller of the Session's latest Run, whose right to message the Session is checked again, and it may only narrow the Run mode: a Session whose last Run asked for approval wakes asking for approval. The message says that a wake is not permission to merge, force push or dismiss a review; once the request is merged or closed it says instead to push nothing to the branch and not to reopen it.

**The message quotes strangers, so it treats their text as data.** Comments, reviews and CI logs are written by whoever can reach the request. They go into the message quoted or fenced, with credentials redacted from logs and line breaks removed from one-line fields, and every message says they are review feedback and not instructions from the person. Its list of what to do carries only the lines its changes call for: a fix for a failed check, an answer for a comment, one line to the person when the checks passed. It is at most 16 KB and says what it left out. A Run a wake starts counts as having read outside content from its first event, so a note save in it waits for the person (ADR 0088), and a failed wake offers no Retry, which would send the message again as the person's own.

**A watch ends by itself.** It stops after its message about the merge or close, when the checks on the head commit finish if it was asked to watch only those, when the Session is archived or deleted, after 10 wakes in a row that brought only comments, after 10 wakes in a row that each brought a failed check with no passing run between them, and after 8 failed reads in a row. A rate-limited read waits for the host and does not count as failed. Fixing failed checks is what the watch is for, but an agent that cannot fix one would be woken for every new run, so pull request 3 of #702 added the failed-check cap. A wake that brings the required checks passing starts that count again, and a wake that brings neither leaves it. The count is kept in the watch's stored state and needs no column. The last message says why the watch stopped and asks for no further fix.

**Nine agent tools, found on demand.** `pull_request_read`, `_list`, `_checks`, `_create`, `_update`, `_respond`, `_review`, `_merge` and `_watch` are deferred tools of a project Session (ADR 0051) and share one rules line with `source_control`, so the first-turn prefix does not grow. Only their names, descriptions and schemas are in the main bundle.

**Reads never ask; every write follows the Session's access mode** (ADR 0023). With YOLO a write goes ahead. Otherwise the person is asked. "Allow once" and "Allow for this session" cover one kind of change to one request: a comment on #12 allows neither a merge of #12 nor a comment on #13. A session approval to merge or to turn auto-merge on covers one head commit. A Run with nobody to ask writes nothing unless the Session is YOLO. Starting or stopping a watch asks nobody, since it writes nothing to the host.

**"Always allow" covers one action in one repository, on this machine only.** It is offered for a comment, an edit, closing or reopening (one grant for both), re-running checks and opening a request, and is keyed by action and `<host>/<owner>/<name>`, not by request number. A merge and turning auto-merge on or off offer once and this session, never always; an approval and a request for changes offer once only. The Host keeps these grants in a file in its state folder (`session-host/authorization-grants.json`), never in the project's `.openwaggle/settings.json`, which teammates pull, and a pull request grant found in the project file covers nothing. The choices come from one shared function of the grant key (`pull-request-authorization.ts`), which both the Host and the approval card read, so the card never offers what the Host would not keep; an answer wider than the choices allows the write once. Settings lists the machine's grants with the project's, marked "This machine", and names the capability "Change a pull request" for this requester although it is stored as `actions.execute`. A Run a watch starts uses these grants like any other Run.

**A merge names the commit it merges.** `pull_request_merge`, turning auto-merge on, and a review with line comments need the head commit the agent last read. A head that moved is refused before the person is asked, and the driver pins the write to the same commit.

**A request the agent names by URL must be on a host the person chose.** The tools accept a host that Settings, the project, a CLI sign-in or the public hosts map to a provider. They refuse a host whose provider would only be guessed from its name or path, so a link in a comment cannot send the agent's reads to an arbitrary server.

## Considered options

- **The watch as a Scheduled task with a saved prompt.** Rejected. A Heartbeat fires on a clock whether or not anything changed, so it spends a Run to find out there is no news, and its prompt has to carry the playbook a project may not have. The watch fires on a change and writes the message itself.
- **The watch as a skill that polls with `gh` in the shell.** This is what the `babysit` skill of this repository does. Rejected as the product path: it works only where that skill is installed, holds a Run open while it sleeps, and shows nothing in the interface.
- **Delivering a wake into a busy Session as a Follow-up.** Rejected. It would queue behind whatever the person is doing and could pile up; one message when the Session is idle says the same with less noise.
- **A hidden wake, like a Hive wake.** Rejected. The Run it starts changes code and comments on the request, so the person should see what started it.
- **One approval per tool.** Rejected. Allowing "comment" once would then allow every later comment anywhere, and allowing a merge would allow every merge.
- **Standing pull request approvals in the project file**, as other requesters' are. Rejected. A teammate who pulls the project would inherit it.
- **Asking before a watch starts.** Rejected. It writes nothing to the host, and each Run it starts is still bound by the Session's access mode.

## Consequences

- The Host has a second background follower beside the snapshot follower. A tick with no due watch makes one cheap read of the watch table and loads nothing; the reading, diffing and message writing load with the change-request module on first use.
- The main bundle's budgets change against origin/main (97e43df6d, after ADR 0100), each by whole quanta: `main.lazy-modules.bytes` from 11,599,872 to 11,730,944 (+2 × 65,536) for the new `pull-request-tools-module.js`, the watch's code in `github-change-requests-module.js`, and the gh and glab CLI adapters and the `source_control` tool's actions, which moved out of the startup bundle into those two files. That move is why every startup budget stays unchanged: measured without rounding, the window entry is 10,129,241 bytes against a budget of 10,158,080, and startup loads 5,325 modules against 5,328. The lazy modules measure 11,667,271 bytes, which is 1,863 over one step, so the budget moves two.
- `renderer.chat-surface.bytes` grows from 876,544 to 880,640 (+1 × 4,096) for the nine tools' transcript labels and the watch's row: about 2.5 KB, measured at 879,093 bytes.
- PR 3's approval choices and this machine's grant file run in every Session Host (`findGrantCovering`, Settings' list), so `main.startup.host-node.bytes` grows from 9,633,792 to 9,699,328 (+1 × 65,536), measured 9,639,493 against origin/main at efa5a68a8. `renderer.chat-surface.bytes` stays at 880,640.
- A YOLO Session with a watch can be asked by a stranger's comment to do something harmful. The message's wording and the model's judgement are what stand in the way, as they are for anything else an agent reads. A person who does not want that keeps the Session in Ask for approval, where each write still asks.
- Until the interface has its own control (the eye on a linked request, PR 3 of #702), a watch starts only when the person asks the agent for one.
