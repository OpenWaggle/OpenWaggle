---
status: accepted
---

# Memory read and write rules follow the Session kind and the Run

Date: 2026-12-15

A **Note** saved in the wrong place does damage later. A workaround learned in one codebase would steer work in every other project, and a Note nobody saw being saved loads into every future Session. So the agent never chooses where a Note goes or whether it may save. Where the Session runs decides that, and who started the Run decides whether a save can happen at all. Memory also has to know which computer it lives on, since a person can now reach several Environments (ADR 0080).

This ADR records decisions 4, 10 and 21 of issue #622, with the amendments to decision 4 after stage 0: rules per Run, Heartbeats, Waggle Runs and the `memory: false` field.

## Decision

- **Two kinds of Notes, stored separately.** **Personal notes** are about the user. **Project notes** are about one project.
- **Where a Session runs decides what it reads and where it saves:**

  | Session or Run | Reads | Saves to |
  | --- | --- | --- |
  | Chat | Personal notes | Personal notes |
  | Session in a project, Project notes off (the default) | Personal notes | Nothing |
  | Session in a project, Project notes on | Personal notes and that project's notes | That project's notes only |
  | Worker, or a Run a Scheduled task started (Heartbeats included) | Whatever its parent Session reads | Nothing |
  | A Waggle Run | What its Session reads | Nothing |

- **A project has two switches.** "Use my Personal notes here" is on by default. "Keep notes for this project" is off by default.
- **The rules apply to each Run, not to the whole Session.** A Heartbeat Run in a Chat cannot save, and the user's next message in that Chat starts an ordinary Run that can.
- **A Run that cannot save says what is worth keeping.** A Worker puts it in its result and its parent decides whether to save it. A Scheduled task Run, Heartbeats included, names it in its reply. A Heartbeat Run reads Notes and gets pending updates (ADR 0087) but has no `save_note`. This rule for Heartbeats is provisional; see Consequences.
- **Waggle Runs read Notes and never save.** One agent may argue a position it does not hold, and the other may agree with it. Asked to remember something during a Waggle, the agent says it cannot and suggests saving after the Waggle ends.
- **An Agent definition can turn Memory off with `memory: false`**, an optional field added to version 1 of the format. Memory is on by default and follows the Session rules. With `memory: false` a Run gets no Notes in its opening, no note tools and no live updates.
- **`memory`, not `tools`, decides the note tools.** With Memory on, a Run gets the note tools its Session kind allows even when the definition's `tools` list does not name them. A Worker gets `search_notes` only. Naming a note tool in `tools` is harmless, and the definition check suggests `memory` instead.
- **Notes belong to one Environment in the first release.** Memory runs in the Session Host (ADR 0079), next to the Runs and Scheduled tasks that need it.
- **Notes are stored so they can be shared later.** Every Note has an ID unique across Environments and records the Environment that created it. Comb names each file by that ID (ADR 0085).
- **Project notes belong to the Environment that holds the project folder**, as project settings do (ADR 0080). Two clones of one repository on two computers keep separate Project notes.
- **Settings name the Environment only when it matters.** Settings > Memory shows the Environment name only when the client is connected to more than one, such as "Personal notes on home-server". On a remote Environment it shows the folder path where Open folder would be, until ADR 0080 settles what Reveal means there.

## Considered Options

- **No Notes at all for Workers and Scheduled task Runs.** Rejected. A Worker that knows "answers in Spanish" does better work.
- **Full read and write for Workers and Scheduled task Runs.** Rejected. The visible save with Undo only works while a person is looking, and Workers are archived once their result is accepted while Scheduled tasks run when the user is away. Hermes Agent's documentation warns that two agents writing one memory pile entries on top of each other, and a Hive runs up to four Workers per parent by default. OpenClaw gives no lasting memory to scheduled, heartbeat or sub-agent sessions.
- **Rules per Session instead of per Run.** Rejected. Either a Heartbeat would save into a Chat with nobody watching, or the user could never save in a Chat that has a Heartbeat.
- **Heartbeat saves as an approval card that waits without blocking the Run.** Kept on file, not chosen. The user would answer it later, when they next open the Chat.
- **Waggle Runs that save.** Rejected for now, because a position argued for the sake of the Waggle could become a Note. It is revisited when Project notes ship, since a Waggle needs a project.
- **Turning the note tools off by leaving them out of `tools`.** Rejected. Every Agent definition with a `tools` list written before Memory existed would lose its Notes without saying so, and `memory: false` states the intent in one place.
- **One store for everything.** Rejected. A workaround learned in one codebase would steer work in every other project and in Chats. OpenClaw's documentation warns about this.
- **A project sees only its own Notes.** Rejected. "Answers in Spanish" would have to be learned again in every project.
- **One switch per project.** Rejected. The agent would know the user's preferences in a Chat and forget them in a project.
- **Sharing Notes across Environments in the first release.** Rejected. It waits on network access and brings conflict handling into Memory.
- **Notes carried by the client.** Rejected. Scheduled tasks and Runs with no client connected would have none.
- **One home Environment that the others reach.** Rejected. It fails when that computer sleeps.

## Consequences

- The agent never has to judge whether a fact is about the user or the project, and Personal notes cannot leak into Project notes.
- A personal preference stated inside a project is saved as a Project note. The notes page has a "Move to Personal notes" action for that.
- A Chat moved to a project behaves like any Session in that project from then on. The Notes it saved before the move stay Personal notes (decision 12 of #622).
- These rules govern what is loaded and what the note tools accept. They are not a barrier: an agent that can read files on the computer can open the note files directly.
- The Heartbeat rule is provisional. Stage 5 of #622 counts how often Heartbeat replies point at something worth keeping, and the approval card above is the option on file if they often do.
- `memory` is an additive field in schemaVersion 1 of the Agent definition format. The published JSON Schema and the Agent definition docs change with it.
- Each computer has its own Notes until they can be shared. Sharing Personal notes across Environments is one of ADR 0080's stage 5 features, with its own decision. OpenWaggle Portal never reads Notes (ADR 0081). Until then, pointing each Comb folder at a folder the user syncs is a documented workaround.
- Project notes ship in stage 7 of #622, after the first release for Chats.
