---
status: accepted
---

# Memory holds notes, and history is Session search

Date: 2026-12-15

There are two ways to give an agent a memory of past conversations. One extracts facts from each conversation and stores them, as Mem0 does. The other keeps the conversations and searches them when needed. OpenWaggle already keeps every transcript and already has a search over Sessions, `hive search`. **Memory** therefore holds only what search cannot provide: short facts that must apply without anyone asking, such as "answers in Spanish".

This ADR records decision 1 of issue #622 with its amendment after stage 0, and the amendment to decision 9 about deleted Sessions. ADR 0083 covers who owns the logic.

## Decision

- **Memory is a small set of Notes, not a recording.** A **Note** is a short lasting fact: "answers in Spanish", "the tax spreadsheet lives in Documents/2026". What happened in past Sessions stays in those Sessions.
- **No fact extraction and no conversation hook.** OpenWaggle does not extract facts from conversations, and no hook hands a finished conversation to a **Memory provider**. The agent saves a Note during the conversation through `save_note`, when the user asks or states a lasting preference or corrects it (decision 2 of #622).
- **History is found by searching past Sessions.** The agent is told to search them, their full text included, when a question refers to something earlier. There is no separate history tool.
- **`hive search` is fixed so it works as history:**
  - The default reach depends on the Session kind. A Chat searches all Chats, a Session in a project searches its project, and `scope: all` searches both. A Worker keeps its current reach.
  - Archived Sessions are searched by default. Listing still leaves them out.
  - Full transcripts are searched by default. Each result carries a snippet from the best matching message, preferring the most recent, and a link to that message.
  - The search options sit in the part of the tool description the model always sees.
  - The first release matches words.
- **Deleting a Session removes its history from search, on purpose.** Archiving keeps a transcript searchable, and the automatic clean-up of archived Sessions removes only worktree files. Only the user deletes a Session. The Notes it produced survive by default, and their source then reads "From a deleted Chat". The delete confirmation, and the one for deleting several archived Sessions, add: "The agent won't find this Chat in searches anymore."
- **Automatic deletion has to say what it costs.** If OpenWaggle ever deletes Sessions on its own, the setting that turns it on must say the agent loses their history.

## Considered Options

- **Fact extraction from every conversation.** Rejected on the evidence. Four studies of long-term chat memory find that searching the original text beats or matches extracted facts. LongMemEval (ICLR 2025, arXiv 2410.10813) found raw exchanges stored best and summaries or facts lost information. "Verbatim Chunks Beat Extracted Artifacts" (arXiv 2601.00821) measured verbatim text about 16 points ahead with everything else equal. MemDelta (arXiv 2606.29914) scored plain retrieval at 47% against 42% for agent-written memory, and Mem0 matched plain retrieval on a subset at 50 times the cost. Letta's filesystem benchmark scored an agent searching raw files at 74% on LoCoMo against 68.5% reported for Mem0. None of them tests coding agents or always-loaded notes.
- **Notes plus an optional hook that gives a provider each finished conversation.** Rejected. It is more work, it sends whole conversations to a third party, and the evidence above is against what the hook would be for.
- **A separate history tool.** Rejected. `hive search` was already capable: on 12 test questions in stage 0 the right Session was in the top three 9 times once full transcripts and archived Sessions were included. A second tool would duplicate it, and `hive search` needed fixing anyway.
- **`hive search` with its old defaults.** Rejected. A Chat searched only itself, archived Sessions were left out, and they were 77% of all Sessions, the search options were hidden from the model, and a transcript match came back without a snippet.
- **Deleting a Session's Notes with it** (decision 9 of #622). Rejected. "Answers in Spanish" was saved in some Chat but is not about that Chat. Doing nothing at all was rejected too. Someone who deletes a Chat to remove something sensitive would not expect a Note drawn from it to keep loading. The delete confirmation offers a checkbox, off by default, to delete the Notes as well.

## Consequences

- Providers built around taking in whole conversations, such as Mem0 or Honcho, get less than they are designed for.
- Search by meaning across all transcripts, and its 50,000-entry limit, are on the Later list. Until then a question worded differently from the transcript can miss.
- A **Memory provider** has to return Notes by source Session, so the delete confirmation can count and offer them.
- `CONTEXT.md` separates **Session discovery** (title, objective, preview) from **Transcript search**, an explicit broader operation. A Chat's default `hive search` now reaches transcripts. Slice 8 of #622 updates those entries, and `.agents/memory/hive.md`, which says a Worker's reach is its Hive when stage 0 found it reaches only itself.
- A smaller stored form for archived Sessions is on the Later list in case disk space becomes a problem, so the clean-up never has to delete history to save space.
- Issue #32, "Codebase memory and semantic knowledge graph", is narrowed to semantic code search. Its agent-written notes, after-conversation synthesis and no-delete model are dropped, because Project notes and this ADR cover them.
