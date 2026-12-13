---
status: accepted
---

# Default models are chosen deliberately, and a project can share one

Date: 2026-12-01

A new Session used to start on `selectedModel`, which was not a choice but a side effect: every
composer pick with no Session open wrote it and the open project's `selectedModelsByProject` entry,
and opening a project copied that entry back over the global value. The "global default" was
therefore the last model picked anywhere, each project silently remembered its last pick, and only
the desktop honoured the per-project value: the CLI, MCP, the Hive tool and Scheduled tasks read
`selectedModel` alone. One maintainer install had 41 project entries nobody had set on purpose.

## Decision

- **A default is set deliberately.** The **Default model** (CONTEXT.md) is the app-wide value, and a
  **Project default model** outranks it for one project. Picking a model in the composer, for a
  draft or a Session, never writes either; only Settings → Connections → **Default model** does.
  The composer shows no default labels or default actions.
- **A Project default model is personal or shared.** The personal value lives in the app's SQLite
  settings store, keyed by the project's canonical path. The shared value is a top-level
  `defaultModel: "provider/model"` in the project folder's `.openwaggle/settings.json`, the file its
  `providers` scope is read from (never a Session's worktree), and committed by the person like any
  other edit.
- **Order.** A new Session's default is the personal project default, then the shared project
  default, then the app-wide Default model, then OpenWaggle's built-in model. This deliberately
  reverses the source-control precedent (ADR 0048), where the person's app-wide choice beats the
  project's shared file: a model is often a property of the repository (its size, its language,
  what the team has checked), like a project's `providers` scope, which already outranks every
  app-side scope (ADR 0071). The personal project value still lets one person opt out.
- **Defaults are derived, never named.** They apply only when the request, an Agent definition and a
  parent Session name no model, so a Worker keeps its parent's model even when spawned into a project
  with its own default. One resolver in Session lifecycle preparation applies the order for create,
  launch, spawn and fork from the desktop, CLI, MCP, the Hive tool and Scheduled tasks alike.
- **An unusable default is skipped, not fatal.** A default Pi does not report available, or whose
  provider the project's Provider restriction refuses, is skipped for the next one, and the Settings
  section says which was skipped and why. Being outside the person's Enabled models does not make a
  default unusable: Enabled models curate the picker, not a deliberate default. When no default can
  run, ADR 0071's derived-model fallback (the first enabled model of an allowed provider) applies.
- **The upgrade is a clean slate.** Existing Sessions keep their own models. The implicit
  `selectedModelsByProject` entries and any legacy `preferences.model` are dropped, not migrated,
  and the current `selectedModel` becomes the app-wide Default model.

## Considered Options

- **Keep remembering the last pick per project, and only fix precedence.** It changes the least, but
  a one-off try of a cheap model would keep becoming a project's default.
- **Personal only, as the retired file key's rationale argued.** It avoids committing a model whose
  provider route is personal, but a team could not agree on one model for a repository. The
  skip-when-unusable rule covers a teammate who cannot reach the shared provider.
- **Reuse `preferences.model` for the shared value.** Every build released before this change
  strips that key whenever it writes the file and first migrates it into the app database as a
  personal value, so a teammate on an older build would turn the shared value into their own and
  delete it from the repository. A new top-level key is kept by older builds, whose file schema
  admits unknown top-level keys.
- **Nest it inside `providers`.** Every key there is a provider id with a boolean or list value, so
  an older build would reject the whole file and, through the lenient reader, lose the project's
  restriction and its authorization mode.
- **Migrate the stored per-project picks (all, or only those that differ from the most common
  one).** It keeps every project on its current model, but the values were never chosen, and the
  maintainer preferred an empty overrides table set up on purpose.
- **Set defaults from the composer's model picker.** Prototyped three ways (an action row, a
  defaults panel, a "why this model?" chip); each added noise to the most-used surface.

## Consequences

`Settings.selectedModel` keeps its storage key but now means the app-wide Default model, and
`selectedModelsByProject` now holds only deliberate personal project defaults. The renderer no
longer copies a project's value into `selectedModel` when a project opens. `.agents/memory/
providers-and-models.md`'s rule that a model is never repo state now applies only to the personal
value. A shared `defaultModel` whose provider the same file's `providers` refuses is reported in
Settings and skipped at Session start.
