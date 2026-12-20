---
status: accepted
---

# OpenWaggle owns Memory, and a Memory provider is only storage

Date: 2026-12-15

Amended 2026-12-17: Comb is no longer the only built-in Memory provider. The Vault provider keeps Notes in the user's own Obsidian vault ([ADR 0093](0093-the-vault-provider-keeps-notes-in-the-users-existing-obsidian-vault.md)); one provider is still active at a time.

An agent in OpenWaggle starts every Session knowing nothing about earlier ones. **Memory** lets it carry a small set of **Notes** from one Session to the next. People already use memory tools such as basic-memory, Mem0 or an Obsidian vault, and they want to keep them, so OpenWaggle builds a slot with a contract instead of one fixed memory system. The hard question is where the rules live. If a provider decides when Notes load and who may write, every provider has to get the safety rules right on its own, and OpenWaggle can no longer say what the agent saw or saved.

Issue #622 records the design review of 15 December 2026, its 23 decisions and stage 0's tests. This ADR covers decisions 5, 6 and 13. ADRs 0084 to 0088 cover the rest of what is hard to reverse.

## Decision

- **OpenWaggle owns the behaviour.** It decides when Notes load, who may save, how large the always-loaded set gets, what leaves the computer and what the conversation shows. A **Memory provider** implements five operations and nothing else: save, list, search, delete, and list by source Session.
- **The memory logic does not depend on Pi.** The note model, the rules and the application service live in OpenWaggle's own layer behind a port (ADR 0001). Each **Agent harness** gets a thin adapter that can do three things: put text at the start of a Session, add a message to a running Session, and offer OpenWaggle's note tools to the agent. Pi is the first adapter, and its code stays under `src/main/adapters/pi/`.
- **Every agent sees the same two tools**, `save_note` and `search_notes`, whichever provider is active.
- **One provider is active at a time.** The built-in one is **Comb** (ADR 0085); the **Vault provider** (ADR 0093, amended 2026-12-17) is built in too. Choosing it, or an installed provider, replaces Comb; it does not run beside it. Switching offers to copy the existing Notes across. The contract has "list everything" and "save" so that nobody is locked in.
- **A provider sees little.** It receives the Notes that are saved, requests to list or delete, and the searches the agent chooses to make through `search_notes`. It never receives the user's messages automatically. When a Session starts, OpenWaggle asks only for the Notes that are always loaded.
- **A provider owns how it stores Notes.** Once `delete` reports a Note as deleted, or a save reports it in `replaced`, no list, search or list by source Session returns it. Whether older versions stay in storage is the provider's choice: Comb erases them (ADR 0085), and a provider that keeps revisions may keep them. A Note carries the Session it was saved from, absent for one the person wrote in Settings, and the provider stores it as given. A correction is a new Note owned by the Session that made it.
- **The rules hold whatever the provider returns.** OpenWaggle enforces the size limit on the always-loaded set itself. It scrubs secrets from Notes and search words before they reach a provider. A cloud provider's consent screen lists saved Notes and the agent's search words, and nothing else.
- **A provider arrives as an OpenWaggle extension package or as an existing MCP server.** An MCP server is mapped onto the five operations by a preset, one per known server, stored as data. The first presets are basic-memory and `@modelcontextprotocol/server-memory`.
- **The provider's MCP server is hidden from Runs.** The agent reaches Notes only through OpenWaggle's two tools, so it cannot save around the rules.
- **Third-party providers come from a catalogue** and are maintained by their vendors, not kept in OpenWaggle's code.
- **What the conversation shows comes from the real write.** A "saved" marker appears only when the provider stored the Note, never from the agent's words.
- **A Memory failure never blocks a reply.** When the active provider is unavailable, the Run carries on without Notes and the conversation says so above the reply.

## Considered Options

- **A Pi extension that does everything.** It would also work from the `pi` command. Rejected because OpenWaggle could not enforce who may write, the size limit, secret scrubbing or one provider at a time, and Memory would then exist only where Pi runs.
- **An empty slot with no built-in provider.** Rejected. People rarely configure anything, so most of them would have no Memory.
- **Comb always on, with an external provider added on top**, as Hermes Agent does. Rejected. A deleted Note would have to disappear from two stores, and the two drift apart. Hermes needs this because its external providers take in whole conversations, which ADR 0084 rules out.
- **Only saved Notes reach a provider, with no search.** Rejected. It breaks down on a large store, such as an Obsidian vault with thousands of notes.
- **Every user message sent to the provider automatically**, as Hermes Agent's providers receive them. Rejected. It is hard to explain on a consent screen, it adds new text to every message, and OpenClaw's documentation says agents hold up better against planted memories the less they retrieve automatically.
- **Mapping an MCP server's tools in settings.** Rejected after stage 0. It would need a small mapping language. Stage 0 mapped basic-memory fully onto the five operations and `@modelcontextprotocol/server-memory` on all but search, which is substring-only there, so a preset per server covers the known cases.
- **Leaving the provider's MCP server visible to the agent.** Rejected. The agent could save through it and skip the write rules, the size limit and the approval for outside content (ADR 0088).
- **Bundling third-party providers in OpenWaggle.** Rejected. Hermes Agent bundled its providers, then moved all of them to a catalogue maintained by each vendor, and two found no maintainer.

## Consequences

- Sessions run directly from the `pi` command get no Notes in the first version.
- Erasing a deleted or corrected Note's text is Comb's guarantee, not every provider's. With a provider that keeps revisions, deleting a Note, or the Notes of a deleted Session, leaves the old text in that provider's history. That is the provider's behaviour.
- Providers built around taking in whole conversations, such as Mem0 or Honcho, get less than they are designed for.
- The first release, for Chats, ships Comb alone. Extension-package and MCP providers, the consent screen, copying between providers, import from other tools, and the published contract with a template and catalogue arrive in stage 8 of #622.
- OpenWaggle does not adopt the Open Memory Protocol yet, but keeps the five operations close to what it is converging on and reviews it at its 1.0 (decision 8 of #622). It offers to import `MEMORY.md` and `USER.md` files from Hermes Agent, OpenClaw and Anthropic's coding agent.
- In Sessions OpenWaggle runs, a harness's own automatic memory is turned off wherever the harness allows it, so a Worker that cannot save through OpenWaggle cannot save through the harness either (decision 14 of #622).
- How this sits with ADR 0051, where OpenWaggle is the GUI for the Pi ecosystem, is still open. Support for other harnesses is under consideration, not decided. What is decided is narrower: Memory must not be built in a way that only Pi could run.
- Before any other harness gets an adapter, it has to be checked for the three abilities. That is the one stage 0 check left open.
