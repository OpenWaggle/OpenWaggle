# Parallel Waggle and the Waggle Mode page: implementation spec

Decision record: [ADR 0100](../adr/0100-parallel-waggle-is-a-host-owned-group-of-peer-root-sessions.md).
Vocabulary: `CONTEXT.md` → `### Waggle` (Waggle, Sequential Waggle, Pair, Parallel Waggle, Lineup,
Attempt, Fusion, Fusion model, Keep, and for v1.1 Ask other models and Default lineup). Use those words in code, UI copy and docs. Never use "lane",
"multi-run" or "parallel run".

The approved interactive prototypes are in
`~/Library/Application Support/openwaggle/visualizations/5e64942b-2057-40ab-9b39-6c6f83a3412d/`:

| File | What it is the source of truth for |
|---|---|
| `openwaggle-waggle-visual-spec.html` | Composer (both modes), Parallel Overview, Fusion flow, Keep confirmation, Fusion session breadcrumb |
| `waggle-mode-page-three-options.html`, prototype **A** | Waggle Mode page layout: pair cards, pair editor, turns block |
| `parallel-lineups-prototype.html` | Lineups in the composer (start empty, Start from lineup, Save as lineup, Update) and on the page |

The prototypes are a visual and behavioural reference. Build with the real components
(`ComposerDock` for the docks above the card, `ModelSelector`, `Button`, `NumberStepper`, `SegmentedRadioGroup`, `Textarea`,
`TextInput`, Lucide icons, provider icons) and the tokens in `src/renderer/src/styles/globals.css`.
Do not copy the prototypes' HTML. Use no emoji or Unicode glyphs as icons, keep pills to a
minimum, and never use a slider for a number.

## v1 scope

In scope:

1. **Composer and Model Picker for both modes.** The top of the Model Picker offers Parallel Waggle
   and Sequential Waggle. The Waggle controls are a band at the top of the composer card, one line
   set off by a rule like the queued-message edit bar, with small popovers anchored to the chip
   that was clicked. The band is part of the card, not a dock above it, so the session setup dock
   (project, checkout, branch) and the queue stay fused to the card, in a plain Session as in a
   Waggle.
   - Parallel: the band starts empty, with **Add model** and **Start from lineup**. Each model
     chip's popover sets the thinking level and the number of Attempts (1 to 4), and removes the
     model. The lineup menu holds **Save as lineup…**, **Update "<name>"** (only when the chips came
     from a lineup and were edited), **Clear models** and **Manage lineups…**. The band is one line at the composer's usual width with up to three models: Add, Lineups and a
     small prompt-variant button are icons once models exist, a chip names its thinking level only
     when it is not the default or off, and models beyond what fits fold into a **+N** chip whose
     popover lists them with their settings. A small button adds a prompt variant. Once variants exist, their A/B tabs sit inside the card right above the
     editor, below the band, and carry the "+" and the remove buttons. At the right end of the band
     a compact **Fuse later / Auto-fuse** control opens a popover with **Fuse automatically** and
     the **Fusion model**, which override the page defaults for this message. In the session setup
     dock, **Separate worktrees / Shared folder** takes the place of "Current checkout", with the
     same override of the page default for this message; a Chat has no such control, since it has
     no folder to share or branch (ADR 0076). Send needs at least 2 Attempts in total. The virtual
     `Auto` model cannot be an Attempt. Respect the provider restrictions in ADR 0071.
   - Sequential: a pair picker, then the two agent chips (A → B), each with a popover for model,
     name and instructions, then a turns popover ("≤ 8 turns", on one line with the rest) with the Max turns stepper and the Stop early on
     agreement toggle. Changes made here apply to this message only. The pair picker also offers
     **New custom pair…** and **Save as pair…**.
2. **Waggle Mode page** (a sidebar page per ADR 0093), laid out as prototype A on one scrolling page:
   - Sequential Waggle: pair cards in a 3-column grid with a **New pair** card, and below them the
     selected pair's editor:
     - an editable title and description;
     - Duplicate, and Delete for custom pairs only;
     - a notice that built-in pairs are read-only, with **Duplicate to edit**;
     - the two agent cards side by side, each with name, color, model ("Session model" inherits)
       and instructions;
     - a **Turns** panel with the Max turns stepper (2 to 20), the Stop early on agreement switch,
       a turn strip, and a sentence that sums it up.
     
     Changes save as you make them.
   - Parallel Waggle: lineup cards with a **New lineup** card. The selected lineup's editor has an
     editable name, Duplicate and Delete, and a table of models (model, thinking, Attempts,
     remove) with an "Add a model…" select. Below that is **Running and fusing**, which applies to
     the whole page:
     - "Where attempts run" (Separate worktrees / Shared folder);
     - "Fuse automatically" (off by default);
     - the "Fusion model" select, shown only when automatic fusion is on.
