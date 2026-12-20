---
status: accepted
---

# Comb stores Notes as an Open Knowledge Format 0.3 bundle

Date: 2026-12-15

**Comb** is the built-in **Memory provider** (ADR 0083). The plan was always a folder of Markdown notes the user can read, edit and point an Obsidian vault at. Google's Open Knowledge Format (OKF) describes such a folder: Markdown files with a small YAML header, an `index.md` and a `log.md`. It requires one field, `type`, and its optional fields match problems Comb already has: who wrote a note, whether the user confirmed it, and where it came from. Obsidian shows the header as note properties.

This ADR records decisions 7 and 23 of issue #622, with decision 7's amendment after stage 0, when the OKF 0.3 specification turned out to mean something else by `index.md` and `stale_after` than the plan assumed. Other providers store notes however they like.

## Decision

- **Comb's folder is a conformant OKF 0.3 bundle.** Each **Note** is one Markdown file. Comb writes the fields `type`, `description`, `sources`, `generated` and `verified`. `generated` records who wrote the Note, `sources` where it came from, and `verified` that the user confirmed it, as when they approved a save (ADR 0088).
- **The index line carries small facts.** A Note's one-line `description` is its line in the index, and the file body holds any details.
- **`index.md` lists every Note** (OKF §8), in sections: "Always loaded", "On demand" and "Expired". The always-loaded set is the first section, not the whole index.
- **`log.md` records each change** to the folder.
- **Comb writes `index.md` and `log.md` only in a folder it owns**: one whose index carries `x-openwaggle-store`, or where Comb created both files. In a vault that already has its own `index.md` or `log.md`, Comb leaves them byte for byte as they are.
- **OpenWaggle's own fields are flat `x-openwaggle-*` keys** (OKF §4.1), because Obsidian hides nested properties: `x-openwaggle-id`, `x-openwaggle-load`, `x-openwaggle-expires`, `x-openwaggle-source-session` (the Session it was saved from), `x-openwaggle-imported-from` (the other tool's file a Note the person imported came from, such as `Hermes USER.md`, only on such a Note; added 2026-12-18), `x-openwaggle-environment` and `x-openwaggle-created`.
- **Expiry is `x-openwaggle-expires`, an exact instant.** The agent sets it through `save_note`'s `until` for things that clearly end, such as a trip, a booking or a deadline, and the user can set or clear it when editing. A date without a time lasts through the end of that day in the Host's local time. An expired Note is not loaded and not returned by `search_notes`. It moves to an "Expired" group on the notes page, which has a Delete expired button. Nothing is deleted automatically.
- **Comb does not write `stale_after`.** In OKF 0.3 it means "check again" (§5.5), not "no longer true". Comb keeps the field when it rewrites a file and loads such Notes normally.
- **A correction or removal takes the old text out of Comb completely**: the file, its index line and the log. The log line says only that Note `n_…` was replaced or removed. Comb does not write `status: deprecated` or `superseded_by` for these.
- **Undo restores from the transcript.** The `save_note` call in the Session's transcript already holds the old text, so Undo writes it back from there. It restores OpenWaggle's fields only: keys another tool added to the old Note are not in the transcript. Deleting that Session removes that copy too.
- **Notes from other tools are read as they are.** Comb does not load a Note whose `status` is `deprecated`, and it keeps `status` and `superseded_by` when it rewrites a file.
- **Files are named by Note ID.** Each ID is unique across Environments and each Note records the Environment that created it (ADR 0086), so two stores can later be merged without clashes or conversion.
- **Personal notes and each project's Project notes are separate stores.** The user can choose Comb's folder, such as a folder inside an Obsidian vault.
- **Writes are atomic and paths are checked.** A crash never leaves a half-written Note or index, and no Note ID or field can make Comb write outside its folder.
- **Comb is written from scratch** in TypeScript, with the `yaml` package OpenWaggle already uses.

## Considered Options

- **`okf-memory/okf-agent-memory` as a starting point.** Rejected after stage 0. It is MIT and tested, but its YAML handling loses data, and it has no delete and no list by source Session. Comb borrows its atomic writes, path safety and test ideas.
- **`index.md` as the always-loaded set alone.** Rejected after reading OKF 0.3, whose `index.md` lists every note. One index with two sections keeps the bundle conformant.
- **`stale_after` for expiry.** Rejected. Other OKF tools would read it as "check again" and keep using the Note.
- **Deleting expired Notes automatically.** Rejected. It would be a deletion the user did not ask for.
- **Keeping a corrected or removed Note as `status: deprecated` with `superseded_by`**, forever or for 30 days. Rejected for Comb. Text the user asked the agent to forget would stay on disk, which goes against deleting a Session's Notes (ADR 0084). Other providers decide this for themselves (ADR 0083).
- **A nested `openwaggle:` map for OpenWaggle's fields.** Rejected. Obsidian hides nested properties, so the user could not see or edit them.
- **The Open Memory Protocol for the files.** Not a match. It describes how an agent talks to a store, which is the provider contract (ADR 0083), not what the files look like. The two can work together.

## Consequences

- OKF is pre-1.0, and versions 0.2 and 0.3 each made breaking changes. Using only the basic fields limits how much a new version can break.
- OKF was designed for company knowledge about data. Parts such as attested computations are ignored.
- One Note per file is heavy for a fact of five words, which is why the index line carries small facts.
- Once a Session is deleted, a correction or removal made in it can no longer be undone.
- An agent that can read files on the computer can open Comb's folder directly. The read and write rules (ADR 0086) govern what loads and what the note tools accept; they are not a barrier.
- Comb's folder has to open in Obsidian, which is one of the acceptance criteria of #622.
