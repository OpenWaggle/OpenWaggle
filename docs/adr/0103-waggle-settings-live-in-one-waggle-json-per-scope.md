---
status: accepted
---

# Waggle settings live in one waggle.json per scope

Sequential **pairs** were kept in `waggle-presets.json` and Parallel Waggle's **Lineups** and defaults in a
second file, `parallel-waggle.json`, both under Pi's `.pi` folders. Parallel Waggle v1.1 adds a **default lineup**
(a user one and an optional project one) and callers that read Waggle settings without the window. We keep all
Waggle settings in one `waggle.json` per scope, and read and write it by ADR 0051's rule for MCP files, so
OpenWaggle stays the GUI for the Pi ecosystem without touching files that belong to Pi's side.

```json
{
  "sequential": { "presets": [], "hiddenBuiltInPresetIds": [] },
  "parallel": { "lineups": [], "defaults": {}, "defaultLineup": "<lineup id>" }
}
```

## Where it is read

The app reads four files, lowest priority first: `~/.pi/agent/waggle.json`, `~/.openwaggle/waggle.json`,
`<project>/.pi/waggle.json`, `<project>/.openwaggle/waggle.json`. For the same pair or Lineup the project beats the
global file and `.openwaggle` beats `.pi`. The shipped `waggle-presets.json` (user and project) is still read by
the app and by `@openwaggle/pi-waggle`, below every `waggle.json`, so no one's pairs disappear. `parallel-waggle.json`
never shipped, so it is dropped without a migration.

The page-wide Parallel defaults come from the two user-level files only; a project file never sets them. The default
lineup is read from all four: a project's (either folder) beats the user's inside that project, and an id that
names no visible Lineup resolves to none, with no fall-back to the user's.

## Where it is written

- The app writes only `.openwaggle/waggle.json` (user or project). It never writes a `.pi` file or a legacy file.
- `@openwaggle/pi-waggle` inside the `pi` CLI reads and writes `.pi/waggle.json`, the `sequential` section only. It
  keeps every other key as it found it and never touches `parallel`.
- Each writer keeps keys it does not know, so a newer or older release does not lose the other's data.

Because each file has one writer, no lock is needed between Pi and OpenWaggle. A consequence is that the app cannot
remove a pair or Lineup that only a `.pi` or legacy file holds. Saving the same id in `.openwaggle` overrides it,
and removing it means editing that file.

## Considered Options

- Keep two files, `waggle-presets.json` and `parallel-waggle.json`. Rejected: the default lineup would be a third
  concept, and Pi users would see two Waggle files for one feature.
- Name the file `waggle-modes.json`. Rejected: "mode" already means access modes, Plan mode and the two Waggle
  modes.
- Write wherever the entry came from, as MCP edits do. Rejected: a Parallel Waggle setting is OpenWaggle's, and a
  `.pi` file is read by the `pi` CLI that does not know the `parallel` section.