3. **Sequential stop rule.**
   - In `packages/waggle-core`, `stop.primary` (`consensus` | `user-stop`) becomes
     `stopEarlyOnAgreement: boolean`, defaulting to `true`, and `maxTurns` is always enforced.
     Old stored values migrate on read: `consensus` becomes `true` and `user-stop` becomes `false`.
   - `packages/pi-waggle` gains a `waggle_agree` tool. Both agents must call it for the Waggle to
     stop early. The existing heuristic in `consensus.ts` stays as a fallback, made more
     conservative.
4. **Host-owned group** (ADR 0100).
   - SQLite tables `parallel_waggle_groups` (id, project, base ref/commit, prompt, workspace mode,
     auto-fuse settings, created/archived) and `parallel_waggle_members` (group id, session id,
     role `attempt` | `fusion`, model, thinking, index, state).
   - One Session Control command creates the group and fans out the Attempts: N root Sessions,
     each with its own managed worktree from the same base (or the shared folder), each started
     with the same prompt.
   - The Host rolls up the group's status (Needs you, Running, Done), diff stats, files, duration
     and cost per member, and publishes them to the renderer.
5. **Sidebar, Overview and switcher.**
   - The sidebar shows one collapsed group row with the provider icons and a rolled-up status.
     Expanding it lists the Fusion first, then the Attempts.
   - The Overview page shows a click-to-rename title, meta, an expandable original prompt caption,
     Add model, a Fused-result card when one exists, and a 3-column grid of Attempt cards (grouped
     into per-variant sections with variant badges when the group compares A/B prompt variants).
     Each card has a reply excerpt, +/- counts, files, time, cost and status, with the actions
     Open, Keep, Diff, Detach and Archive.
   - A floating bar at the bottom of the Overview offers **Fuse results** / **Fuse again**, which
     switches the cards into selection mode with Fusion model and thinking-level selects. It also
     hosts the Keep confirmation.
   - Inside a member Session, a strip below the header switches between Overview, the Fusion and
     each Attempt, and offers **Keep this**.
6. **Fusion.**
   - Answers mode is used for Chats, non-git folders, a shared folder, or Attempts with no file
     changes.
   - Code mode snapshots each Attempt's worktree to a hidden ref (reuse
     `workspace-handoff-git.ts` / `turn-checkpoint-refs.ts`), creates a fresh managed worktree at
     the base commit, runs project Setup, and builds the prompt. Diffs are inlined when they fit in
     ≤10% of the Fusion model's context; otherwise the prompt gives the refs to inspect with git.
   - A Fusion is a normal root Session that opens immediately.
   - An automatic Fusion starts on the Host once every Attempt is idle and done, including any Hive
     Workers it spawned.
   - The person can fuse again with any selection and any Fusion model.
7. **Keep.**
   - Keep archives every other active member.
   - Worktrees with no changes are removed at once; worktrees with changes are kept.
   - The confirmation has an opt-in **Also remove other worktrees** checkbox, which snapshots
     those worktrees to a hidden ref and then removes them.
   - When one member is left, it is an ordinary standalone Session.
   - Snapshot refs are cleaned up when their Session is deleted.
8. **Docs.** Update `website/src/content/docs/using-openwaggle/waggle-mode.md` per the
   `write-docs` skill and ADR 0061, write common nouns in lowercase, and update the Waggle
   memory/skill files that the change makes wrong.

## v1.1 scope

