---
status: accepted
---

# The Vault provider keeps Notes in the user's existing Obsidian vault

Date: 2026-12-17

Amended 2026-12-18: the agent's pages are laid out for Obsidian. The Note is the page's first line, and the header holds flat `memory-*` properties instead of Comb's fields (see the page-name bullet below). Comb's own files keep ADR 0085's layout.

People who already keep their memory in an Obsidian vault should be able to bring it to OpenWaggle instead of starting again in Comb. A vault is a folder of Markdown pages with YAML headers, so OpenWaggle can read it directly. That raises the questions this ADR settles: which pages load at the start, which the agent may change, which it may search, how search ranks long pages, and what the agent's own pages look like.

This ADR records decision 24 of issue #622, settled on 2026-12-17 while planning stage 8. It amends ADR 0083, which named Comb as the only built-in **Memory provider**.

## Decision

- **A second built-in Memory provider, the Vault provider**, works over the user's existing vault. The user picks the vault folder in Settings > Memory. It reads the files directly: Obsidian need not be running and no plugin is needed. One provider is active at a time (ADR 0083), so choosing the vault replaces Comb. The vault is never created: a vault folder that is not chosen, missing or unreadable makes Memory unavailable.
- **Pages marked `openwaggle: always`** in their header load at the start of a Session, counted against the always-loaded limit. A page the user wrote loads in full, marked read-only; one of the agent's own pages loads as its one line, as a Comb note does, and its details are found by search, so the limit `save_note` checks is the one the opening uses. Pin and Unpin in Settings set or clear the mark, splicing only that line into the header. Every other page is reached through `search_notes`.
- **The agent writes only its own pages**, in `OpenWaggle/` at the vault root or a folder the user chooses. It corrects or removes only pages it created, and the user's pages are read-only to it: a save that names one, or a removal of one, fails before anything is written, with a message that tells the agent to keep its own Note instead. When it learns something that contradicts a user page, it saves its own Note and says so in the conversation. ADR 0085's correction rule, Undo and Restore apply to its pages.
- **The whole vault is searched**, minus folders the user leaves out in Settings > Memory and pages marked `openwaggle: never`. Hidden folders, `.obsidian/` and `.trash/` among them, are always left out, as Obsidian leaves them out, and a symbolic link is never followed, so nothing outside the vault is read. A left-out folder that holds the agent's folder, or lies in it, is ignored. Secret scrubbing (decision 6 of #622) also runs on search results and on the user's pages loaded at the start; the pages themselves are left as they are. The setup step says private pages are searchable until left out, with the list beside it.
- **Search is word and meaning search**, with an index kept in OpenWaggle's data folder, never in the vault. A walk of the vault at the start of each operation compares each page's size and modification time with the index and reads only the pages that changed; no watcher runs between operations. Word search ranks passages with SQLite FTS5 (BM25, a page's title counting more than its text), pages with every word first. Meaning search reuses `multilingual-e5-small`, the model and process Session search uses; word results work at once and meaning results join, by reciprocal rank fusion, when the model is downloaded and the vault's passages are embedded in the background. A result is a page title and its matching passage.
- **The agent's pages are named after the Note**, such as `OpenWaggle/Answers in Spanish.md`, with characters not allowed in file names (and those that break an Obsidian link) removed, cut at about 60 characters, and a short number on a clash. Since 2026-12-18 the page reads as the Note in Obsidian: its first line is the Note's text and its details follow after a blank line. The header is flat, with nothing nested, because Obsidian's Properties shows a nested value as raw JSON, and its keys are short because a Properties label shows about 12 characters: `memory-id`, `memory-saved` (when it was last saved), `memory-created` (only when made in another minute), `memory-author: user` (only for a Note the person wrote), `memory-confirmed` and `memory-expires` (only when set), `memory-source` (the Session it was saved from), `memory-imported-from` (only for a Note the person imported from another tool, naming its file, such as `Hermes USER.md`), `memory-environment`, and `openwaggle: always` when pinned. Times are local `YYYY-MM-DDTHH:mm`, the only form Obsidian 1.15 infers as a date and time, so a page keeps them to the minute. `memory-id` marks a page as the agent's, so renaming or moving it within the folder keeps it so; moved out of the folder, it reads as the user's page. A page written before carries Comb's fields (ADR 0085) with `x-openwaggle-id`; it still reads, and a correction or a pin rewrites it in the new layout, keeping every key the person or Obsidian added. A correction replaces the page and may rename it. A page the user wrote has an ID made from where it is, so renaming it gives it a new one.
- **Switching providers offers to copy.** A dialog offers Copy or Start empty. Originals stay where they are, Notes are matched by ID so none is copied twice, and copying from the vault takes only the agent's pages.
- **Project notes** (stage 7) go in `OpenWaggle/Projects/<project name>/`, the project folder's name, or a folder chosen per project. A project's Sessions search the vault plus that project's folder; other projects' folders, and every project folder in Chats, are left out.
- **"Ask me before saving" stays off by default** for every provider.

## Considered Options

- **An OpenWaggle folder that Obsidian can open.** Rejected: people would not bring the memory they already keep.
- **An Obsidian MCP preset, such as `mcp-obsidian`.** Rejected as the first path: it needs Obsidian running with the Local REST API plugin and an API key. It can still come later through the catalogue.
- **Load a chosen folder, or one fixed page, at the start.** Rejected: a folder forces the user to move pages, and one page cannot be pinned from Settings.
- **Let the agent edit the user's pages, with or without approval.** Rejected: a save is one line, so a correction would replace a long page the user wrote.
- **Search only folders the user includes.** Rejected: nothing works until it is set up, and new folders stay hidden.
- **Keep Comb's every-word match.** Rejected: on a vault of thousands of pages it returns hundreds of unranked matches.
- **ID file names, as Comb uses.** Rejected: Obsidian shows the file name as the page title.
- **Move Notes on switch instead of copying.** Rejected: switching back would need another move, and an interrupted move can lose Notes.
- **A file watcher to keep the index current.** Rejected: it holds the vault open for the life of the Session Host and misses changes on synced and network folders. The walk it would save costs tens of milliseconds on a vault of 5,000 pages.

## Consequences

- OpenWaggle maintains a vault reader and a search index. It sees pages as stored, not what Obsidian plugins compute, such as Dataview results.
- On a generated vault of 5,000 pages (16,003 passages), measured on 2026-12-18 with secrets scrubbed before passages are cut, the first operation indexed it in 0.8 to 1.6 s, each later operation's walk took 35 to 75 ms, a word search 40 to 55 ms on average (170 ms at worst), and a word and meaning search 80 to 100 ms. Embedding every passage took 6 minutes in the background, and operations during it ran up to three times slower. The index took 55 MB, page text included, and 87 MB with vectors.
- The meaning-search index can share background indexing with the code index of #32.
- `MemoryProviderKind` gains `vault` next to `comb`, and so does the usage statistics field `memory_provider`.
- Private pages are searchable by default, so the setup step must say so.
- Times on the agent's pages are local minutes with no time zone, the only form Obsidian shows as a date and time. That is a deliberate trade-off: a vault synced between computers in different time zones reads every time, `memory-expires` included, shifted by the difference between them, and since a time is kept to the minute, a Note can expire up to 59 seconds before the instant it was given.
- What reaches the model from the user's pages is scrubbed, whether search found it or the user pinned it: a token pasted into a pinned page loads as `[REDACTED_API_KEY]`, and the file on disk keeps it.
- The Vault provider's code is a lazy module of the main build (`memory-vault-module.js`, 27 KB), loaded at the first operation that finds the vault chosen, so no process that never uses a vault reads it. What every process still reads at startup is the provider choice, the vault settings and the read-only page rules, 12 KB.
- The main bundle's startup budgets grow against origin/main (36ad63801) by one quantum each: `main.startup.<entry>.bytes` of every entry (gui, session-host, hive, run, mcp) from 9,830,400 to 9,895,936 and `main.startup.modules` from 5,200 to 5,216, for that 12 KB and the provider-switch copy. `main.lazy-modules.bytes` holds the 27 KB module within its budget. They follow ADR 0089's later lazy-module moves, so `adr-0089-facts` lists them in `LATER_CHANGES`.
