# Host memory

What makes the Session Host's heap grow with a Session's history: image data in Pi session
files and tool output in `session_nodes.content_json`, the bounded and file-backed reads that
keep them out of the heap, what is still read whole, and how to measure it.
Load when a change reads a Session's nodes, messages or Pi entries in the Host, when touching
the Pi session-file patch, or when diagnosing Host memory.

## What the December 2026 report was

A 16 GB Mac ran out of application memory with OpenWaggle's process tree at 16.5 GB. 12.9 GB of it was 49 `bun` processes the agents' own test and check runs had started, 2 GB was processes agents had left behind (a renderer, ffmpeg, a browser), and 3 GB was OpenWaggle: the Session Host at 1.9 GB (peak 4.0 GB) and the window's renderer at 0.8 GB. `vmmap` showed 1.7 GB of the Host in V8 regions whose sizes were those of base64 image strings. Look at `ps` by command before blaming the Host: the tree is what Activity Monitor adds up.

## A Pi session file's image data stays in the file

A tool result that read an image keeps its base64 in the Pi file for good, and a screenshot-heavy Session is almost only that (a real 284 MB file: 266 MB in 695 image blocks, 6 MB of them in the context after compaction). It was over the 64 MiB bound, so every Run and every context-usage read from the window parsed all of it: 3.9 s and 315 MB of heap per open. The reusing loader now leaves the `data` of an image block of 8 KiB or more in the file behind an accessor (`parseSessionEntryBytes`), keeps the last 32 MiB read, and does not count that data against the 64 MiB parse bound (so "a file over 64 MiB" in `pi-runtime.md` means its parse without image data): the same file opens in 1.2 s holding 61 MB, 3 ms the second time. Consequences: `block.data` on an entry or context message loaded from a Pi file may read the file and throws if the file was replaced under a live manager, so read it once per use, not in a loop; `JSON.stringify`, spread and `structuredClone` see the string; an entry copied into another file must go through `withImageDataInMemory` (Pi's `createBranchedSession` does), and a rewrite in place through `keepImageDataInMemory`. Only the reusing loader does this: `loadEntriesFromFile`, `parseSessionEntries` and an old-format file hold strings. Entries a Run appends hold strings until its manager is dropped.

## A Host read of a Session loads every image its tools read, unless it is bounded

A tool result's output is stored inline in `session_nodes.content_json`, so a screenshot-heavy Session is almost only tool results (a real one: 271 MB of content, 266 MB of it in 2,422 tool results, 5 MB in everything else). `getSessionDetail` and `getSessionTree` return every node whole, and callers use them to read a branch id, a project path or an authorization override: each read allocated the rows and then their parsed messages, twice the content, and a Run made five (its detail, held until the Run ended, the active-run record, the trees before and after its snapshot, the resource capture's working folder). On a 96 MB Session that was 780 MB of the 1.6 GB a Run allocated, and the Host's footprint peak grew by 150 MB per Run.

- `getTree(id, BOUNDED_TOOL_OUTPUT)` and `get`/`getOptional(id, BOUNDED_TOOL_OUTPUT)` (`ports/session-repository.ts`) leave the result, details and nested calls of each tool result over 64 KiB in the database: SQLite replaces them (`json_set`/`json_remove` in `store/session-details/node-content-column.ts`), so the payload never becomes a JavaScript string. The 271 MB Session reads as 11 MB in 0.12 s of SQLite time. Every node and message is still returned, with its role, model, text and small tool results.
- Use it for any Host read that does not show or forward a past tool's output. The Run path does (`loadSessionForRun`, `recordDurableActiveRun`, the trees around `persistSnapshot`, `captureAssistantResources`, the external projection refresh), as do `resolveEffectiveAuthorizationMode` (every request a Run raises) and `session-working-path.ts`. What a Run added is read whole by id (`loadPersistedRunNodes` → `getResourceProjectionNodes`), because its resources are captured from that output.
- Still whole, and still twice the Session's content per call: the window's reads (`sessions:get-detail`, `get-tree`, `get-workspace`, which trim after hydrating), the tree filter, `hive` reads, titles, fork/clone and resource backfill. Moving tool output out of `content_json` (a blob per payload, loaded by reference) would fix those and the renderer's copy; it needs a migration and a protocol change.
- `json_set` creates the path it is given, so the column guards on `json_type(content_json, '$.parts[0].toolResult.result') IS NOT NULL`; without it a tool-result row of another shape came back with an invented part.
- Measure with a heap sampling profile over one Run (`HeapProfiler.startSampling` with both `includeObjectsCollectedBy*GC` flags, through `--inspect` on the Host): it attributes allocation, not retention, to `getSessionTree`/`getSessionDetail` by stack. A heap snapshot between Runs shows none of it.

## What a Run still holds

Per request, Pi clones the context (`structuredClone` in `emitContext`) and the provider SDK builds the request body, so a context of 40 MB of images allocates about 110 MB per request; that follows the context, which compaction bounds, not the Session's history. The stream buffer measures its retained parts by serializing them (`retainedPartsBytes`), up to its cap. The Host event replay window keeps up to 32 MiB of serialized events, tool results with images among them. Entries a Run appends to its Pi session hold their image data as strings until the Run's session manager is dropped.

With both reads in place, six Runs of 24 screenshot reads each on one Session (1 MB per image, compaction keeping 40 in context) held 292 MB of heap mid-Run from the second Run on, with a footprint peak of 769 MB; before, 305 MB growing to 491 MB, and 898 MB growing to 1,592 MB.
