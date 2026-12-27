---
title: "Configuration files"
description: "Every file OpenWaggle reads its configuration from, with its JSON Schema."
section: "Reference"
kind: "reference"
---

This page lists every file OpenWaggle and Pi read configuration from, where it lives, what it holds, and its JSON Schema. `<project>` is the project's root folder. `~` is your home folder. For when to use a project file instead of Settings, see [Per-project configuration](/docs/configuration/per-project-config). For logs, the session database and other data OpenWaggle writes, see [Data and file locations](/docs/reference/data-locations).

## OpenWaggle files

| File | Purpose | Written by | JSON Schema |
| --- | --- | --- | --- |
| `<project>/.openwaggle/settings.json` | Project settings: worker limits, the project's access mode, saved approvals, source control hosts, and Pi settings in a `pi` object. | You, and Settings | [`project-settings.schema.json`](https://openwaggle.ai/schemas/project-settings.schema.json) |
| `<project>/.openwaggle/actions.json` | Shared project actions, setup profiles, and worktree setup and cleanup. | **Settings > Project actions**, when you share an action | [`project-actions-v1.schema.json`](https://openwaggle.ai/schemas/project-actions-v1.schema.json) |
| `<project>/.openwaggle/waggle.json` | The project's Waggle pairs, Parallel Waggle lineups and default lineup. `pi` also reads its `sequential` section, and never writes the file. | The **Waggle Mode** page and the composer | [`waggle.schema.json`](https://openwaggle.ai/schemas/waggle.schema.json) |
| `~/.openwaggle/waggle.json` | Your Waggle pairs, lineups, **Running and fusing** defaults and default lineup. `pi` also reads its `sequential` section, and never writes the file. | The **Waggle Mode** page and the composer | [`waggle.schema.json`](https://openwaggle.ai/schemas/waggle.schema.json) |
| `<project>/.openwaggle/mcp.json` | The project's MCP servers. | You, and the **MCP** page | [`mcp.schema.json`](https://openwaggle.ai/schemas/mcp.schema.json) |
| `~/.openwaggle/mcp.json` | Your MCP servers for every project. | You, and the **MCP** page | [`mcp.schema.json`](https://openwaggle.ai/schemas/mcp.schema.json) |
| `<project>/.openwaggle/agents/*.md` | The project's agent definitions. | You | [`agent-definition-v1.schema.json`](https://openwaggle.ai/schemas/agent-definition-v1.schema.json), for the frontmatter |
| `<project>/.agents/agents/*.md` | More project agent definitions, shared with other tools. | You | [`agent-definition-v1.schema.json`](https://openwaggle.ai/schemas/agent-definition-v1.schema.json), for the frontmatter |
| `~/.openwaggle/agents/*.md` | Your agent definitions for every project. | You | [`agent-definition-v1.schema.json`](https://openwaggle.ai/schemas/agent-definition-v1.schema.json), for the frontmatter |
| `<project>/.openwaggle/skills/`, `extensions/`, `prompts/`, `themes/` | Skills, extensions, prompts and themes for OpenWaggle only. | You | None |
| `<project>/AGENTS.md` | Instructions the agent reads in every session. See [Project instructions](/docs/extending/agents-md). | You | None |

Every schema lives at `https://openwaggle.ai/schemas/` followed by its file name.

## Pi files

Pi is the agent engine inside OpenWaggle, and it reads its own files too. Paths under `~/.pi/agent/` move to the folder in [`PI_CODING_AGENT_DIR`](/docs/reference/environment-variables#pi) when you set that variable.

| File | Purpose | Written by | JSON Schema |
| --- | --- | --- | --- |
| `~/.pi/agent/settings.json` | Pi's global settings, such as the default thinking level, `defaultTools` and `cacheWarming`. | Pi, and you | None. See [Pi's settings reference](https://github.com/badlogic/pi-mono/blob/main/packages/coding-agent/docs/settings.md). |
| `<project>/.pi/settings.json` | Pi's settings for one project, including the Pi packages `pi install -l` adds. | You, and `pi install -l` | None |
| `~/.pi/agent/auth.json` | Provider API keys and sign-ins. Keep it secret. | **Settings > Connections**, and Pi | None |
| `~/.pi/agent/models.json` | Custom providers and models. See [Custom providers](/docs/providers/custom-providers). | You | [`models.schema.json`](https://pi.dev/schemas/models.schema.json) |
| `~/.pi/agent/mcp.json` | Your MCP servers, shared with Pi. | You | None |
| `<project>/.pi/mcp.json` | The project's MCP servers, shared with Pi. | You | None |
| `<project>/.mcp.json` | The project's MCP servers, in the file other tools also read. | You | None |
| `~/.pi/agent/waggle.json` | Your Waggle pairs, in the `sequential` section. OpenWaggle also reads a `parallel` section here. | `/waggle` in `pi`, and you | [`waggle.schema.json`](https://openwaggle.ai/schemas/waggle.schema.json) |
| `<project>/.pi/waggle.json` | The project's Waggle pairs, in the `sequential` section. OpenWaggle also reads a `parallel` section here. | `/waggle` in `pi`, and you | [`waggle.schema.json`](https://openwaggle.ai/schemas/waggle.schema.json) |
| `~/.pi/agent/waggle-presets.json` | Your Waggle pairs, as earlier versions saved them. OpenWaggle and `pi` read it only while `~/.pi/agent/waggle.json` has no `sequential` section, and never write it. | Earlier versions | [`waggle-presets.schema.json`](https://openwaggle.ai/schemas/waggle-presets.schema.json) |
| `<project>/.pi/waggle-presets.json` | The project's pairs, as earlier versions saved them. Read only while `<project>/.pi/waggle.json` has no `sequential` section. | Earlier versions | [`waggle-presets.schema.json`](https://openwaggle.ai/schemas/waggle-presets.schema.json) |
| `~/.pi/agent/parallel-waggle.json` | Your Parallel Waggle lineups and **Running and fusing** defaults, as an earlier beta saved them. OpenWaggle reads it below every `waggle.json`, and never writes it. | An earlier beta | None |
| `<project>/.pi/parallel-waggle.json` | The project's Parallel Waggle lineups, as an earlier beta saved them. Read below every `waggle.json`, never written. | An earlier beta | None |
| `<project>/.pi/skills/`, `extensions/`, `prompts/`, `themes/` | Pi skills, extensions, prompts and themes. | You | None |
| `<project>/.agents/skills/`, `extensions/`, `prompts/`, `themes/` | Skills, extensions, prompts and themes shared with other agent tools. | You | None |

`pi` shares the Waggle files with OpenWaggle only from `@openwaggle/pi-waggle` 0.3. Version 0.2.x does not read `.openwaggle/waggle.json`, and after 0.3 has copied a folder's `waggle-presets.json` into `waggle.json`, what 0.2.x saves to `waggle-presets.json` is ignored. See [Share pairs and lineups with your team](/docs/using-openwaggle/waggle-mode#share-pairs-and-lineups-with-your-team).

New OpenWaggle sessions never take their thinking level from a project file. They ignore `defaultThinkingLevel` in `<project>/.pi/settings.json` and in the `pi` object of `.openwaggle/settings.json`. The exception is a session started with the `pi` command whose conversation never set a level. Continuing it in OpenWaggle uses the `defaultThinkingLevel` in the `.pi/settings.json` of the folder it ran in, then the global one, as `pi --resume` does. See [Thinking levels](/docs/configuration/thinking-levels).

## The `$schema` key

| File | `"$schema"` key |
| --- | --- |
| `.openwaggle/settings.json` | Allowed. OpenWaggle keeps it when it writes the file. |
| `mcp.json` in `~/.openwaggle/` or `.openwaggle/` | Allowed. OpenWaggle keeps it when it writes the file. |
| Agent definition frontmatter | Allowed. See [Agent definitions](/docs/extending/agent-definitions#openwaggle-v1-format). |
| `.openwaggle/actions.json` | Not allowed. OpenWaggle rejects any unknown key, `"$schema"` included. |
| `waggle.json` | Allowed. OpenWaggle and `pi` keep it when they write the file. Each writes only its own: `pi` the `.pi` ones, OpenWaggle the `.openwaggle` ones. |
| `parallel-waggle.json` | Not written by anything now. OpenWaggle only reads it. |
| `waggle-presets.json` | Not written by anything now. OpenWaggle and `pi` only read it, and `pi` copies its pairs into `waggle.json` the first time it writes there. |

For `actions.json`, point your editor at the schema instead. See [Get completion in your editor](/docs/configuration/per-project-config#json-schemas-for-editors).

## `.openwaggle/settings.json` keys

Top-level keys belong to OpenWaggle. Pi's own settings go in the `pi` object, with Pi's names.

| Key | Type | What it does |
| --- | --- | --- |
| `$schema` | string | The file's JSON Schema. |
| `sessionHost.multiAgentEnabled` | boolean | Lets agents create worker sessions in this project. Overrides **Agent-created Workers**. |
| `sessionHost.parentConcurrencyLimit` | integer, 1 or more | The most runs one parent session's direct workers can have at the same time. Overrides **Workers per parent**. |
| `defaultModel` | string, `provider/model` | The project's shared default model for new sessions, written by the **Shared** column of **Settings > Connections > Default model**. An invalid value is ignored. |
| `preferences.authorizationMode` | `yolo` or `ask-for-approval` | The project's access mode, written by **Settings > Permissions > Selected project**. |
| `authorizationGrants` | array | Saved approvals, written when you choose **Always allow**. Revoke them in **Settings > Permissions**. |
| `sourceControl.hosts` | object | The provider of each host, `github`, `gitlab` or `tanstack-source`, by host name. |
| `sourceControl.changeRequestOpenDestination` | `inspector` or `website` | Where pull and merge requests open for this project: in OpenWaggle or on the provider's site. |
| `pi` | object | Pi settings for this project. The schema does not check it. |
| `actions` | array | An older format for project actions. OpenWaggle reads it only to move the actions to their new home. |
| `preferences.model` | string | No longer used. OpenWaggle ignores it and removes it the next time it writes the file. |

A value in this file wins over a value saved in the app, which wins over the app-wide default. `defaultModel` is the exception. A personal project default from the **Only me** column outranks it.

These `pi` keys affect OpenWaggle:

| Key | What it does |
| --- | --- |
| `treeFilterMode` | The Session Tree filter to start with. |
| `branchSummary.skipPrompt` | Skips the summary question when you go back to an earlier point in the conversation. |
| `compaction.enabled` | Turns automatic compaction on or off. |
| `compaction.reserveTokens` | Tokens compaction keeps free for the model's reply. |
| `compaction.keepRecentTokens` | Recent tokens compaction keeps without summarizing. |

OpenWaggle ignores these, and sets them elsewhere instead:

| Key | Set it in |
| --- | --- |
| `pi.compaction.thresholdPercent` | **Settings > General > Context compaction**, for every project. |
| `pi.defaultThinkingLevel` | The thinking-level menu beside the message box. |
| `preferences.thinkingLevel` | The thinking-level menu beside the message box. |

Appearance, the default for **New Sessions run in**, and how long the background Session Host stays running when idle are app-wide and cannot be set in a project file.

## MCP file order

OpenWaggle reads MCP servers from these files in this order. For a server name that appears in more than one file, the later file wins, so a project file beats a global one.

| Order | File |
| --- | --- |
| 1 | `~/.pi/agent/mcp.json` |
| 2 | `~/.openwaggle/mcp.json` |
| 3 | `<project>/.mcp.json` |
| 4 | `<project>/.pi/mcp.json` |
| 5 | `<project>/.openwaggle/mcp.json` |

Only the two OpenWaggle files can hold SSE and WebSocket servers and secret references. Names that differ only in `-` and `_` count as the same server. See [MCP connections](/docs/configuration/mcp#where-servers-are-configured).

## Resource folder order

When a skill, extension, prompt or theme with the same name is in more than one project folder, the first folder wins:

| Order | Folder |
| --- | --- |
| 1 | `<project>/.openwaggle/` |
| 2 | `<project>/.pi/` |
| 3 | `<project>/.agents/` |

Skills match by the `name` in their frontmatter, not by folder name. Enabled OpenWaggle extension packages can add skill folders between `.openwaggle/skills/` and `.pi/skills/`. See [Skills](/docs/extending/skills-system).

## Agent definition order

Agent definitions match by the `name` in their frontmatter. When two have the same name, the first location wins, and an invalid file there does not fall through to the next one:

| Order | Location |
| --- | --- |
| 1 | `<project>/.openwaggle/agents/*.md` |
| 2 | `<project>/.agents/agents/*.md` |
| 3 | `~/.openwaggle/agents/*.md` |

See [Agent definitions](/docs/extending/agent-definitions).
