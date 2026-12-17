---
status: accepted
---

# Note changes reach an open Session as a hidden message at the next user message

Date: 2026-12-15

A Session loads its **Notes** when it starts. Chats live long and Scheduled tasks reuse them, so a Note saved in one Chat often has to reach another Chat that is already open. Model providers charge less for the unchanged start of a conversation, which they cache, so rewriting the opening instructions on every change would make the provider reprocess the whole conversation at full price.

The plan was to change only the Memory section of the opening, using Pi's ability to append to one section. Stage 0 found that this does not work. In plain Pi it reaches only models that accept system messages mid-conversation (Pi's `compat.supportsMidConvoSystemMessages`): Opus 4.8 and 5.x, GPT-5.4 and later, Codex, DeepSeek v4-pro and Kimi. Gemini, Sonnet 4.6, GPT-4.1, Bedrock and most OpenRouter models rewrite the opening instead, one full cache miss per change. In OpenWaggle it fails for every model today, because a `context` handler inserts the Run identity and Pi then collapses the system messages.

This ADR records decision 3 of issue #622 with its amendment after stage 0.

## Decision

- **The opening holds the Notes as they were when the Session started.** It lists each always-loaded Note with its ID, so the agent can correct one without searching first.
- **A change arrives as a hidden conversation message at the user's next message.** When Notes change elsewhere, the open Session gets a short update delivered with that message. This is the mechanism that already brings Worker results to a Queen (`durable-context-delivery.ts`).
- **The opening is left untouched until compaction.** Compaction rebuilds it with the current Notes. A compaction in the middle of a Run takes effect at the next Run's start, because Pi gives extensions no way to change the opening's sections mid-Run.
- **The update ranks below what the user types**, as all Notes do (ADR 0088).
- **The conversation shows where it arrived.** A divider reads, for example, "Notes changed in another Chat · 1 added", and expands to show the change.
- **Runs that read Notes get updates.** A Heartbeat Run gets pending updates although it cannot save (ADR 0086). A Run whose Agent definition says `memory: false` gets none.
- **Inserting the Run identity through Pi's `context_with_system` is a separate change** (slice F of #622). It stops the opening being rewritten when only the Run identity changes. Memory does not depend on it.

## Considered Options

- **Fixed at the start only**, as Hermes Agent does. Rejected. An open Session would never see Notes saved elsewhere, and "start a new Chat to see your notes" is a poor answer when Chats live long.
- **Rewriting the opening on every message.** Rejected. Any change would make the model provider reprocess the whole conversation at full price.
- **Appending to the Memory section of the opening through Pi.** Rejected after stage 0, for the reasons above. Even with the Run identity fixed it would rewrite the opening on most models, and it would tie Memory to a Pi feature that another harness may not have.

## Consequences

- The provider's discount for unchanged text is kept, and only the small update is new. It works the same on every model.
- Adding a message to a running Session is one of the three abilities each harness adapter needs (ADR 0083), so the same mechanism serves any future harness.
- Between the start of a Session and its next compaction, the opening and the current Notes can differ. The agent reads the opening first and the updates after it, in order.
- A change reaches an open Session only with the next message that starts a Run there, the user's or a Heartbeat's. A Run that is already working does not see a Note saved elsewhere until then.
