# Project Configuration

OpenWaggle uses a project-local, per-user JSON file at `.openwaggle/settings.json`.

The file is optional and should stay gitignored. When absent or unparseable, OpenWaggle falls back to built-in defaults and logs the parse or validation failure. Top-level keys are OpenWaggle-owned product settings. Pi runtime settings live under the nested `pi` object and are passed to Pi through the Pi adapter.

## File Location

```text
your-project/
  .openwaggle/
    settings.json     # Local per-user project settings; do not commit real settings
    skills/           # OpenWaggle project skills loaded by Pi
    extensions/       # OpenWaggle project extensions loaded by Pi when present
    prompts/          # OpenWaggle project prompt templates loaded by Pi when present
    themes/           # OpenWaggle project themes loaded by Pi when present
    mcp.json          # Optional OpenWaggle-owned project MCP config
  .mcp.json           # Standard project MCP config
```

OpenWaggle also reads Pi's project-local `.pi/settings.json` (except `defaultThinkingLevel`), including the project Pi packages that `pi install -l` lists under `packages`. Pi installs and loads those packages in each checkout's `.pi/git` or `.pi/npm` with no trust prompt, because OpenWaggle builds its `SettingsManager` without `projectTrusted`. A team commits `.pi/settings.json` when it lists shared packages, and keeps personal Pi settings out of it. `.openwaggle/settings.json` keeps personal choices (access mode, approvals) and is committed only to share `defaultModel` or `providers`. Its `pi` object is deep-merged over `.pi/settings.json` and wins when both provide the same Pi setting; arrays such as `packages` replace the whole list.

OpenWaggle also injects project resource roots into Pi in `.openwaggle > .pi > .agents` order for skills, extensions, prompts, and themes. These implicit roots are stripped again when Pi persists settings so `.openwaggle/settings.json` stays focused on real user/project preferences.

## MCP Configuration

MCP is a first-party OpenWaggle integration. It does not install or enable a Pi extension package. MCP is globally off by default; effective state resolves `session -> project -> global`, and disabling one scope prevents MCP servers and context from entering that scope.

OpenWaggle reads MCP config from all supported project locations and builds the effective runtime config in this order:

1. `~/.openwaggle/mcp.json`
2. `<project>/.mcp.json`
3. `<project>/.openwaggle/mcp.json`

Later entries override earlier entries by server name. Enablement, trust, unsandboxed approval, and global/project/session state live separately in `~/.openwaggle/mcp/state.json`, so toggling a server never edits or deletes its definition. Secrets are referenced by name and stored in the encrypted vault rather than embedded in config.

Each run receives an immutable MCP turn snapshot. Settings changes made while idle apply immediately; changes during a run are visible as pending and apply at the next safe boundary. Only enabled, trusted, policy-valid servers enter the snapshot.

## Shape

```json
{
  "preferences": {
    "model": "openai-codex/gpt-5.6-sol",
    "thinkingLevel": "medium"
  },
  "pi": {
    "treeFilterMode": "default",
    "branchSummary": {
      "skipPrompt": false
    },
    "compaction": {
      "enabled": true,
      "reserveTokens": 16384,
      "keepRecentTokens": 20000
    }
  }
}
```

Rules:

- Top-level keys belong to OpenWaggle.
- `pi` contains Pi-native settings using Pi's JSON setting names.
- Do not add an extra `openwaggle` wrapper.
- Use JSON for project config.

## Runtime Behavior

1. The renderer persists project preferences through typed IPC.
2. The main process updates `.openwaggle/settings.json`.
3. The Pi adapter creates a Pi `SettingsManager` from custom storage.
4. Pi receives only the nested `pi` settings object, merged over `.pi/settings.json` when present.

Project settings are cached by modification time. Edits to `.openwaggle/settings.json` take effect on the next project config read or Pi runtime service creation.

Current Pi-backed UI preferences include Session Tree filter mode through `pi.treeFilterMode` and branch-summary prompt behavior through `pi.branchSummary.skipPrompt`.

## Thinking Level

OpenWaggle stores the composer thinking level as a Pi-native value and passes it to `createAgentSessionFromServices` for each run.

Supported values match Pi:

- `off`
- `minimal`
- `low`
- `medium`
- `high`
- `xhigh`

Thinking levels control the reasoning depth Pi requests for thinking-capable models.