v1 stays as written above. v1.1 adds three things: **Ask other models** on an existing Session, a
**Default lineup**, and Parallel Waggle for callers other than the window (the `openwaggle waggle`
CLI, an MCP tool and the agent's `hive` tool). The maintainer's decisions, all final:

1. **Callers.** One Parallel Waggle operation set serves the CLI (`openwaggle waggle`), a new MCP
   tool (`openwaggle_waggle`, next to `openwaggle_hive` in `openwaggle mcp serve`) and a Parallel
   Waggle action on the agent `hive` tool. A caller needs `sessions:create` and `sessions:start`,
   as for launching any Session, plus the existing per-operation capabilities to read, archive and
   so on. These are not `gui-only` Host UI channels: they are a Session Control style contract.
   New channels may join protocol revision 40 (unreleased; beta.57 negotiates 38).
2. **Agent-started groups.** A group is the same whoever starts it: Attempts are peer root
   Sessions exactly as ADR 0100 says. There is no "started by" link and no wake when the group
   settles. Agents, the CLI and MCP poll with `wait` and `read`.
3. **Operations.** `run`, `wait`, `read`, `fuse`, `keep`, `list`, `archive`, `rename`, `retry`.
   `detach` and "add model" stay in the app. CLI `run` waits by default and prints the `read`
   output (each Attempt's status, final reply, diff stats and Session id); `--no-wait` prints the
   group as it started (no replies) and returns. MCP and the agent action return at once and use `wait`.
4. **Ask other models: which message.** Any message of the person (message menu, next to Fork).
   Each new Attempt forks just before that message (`fork --position before`), its worktree starts
   from that turn's checkpoint (ADR 0011), and it sends that message again to its own model. New
   Attempts always get their own worktree (a Chat: Chat folders). **Shared folder** is not offered,
   because it cannot show the code as it was before the message.
5. **Ask other models: the source Session joins.** The Session you start from always joins the
   group as an Attempt, so Fuse and Keep cover it. Keep of another member archives it, and Archived
   items recovers it. Its card shows its latest reply.
6. **Ask other models: who can use it.** Root Sessions (Chats included) that are not already in a
   Parallel Waggle group and have no Run in progress. It is hidden on Hive Workers, Attempts and
   Fusions (they use the Overview's **Add model**). While a Run is in progress it is disabled with
   the tooltip "Wait for the current run to finish".
7. **Ask other models from the CLI, MCP and agent.** An option of `run`:
   `run --from-session <id> [--message <node id>] --models …`. Without `--message` it uses the
   latest user message of that Session. The eligibility of decision 6 applies. The result is a
   normal group.
8. **Default lineup.** One Lineup can be the default, chosen on the Waggle Mode page. `run` (CLI,
   MCP, agent) uses it when no models are named. **Ask other models** pre-selects its models minus
   the source Session's model. The composer band still starts empty (the glossary rule is
   unchanged). With no default and no models, `run` fails with "Name models with --models or
   --lineup, or set a default lineup".
9. **Default lineup scope.** The person's own default, plus an optional project default committed
   in the project's file. Inside that project the project default wins while it names a Lineup the
   project can see. A default that names a Lineup not visible in the current scope is passed over
   for the next scope's, so a stale project id does not hide the person's own default. Only a
   Lineup saved in a scope can be that scope's default, and deleting a Lineup clears a default that
   names it.
10. **One settings file.** Sequential presets and Parallel settings live together in one
    `waggle.json` per scope:

    ```json
    { "sequential": { "presets": [] },
      "parallel": { "lineups": [], "defaults": {}, "defaultLineup": "…" } }
    ```

    The app reads, in order, `~/.pi/agent/waggle.json`, `~/.openwaggle/waggle.json`,
    `<project>/.pi/waggle.json`, `<project>/.openwaggle/waggle.json`. For the same pair or Lineup,
    the project beats the global file (ADR 0051's rule for MCP), and inside one scope the entry with
    the greater `updatedAt` wins, whichever of `.pi` and `.openwaggle` holds it; a tie goes to
    `.openwaggle` in the app. The app writes only `.openwaggle` files. The rule is symmetric: each
    side reads both folders, writes its own, and applies the same newer-wins rule (a tie goes to its
    own file), so a pair saved or edited in the app shows in `pi` and the other way round. ADR 0103
    has the reasons.
11. **Pi and legacy files.** `@openwaggle/pi-waggle` inside the `pi` CLI writes
    `.pi/waggle.json`, the `sequential` section only, and never touches `parallel`. It also reads the
    `sequential` section of `~/.openwaggle/waggle.json` and `<project>/.openwaggle/waggle.json` below its
    own files, and honours their `sequential.removed` records (the fingerprint rule) for what its own
    files hold. It never writes `.openwaggle`. The shipped
    `waggle-presets.json` stays readable by both, and is never written, but only while the `waggle.json` in
    the same folder has no `sequential` section: `pi-waggle`'s first write copies its presets and hidden
    built-in ids into that section, so Delete and Restore in `pi` reach them.
    `parallel-waggle.json` (Lineups and the user's **Running and fusing** defaults) may ship in a beta before
    this change, so the app still reads it, below every `waggle.json` and for Lineups and those defaults
    only, and never writes it. The file is not called "modes": "mode" already names access modes, Plan
    mode and the two Waggle modes.

### Slice 2 as built (ADR 0106)

- **Contract.** `parallel-waggle-v1` of protocol revision 40, one application service
  (`executeParallelWaggleOperation`) and the group commands the window uses. It is authorized per
  operation like the same act on a Session (`run`, `fuse`: `sessions:create` and `sessions:start`;
  `wait`, `read`: `sessions:read`; `list`: `sessions:discover`; `keep`, `archive`, `rename`:
  `sessions:organize`; `retry`: `sessions:message`), against every project and Session it reaches.
- **CLI.** `openwaggle waggle run|wait|read|fuse|keep|list|archive|rename|retry`. `run` waits by
  default (`--timeout-ms`, default 600000, exit 7 when it runs out), prints what `read` prints, and
  `--no-wait` prints the group as it started and ignores `--timeout-ms`. `run` returns once no
  Attempt is preparing or running, so an Attempt that waits for approval or an answer counts as
  settled. `--json` prints the usual envelope.
- **MCP and agent.** `openwaggle_waggle` is offered only with the grants of `run`, and the hive
  tool's `waggle_*` actions to a Session that holds each action's own capability (the list above;
  only `waggle_run` and `waggle_fuse` need `sessions:create` and `sessions:start`). MCP is the
  stricter of the two on purpose: it is one tool, so it needs the grants of `run`. Both return at once.
- **`run --from-session`.** Eligibility is decision 6, checked by the Host (a Hive Worker, an
  archived Session, a Session in a group, a Run or a running Worker in progress, a message with
  attachments and a message that is not the person's are refused with `source-not-eligible`,
  `message-not-found` or `message-not-resendable`). Each new Attempt forks before the message into
  a worktree from the nearest Turn checkpoint above the message that holds a snapshot (an older turn's
  when the turn before it has none; the project's current commit, not the source Session's own
  branch, when none does). The outcome does not say which base was used.
  Forking a Chat makes a new Chat in a Chat folder of its own, for the person only.
- **The window (slice 3).** **Ask other models** is an action of the person's messages next to Fork
  (`UserMessageBubble`), offered by `canAskOtherModels` (chat feature): the Session is a root, not archived and not a
  Hive Worker, and no member row holds it (the active groups, and `parallel-waggle:list-held-sessions` for a Session
  a group keeps as history: Kept, detached, an archived or ended group). A held Session is not offered the action,
  which is the Host's rule (`refuseAskSource`), and it can still be forked. While a Run is in progress the action stays and is disabled with
  "Wait for the current run to finish". It opens a lazy picker (`AskOtherModelsDialog`) of the effective default Lineup's
  models minus the Session's model (`askPreselection`), where the person removes models, adds one and sets xN, within
  the 15 Attempts the Session leaves. Confirm calls `askOtherModels`, then opens the group's Overview. A Host refusal
  shows in the picker, which stays open. The window reaches the Host through person-only channels of Host UI
  revision 40: `parallel-waggle:ask-other-models` (the same application service as `run --from-session`, called with
  no caller, so only the window can use it), `:get-default-lineups` (read-only: the effective Lineup, the person's own
  id and the project's id), `:list-held-sessions` (read-only: the Sessions a member row holds) and `:set-default-lineup` (`id | null`, with a project path for the project's choice). The
  Waggle Mode page marks a Lineup the default with a **Make default** button on its editor, and with a project open
  a menu of **My default** and **Default for** the project, each clearable. Cards carry a **Default**, **Project
  default** or **Your default (project wins)** tag. The composer band still starts empty.

### v1.1 delivery slices

| # | Slice | Depends on |
|---|---|---|
| 1 | The decisions in docs, and the settings layer: `waggle.json` in the Host and in `pi-waggle`, the default Lineup's storage (decisions 9–11) | none |
| 2 | The Parallel Waggle Session Control contract, the `openwaggle waggle` CLI, the `openwaggle_waggle` MCP tool and the agent `hive` action, including `run --from-session` (decisions 1–3, 7, 8) | 1 |
| 3 | **Ask other models** in the app and the default Lineup on the Waggle Mode page (decisions 4–6, 8) | 1, 2 |

## Delivery slices

| # | Slice | Depends on |
|---|---|---|
| 1 | Sequential stop rule: waggle-core config + migration, `waggle_agree` tool, turn policy, tests | none |
| 2 | Shared contracts: Lineup + Parallel defaults types/schemas and storage next to Waggle presets; Parallel Waggle group/member types, Session Control commands and events, IPC/preload surface | none |
| 3 | Host: schema, group service, fan-out launch, status/diff/cost rollup, Keep with worktree rule | 2 |
| 4 | Host: Fusion (answers + code), automatic Fusion, snapshot refs and cleanup | 3 |
| 5 | Renderer: Waggle Mode page (prototype A + lineups + running defaults) | 1, 2 |
| 6 | Renderer: composer + Model Picker for both modes | 1, 2, 3 |
| 7 | Renderer: sidebar group row, Overview, member switcher, Fuse/Keep flows | 3, 4 |
| 8 | Docs, memory, and Electron QA with screenshots | all |
