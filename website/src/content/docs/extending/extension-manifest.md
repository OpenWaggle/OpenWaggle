---
title: "Extension manifest reference"
description: "Every field, limit, capability, and rule of an OpenWaggle extension's openwaggle.extension.json manifest and SDK."
order: 9
section: "Developer docs"
kind: "reference"
---

This page lists the fields of `openwaggle.extension.json`, what OpenWaggle checks before an extension runs, and the SDK capabilities an extension may call. To build your first extension, see [Build an extension](/docs/extending/openwaggle-extensions). The generated [`@openwaggle/extension-sdk` API reference](/docs/packages/extension-sdk) lists every exported type.

## Manifest fields

| Field | Type | Required | Default | What it does |
| --- | --- | --- | --- | --- |
| `$schema` | URL | No | | The manifest's [JSON Schema](#check-a-manifest), for editor completion. OpenWaggle ignores it |
| `manifestVersion` | `1` | Yes | | Manifest format version |
| `id` | string | Yes | | Package id, the same as the package folder's name. See [Limits](#limits) |
| `name` | string | Yes | | Display name |
| `version` | semver string | Yes | | Package version, raised with each update |
| `description` | string | No | | Short description |
| `category` | string | No | Other | Where [openwaggle.ai/extensions](https://openwaggle.ai/extensions/) and **Browse** list the extension: `memory`, `workflow`, `usage`, `providers`, `devops`, `preview-and-files`, `agent-setup` or `themes`. Any other value, or none, lists it as Other. See [List your extension](/docs/extending/list-your-extension#pick-a-category) |
| `sdk.openwaggle` | semver range | Yes | | Versions of OpenWaggle's extension API the package works with, such as `">=0.1.0 <0.2.0"`. This isn't the `@openwaggle/extension-sdk` npm version |
| `sourceFiles` | paths | Yes | | Every source file in the package |
| `builtArtifacts` | paths | Yes | | Every built file OpenWaggle loads, local build outputs included |
| `install.source` | `prebuilt` or `local-build` | No | `prebuilt` | Whether the package ships built files or builds on the user's machine |
| `build.command` | string | With `local-build` | | Command that builds the package, run in the package folder |
| `build.outputs` | paths | No | `builtArtifacts` | Files the build writes |
| `docs.topics` | list | No | | Docs the package ships. See [Docs topics](#docs-topics) |
| `network.origins` | list of origins | No | | External origins the package may reach, each an exact HTTPS origin with no path, such as `https://api.github.com` |
| `openUrlSchemes` | list of up to 8 schemes | No | | Kinds of link besides `https` that its Memory notes' `openUrl` may use, such as `obsidian`. Only schemes on OpenWaggle's list open. See [Note links](#note-links) |
| `capabilities` | list | No | | SDK capabilities, methods, and scopes. See [Capabilities](#capabilities) |
| `contributions` | object | No | | Contributions by family. See [Contribution families](#contribution-families) |
| `pi.resourceRoots` | paths | No | | Folders of Pi resources (skills, extensions, prompts, themes) the package adds, loaded ahead of `.pi` |
| `trusted.main` | path | No | | Local code that runs in the main process |
| `trusted.renderer` | path | With `trusted-renderer` contributions | | Privileged renderer code, which every contribution with `runtime: "trusted-renderer"` needs |
| `runtimeRequirements` | list | No | | Programs the package needs. See [Runtime requirements](#runtime-requirements) |

Paths are relative to the package folder.

## Check a manifest

The manifest's JSON Schema is at `https://openwaggle.ai/schemas/openwaggle-extension-manifest-v1.schema.json`. It checks field types, lengths, allowed values and string formats such as ids, versions, paths and origins. It differs from OpenWaggle's own check in three ways:

- It allows keys the manifest format doesn't declare. OpenWaggle ignores them.
- It accepts a few network origins that OpenWaggle refuses, ones the URL parser would rewrite, such as a port above 65535 or a port with a leading zero.
- It doesn't check rules that span fields, such as a declared capability for each contribution's methods or `trusted.renderer` for a `trusted-renderer` contribution.

`validateExtensionManifest` from `@openwaggle/extension-sdk/validation` runs every check OpenWaggle runs on the manifest's contents when it loads the package. It never throws, and returns one of:

| Result | Fields |
| --- | --- |
| Valid | `success: true`, and `value`, the manifest |
| Invalid | `success: false`, and `issues`, a list of `{ path, message }` |

`path` is the field's dotted path, with list items by index, such as `contributions.sidePanels.0.icon`. It is `(root)` for a problem with the whole manifest. OpenWaggle's diagnostics use the same paths.

## Runtime requirements

Each entry in `runtimeRequirements` names one program the package needs. OpenWaggle checks for it and shows an error on the package card when it is missing. It never installs a missing program.

| Field | Required | What it does |
| --- | --- | --- |
| `id` | Yes | Requirement id inside the package |
| `label` | Yes | Name shown in the error, at most 120 characters |
| `binary` | One of `binary` or `command` | A program name, such as `git`, looked up on `PATH`. A name, not a path |
| `command` | One of `binary` or `command` | A file inside the package, relative to the package folder |
| `kind` | No | `binary` or `command`, matching the field you set |

## Limits

| Value | Limit |
| --- | --- |
| Package `id` | 96 lowercase letters, digits, `.`, `_`, and `-`, starting with a letter or digit |
| Contribution `id` | 128 characters. Lowercase letters, digits, `.`, `_`, `/`, and `-` |
| `name`, `title`, `label`, `badge`, `category` | 120 characters |
| `description`, row `value`, state `message` | 2,000 characters |
| A relative path | 260 characters |
| A network origin | 300 characters, `https` only, with no path, query, fragment or trailing slash |
| An `openUrlSchemes` entry | 32 characters. A lowercase letter, then lowercase letters, digits, `+`, `-` and `.`, with no colon. Up to 8 entries |
| A runtime requirement `binary` | 120 characters |
| `build.command` | 500 characters |
| Build time | 10 minutes |
| Build log kept | The last 4,000 characters |
| Storage key | 160 characters |
| Side panel SVG icon | 32 KiB |

## Package folders

| Scope | Folder |
| --- | --- |
| Project | `<project>/.openwaggle/extensions/<extension-id>/` |
| Global | `extensions/<extension-id>/` in the [app data folder](/docs/reference/data-locations#what-is-in-the-app-data-folder) |

The package files can be committed with a project. Whether the extension is turned off, its build status, project opt-outs, lifecycle records, and extension storage stay on the user's machine.

## Contribution families

| Family | Where it appears | Has an entry module |
| --- | --- | --- |
| `settingsSections` | The **Extensions** page, under **Extension settings** | Yes |
| `sidePanels` | The right sidebar, opened from the Panel rail or **All panels** | Yes |
| `dialogs` | A modal OpenWaggle draws | Yes |
| `routes` | A route container inside OpenWaggle | Yes |
| `transcriptRenderers` | The chat transcript, for Pi session records | Yes |
| `toolRenderers` | The card of a Pi tool call and its result | Yes |
| `customMessageRenderers` | Pi custom message records | Yes |
| `interactionRenderers` | A pending Pi question | Yes |
| `statusWidgets` | A small status display | Yes |
| `commands` | The slash command menu and launchers next to the composer | No |
| `slashCommands` | The slash command menu and launchers next to the composer | No |
| `sessionSummarySections` | The floating Session Summary. OpenWaggle draws the rows | No |

## Contribution fields

Contributions with an entry module take these fields:

| Field | Values | What it does |
| --- | --- | --- |
| `id` | string | Contribution id, unique within the package |
| `title` | string | Title OpenWaggle shows |
| `runtime` | `federated-module` or `trusted-renderer` | How the module loads. Both mount in the sandboxed extension frame and get the same SDK |
| `execution` | `host-renderer` or `frame` | Where it runs. A `trusted-renderer` contribution must use `host-renderer` |
| `entry` | path | The module that exports `mount(context)` |
| `target.projectPaths`, `target.sessionIds` | lists | Limits the contribution to these projects or sessions |
| `matches.toolNames` | list | Pi tool names a renderer draws |
| `matches.customMessageNames` | list | Pi custom message types a renderer draws |
| `matches.interactionKinds` | list | Standard question kinds, or a custom question's `customType` |
| `capability` | capability id | The capability the contribution calls |
| `method`, `methods` | method ids | The methods of that capability it calls |
| `icon` | Lucide name or `{ "svg": "<path>" }` | Side panels only. See [Side panel icons](#side-panel-icons) |

`commands` and `slashCommands` take `id`, `title`, an optional `category`, `target`, `capability`, and `method` or `methods`, with no `entry`.

A package that registers contributions at run time must declare the `openwaggle.runtime` capability with `register-contribution`, `unregister-contribution`, or both, and must list each family it registers in `contributions`, even as an empty array.

## Side panel icons

| Form | Example | Rules |
| --- | --- | --- |
| Lucide name | `"ticket"`, `"git-pull-request"` | A kebab-case [Lucide](https://lucide.dev/icons/) name, checked against the Lucide version OpenWaggle ships |
| SVG file | `{ "svg": "assets/panel-icon.svg" }` | A path relative to the package folder, ending in `.svg`, at most 260 characters |

An SVG path may not start with `/` or `\`, name a drive, have an empty, `.` or `..` segment, have leading or trailing whitespace, or hold a NUL byte.

OpenWaggle reads an SVG icon once for each installed version of the package content and keeps only its shapes, painted in the rail's colors:

- It rejects a file with `<script>` or `<foreignObject>` elements, characters XML does not allow, or no shapes left after cleaning.
- It drops `<style>` elements, `style` and `class` attributes, event handlers, external `href` references, embedded images, and attribute values that name any resource other than a `url(#id)` inside the file.
- The file counts toward the package's content hash.
- A side panel registered at run time may use a Lucide name, or an SVG file that a side panel in the manifest already declares. Any other SVG file fails, as does an `icon` that does not match the schema.
- A missing or unusable icon shows a letter tile with the first letter of the title, and a `panel-icon-invalid` warning under the contribution registry diagnostics on the [**Extensions** page](/docs/using-openwaggle/sidebar#open-a-page).

## Session Summary sections

| Field | Values | Default | What it does |
| --- | --- | --- | --- |
| `id` | string | | Section id |
| `title` | string | | Section title |
| `placement` | `context`, `coordination`, `details` | `details` | Where the section goes. See below |
| `target` | `projectPaths`, `sessionIds` | | Limits the section to these projects or sessions |
| `disclosure.defaultExpanded` | boolean | | Whether the section starts expanded |
| `disclosure.collapsible` | boolean | | Whether it can collapse |
| `disclosure.autoCollapseAfterMs` | 1,000 to 300,000 | | Collapses the section after this many milliseconds |
| `state.status` | `ready`, `loading`, `live`, `failure` | | The section's state. See below |
| `state.message` | string | | A message, required for `failure` and optional for `loading` and `live` |
| `rows` | list | | The rows, below |

`placement` decides where the section goes. `context` comes after **Workspace**, **Actions**, **Scheduled**, **Workspace setup**, and **Pull requests** or **Merge requests**, before **Hive**. `coordination` comes after **Hive**, before **Outputs** and **Sources**. `details` comes last, after **Sources**.

OpenWaggle hides an empty `ready` section. A `loading`, `live` or `failure` section stays visible without rows.

| Row field | Values | What it does |
| --- | --- | --- |
| `id` | string | Row id |
| `label` | string | Row label |
| `value` | string | Text value |
| `badge` | string | Badge text |
| `count` | whole number, 0 or more | A count |
| `resourceId` | resource id | Opens a resource published with `openWaggle.resources`. Cannot go with `action` |
| `action.family` | `commands`, `sidePanels`, `dialogs` | Family of the target contribution, in the same package |
| `action.contributionId` | contribution id | The target contribution. A command also needs a capability and method |

OpenWaggle rejects a section whose action target is missing, has the wrong family, is not eligible, or is out of scope, and reports a contribution diagnostic. See [Add to the Session Summary](/docs/extending/extension-session-summary) for how sections behave.

## Capabilities

A capability declaration has an `id`, the `methods` the package may call, and the `scopes` it may call them in: `app`, `project`, `session`, or `branch`. Calls outside the declaration fail.

| Capability | Methods | SDK calls |
| --- | --- | --- |
| `openwaggle.host.context` | `get-scope` | `hostContext.getScope(scope)` |
| `openwaggle.storage` | `get`, `set`, `delete`, `list` | `storage.packageState.global`, `storage.packageState.project`, `storage.packageConfig.global`, `storage.packageConfig.project`, each with `get`, `set`, `delete`, and `list` |
| `openwaggle.state` | `get-state`, `read-state` | `openWaggle.state.get`, `readCurrentProject`, `readCurrentSession`, `readCurrentBranch`, `readRecentProjects`, `readModelPreferences` |
| `openwaggle.actions` | `select-project` | `openWaggle.actions.selectProject(scope, projectPath)` |
| `openwaggle.settings` | `get-settings`, `update-settings`, `get-setting`, `update-setting` | `openWaggle.settings.get`, `update`, `getModelPreferences`, `updateModelPreferences`, `getProjectDisplayName`, `setProjectDisplayName` |
| `openwaggle.docs` | `discover-docs`, `resolve-docs-topic` | `openWaggle.docs.discover(scope, input)`, `openWaggle.docs.resolveTopic(scope, input)` |
| `openwaggle.runtime` | `register-contribution`, `unregister-contribution` | `runtime.registerContribution(scope, registration)`, `runtime.unregisterContribution(scope, unregistration)` |
| `openwaggle.resources` | `list-resources`, `publish-resource` | `openWaggle.resources.list(scope, { limit, cursor })`, `openWaggle.resources.publish(scope, resource)`, in `session` scope |

Notes on some calls:

- The state selectors are `current-project`, `current-session`, `current-branch`, `recent-projects`, and `model-preferences`. The settings keys are `model-preferences` and `project-display-name`.
- Model preferences report Pi's global default thinking level as `thinkingLevel`. An update cannot set it, because the thinking level belongs to each session and only the user changes it.
- Runtime registrations use the manifest's schemas. They cannot add capabilities, methods, or scopes, and cannot replace or remove a manifest contribution. Project and session registrations stay in the scope that made them. Registering the same family, id, and scope again replaces the earlier one. Branch scope fails.
- `resources.publish` accepts `image` and `link` resources with credential-free HTTPS locators, in the `source` or `output` role. Publishing the same key, kind, role, and locator again changes nothing. `resources.list` takes a `limit` from 1 to 100 and returns `value.resources` (display details only), `value.total` (the exact session total), and `value.nextCursor`. Both reach only the mounted contribution's project and session.

Two calls in a frame need no capability, because the frame's window handles them and the user sees each one:

| SDK call | What it does |
| --- | --- |
| `openWaggle.actions.openExternal(url)` | Opens an `http:` or `https:` link in the user's browser. Any other link does nothing |
| `openWaggle.actions.chooseFolder({ title, defaultPath })` | Shows the folder dialog, where the user can also make a new folder. Returns `{ path }`, or `null` when the user cancels |

`chooseFolder` takes an optional `title` of up to 200 characters and an optional `defaultPath` of up to 4,096. With other input it returns `null` and shows no dialog. The dialog's title starts with your extension's name and ID, as in `Memory Notebook (memory-notebook): Choose the vault`, or `Memory Notebook (memory-notebook): Choose a folder` without a `title`. OpenWaggle shows it on one line: a line break, tab or other control character becomes a space. On macOS, where the dialog can hide its title, the same line is shown above the folder list. The app window shows one folder dialog at a time, whichever extension asked, and a call while one is open returns `null`. Under automation (`OPENWAGGLE_AUTOMATION=1`, which hidden QA sets) no dialog opens and the call returns `null`. In a `trusted.main` module, which has no window, both calls throw.

### Failure codes

A rejected call returns one of these codes:

| Code | Meaning |
| --- | --- |
| `invalid-input` | The call's input is malformed |
| `invalid-payload` | The payload does not match the schema |
| `unknown-extension` | No such extension |
| `disabled-extension` | The extension is turned off, is not built, or its files failed to load |
| `unknown-contribution` | No such contribution |
| `undeclared-capability` | The manifest does not declare the capability |
| `undeclared-method` | The manifest does not declare the method |
| `undeclared-scope` | The manifest does not declare the scope |
| `out-of-scope` | The call names a project or session outside the contribution's scope |
| `unsupported-capability` | This OpenWaggle does not have the capability |
| `unsupported-method` | This OpenWaggle does not have the method |
| `host-error` | The Host failed while running the call, such as a SQLite error |
| `transport-failed` | The call did not reach OpenWaggle |

## Mount context

| Field | What it holds |
| --- | --- |
| `context.root` | The element the contribution adds its content to |
| `context.extension` | The package's `id`, `name`, and `version` |
| `context.contribution` | The contribution's `id`, `title`, and `family` |
| `context.surface` | The surface's `family`, `execution`, and `payload`. The payload carries the surface's data, such as the transcript record, tool event, or pending question |
| `context.packagePath` | The package folder |
| `context.sessionId`, `context.projectPaths` | The session and projects the contribution is mounted for |
| `context.sdk` | The SDK calls above, plus `sdk.surface.sendAction`, `sdk.surface.respondInteraction`, and `sdk.surface.syntax.highlight` |
| `context.theme` | Theme tokens with CSS-variable-shaped values for color, typography, spacing, radius, focus, and shadow |
| `context.modules` | The shared author modules for the installed SDK version |

`mount(context)` may return a cleanup function, which OpenWaggle calls when it unmounts the contribution.

## Interaction kinds

| Kind | OpenWaggle's fallback |
| --- | --- |
| `confirm` | A confirmation, recorded in the transcript |
| `select` | A choice, recorded in the transcript |
| `input` | A short text field, recorded in the transcript |
| `editor` | A multiline editor, recorded in the transcript |
| `notify` | A notification or status, recorded in the transcript when relevant |
| `custom` | None. A renderer whose `matches.interactionKinds` names the `customType` draws it. Without one, OpenWaggle shows an unsupported-question fallback with a reject button |

A renderer answers with `sdk.surface.respondInteraction(response)`. A standard kind's answer must match its public schema, such as `{ "kind": "confirm", "accepted": true }`. A custom kind's answer is passed back as its result. OpenWaggle checks every answer against the pending question before returning it to Pi.

## Event data

Renderers receive OpenWaggle's public event data, never Pi package types or OpenWaggle internals. It keeps these Pi details:

- tool name
- custom message type
- tool call id
- interaction id
- input parameters
- partial and final result state
- structured details
- error state
- session and project

## Readiness checks

A contribution is in the contribution registry, and can appear, only when all of these hold:

- The manifest matches the schema.
- Every referenced file exists.
- The SDK range is compatible with the installed OpenWaggle.
- A required local build succeeded for the current sources. OpenWaggle runs it by itself.
- The current files did not fail to load.
- The user has not turned the extension off.
- The current project has not opted out.

A found extension is on. There is no Trust, permission grant, build approval, Reload, or update approval step (ADR 0096).

It is mounted once the iframe has loaded the module and `mount(context)` has resolved.

## Permissions

An extension runs code on the user's computer with their permissions, at their own risk. Installing it is trusting it. The manifest limits what it can use through OpenWaggle, and the package card lists each of these under **What it declares**, for information only:

| Permission | Declared by | What it allows |
| --- | --- | --- |
| Visual modules | `federated-module` entries | Run in OpenWaggle's contribution containers |
| Code in the app window | `trusted.renderer` | `trusted-renderer` entries. They still mount in the sandboxed extension frame |
| Code in the main process | `trusted.main` | Code that runs in the main process when the extension loads |
| Network access | `network.origins` | External origins the package may reach. Origins not declared are refused |
| Links to other apps | `openUrlSchemes` | Memory note links that open in another app, each kind once the user allows it. See [Note links](#note-links) |
| Build script | `install.source: "local-build"` and `build.command` | Runs local code at build time. OpenWaggle runs it when it finds the extension and after its sources change |
| Runtime requirements | `runtimeRequirements` | Programs the package needs. A missing one keeps the extension from running until it is installed |
| SDK capabilities | `capabilities` | The capabilities, methods, and scopes above |
| Session resources | `openwaggle.resources` | Listing and publishing credential-free HTTPS links and images in `session` scope. Never exposes stored bytes or private locators |

Editing the manifest, source files, built files, or build plan changes the package's content hash. OpenWaggle runs the changed package with no question, after building it if it needs a build.

How OpenWaggle enforces them in version 1:

- Frame-mounted visual contributions run in a sandboxed iframe, with a CSP that limits network `connect-src` to `network.origins`.
- Main-process code gets only the public SDK. While the module activates and cleans up, and in the callbacks it registers, OpenWaggle guards direct `fetch`, `node:http`, `node:https`, `electron.net`, raw `node:net`, raw `node:tls`, UDP sockets, direct DNS lookups, `node:http2`, `WebSocket`, child processes, cluster forks, and worker threads, however the module imports them. It allows only the exact HTTPS origins in `network.origins`. The guard does not follow redirects, and a target it cannot resolve fails. It rejects custom fetch agents, dispatchers and proxies, custom Node HTTP agents, connection factories, and DNS lookup functions, Unix socket paths, raw sockets, and ways out of the process or isolate.
- A `trusted.main` module runs in OpenWaggle's main process and in the Session Host. It can use `node:fs` to read, list, stat and watch paths outside its package. OpenWaggle does not guard the file system. It guards only network access, DNS lookups, child processes and worker threads, and on Bun its scheduled jobs.
- The guard runs in the same process as the extension, so it is not a sandbox. Install a package only if you trust its code. Code can still reach the network through native code (a native addon). It can also change a shared object so that OpenWaggle's own code makes a request later. The guard does not stop the module from listening for incoming connections.
- `trusted.renderer` code mounts in a frame. Importing it straight into the app's renderer is not supported, so it uses the SDK and mount context like any other contribution.

## Note links

A Memory provider's note can carry an `openUrl`, which **Open where it is kept** opens. An `https:` link opens in the user's browser and needs no declaration. For a link to another app, list its scheme, without the colon, in `openUrlSchemes`:

```json
"openUrlSchemes": ["obsidian"]
```

With that, a note whose `openUrl` is `obsidian://open?vault=Work&file=Plans` keeps its link. The first time the user opens a link of a declared kind, OpenWaggle asks whether the extension may open any link of that kind in other apps. The answer is kept for that extension package and scheme, outside the extension, and the user can take it back in the extension's details. A project's package and a global package with the same `id` each get their own answer. Uninstalling or removing the package forgets its answers. A link of a kind the manifest does not declare is dropped, and the note shows no button.

Only these schemes open. OpenWaggle reviews each one: a note or knowledge app whose links open or change a note. Some of these links change a note rather than only open it, such as Obsidian's `new` or Bear's `add-text` and `trash`. That is why the user allows each kind once, for any link of that kind from that extension.

| Scheme | App |
| --- | --- |
| `obsidian` | Obsidian |
| `logseq` | Logseq |
| `zotero` | Zotero |
| `notion` | Notion |
| `bear` | Bear |
| `x-devonthink-item` | DEVONthink. The scheme only opens one record |
| `joplin` | Joplin. Its links only open a note, a notebook or a tag |

To ask for another app, open an issue or a pull request that adds it to the list in the SDK. A scheme that is not on the list is ignored: the manifest stays valid, OpenWaggle shows a warning that names the scheme, and the extension's details show `ignored: <scheme>`. `validateExtensionManifest` returns the same warning in `warnings`. Because of this, a change to the list never stops an installed extension from loading.

OpenWaggle also refuses these schemes, whatever the list says, and ignores them the same way:

| Scheme | Why |
| --- | --- |
| `https` | Opens without a declaration |
| `http` | Note links use `https` |
| `file`, `javascript`, `data`, `vbscript`, `blob`, `filesystem` | Read local files or run code |
| `about`, `devtools`, `view-source`, and any scheme starting with `chrome` | The browser's own pages |
| `search-ms`, and any scheme starting with `ms-`, `microsoft`, `x-apple` or `itms` | Start a system tool, a setting or a store |
| Any scheme starting with `openwaggle` | OpenWaggle's own |

A link opens only in the form the URL standard gives it. `OBSIDIAN://open?vault=Work` opens as `obsidian://open?vault=Work`. OpenWaggle drops a link instead of repairing it when it holds a control character, a space, a tab or a line break anywhere, when it carries a user name or password (`https://user:pw@…`), or when it is longer than 4,096 characters.

Each part of OpenWaggle checks what it can see:

| Where | What it checks |
| --- | --- |
| Session Host, when it lists notes | The link's form, the refusals, the list, and the manifest's `openUrlSchemes`. A link that fails is dropped |
| Session Host, when the user opens a note | All of the above again on the note's current link, then the user's answer. A question carries a one-time answer for that note, extension and scheme. If, by the time the user answers, the note's link has another scheme or belongs to another extension, OpenWaggle saves nothing and asks again. A new link with the same scheme from the same extension opens, since the answer covers any link of that kind |
| The app window, before it opens the link | The link's form, the refusals and the list. It never sees the manifest or the answers, so it relies on the Session Host for those |

The one-time answer proves that the Session Host asked about that note, extension and scheme, and that the note's link still had that scheme and extension when the user answered. It does not prove that a person clicked **Allow**. Code running in OpenWaggle's own app page can call every action the app itself can, so it is trusted like the app, as is a `trusted.main` module, which runs inside OpenWaggle. Extension frames, inline visualizations and MCP Apps load in frames with their own origins and cannot reach those actions. They can neither ask the question nor answer it.

## Docs topics

Each entry in `docs.topics` has:

| Field | Required | What it does |
| --- | --- | --- |
| `id` | Yes | Topic id inside the package |
| `title` | Yes | Topic title |
| `path` | Yes | The Markdown file, relative to the package folder |
| `description` | No | Short description |
| `aliases` | No | Other names readers search for |
| `keywords` | No | Search keywords |

## Docs lookup

`openWaggle.docs.discover` and `openWaggle.docs.resolveTopic` return a topic's details, not its content. The `openwaggle_docs` tool's `list` and `search` actions return the same details, and its `read` action returns the topic's Markdown. A first-party topic looks like this:

```typescript
{
  topic: 'openwaggle:extending/openwaggle-extensions',
  source: 'openwaggle',
  group: 'OpenWaggle Docs',
  title: 'Build an extension',
  path: '/path/to/openwaggle/docs/extending/openwaggle-extensions.md',
  bundlePath: 'topics/openwaggle/extending/openwaggle-extensions.md',
  sourcePath: 'website/src/content/docs/extending/openwaggle-extensions.md',
  aliases: ['tool renderers', 'transcript cards'],
  keywords: ['ctx.ui.confirm', 'Pi tools', 'custom interaction'],
  contentHash: 'sha256...'
}
```

First-party topics are a fixed, typed set, so generated indexes and SDK calls can be checked. An extension topic sits in the extension's namespace, carries where it came from, and cannot replace an OpenWaggle or Pi topic:

```typescript
{
  topic: 'extension:openwaggle-github-issues-overview/configuration',
  localTopic: 'configuration',
  provenance: {
    extensionId: 'openwaggle-github-issues-overview',
    trust: 'trusted',
    lifecycle: 'enabled'
  }
}
```

The docs index lists extension topics whatever their lifecycle state. The `openwaggle_docs` tool includes only the docs of extensions that run for the session's project. An extension that is off, off for that project, not valid, not compatible with this SDK, not built, or failed to load is left out. The tool reads a file only while it is still inside the package and matches the hash recorded at discovery.

## What needs an OpenWaggle update

You can ship these without an OpenWaggle update:

- New or changed contributions in existing families.
- New or updated `federated-module` entries that still export `mount(context)`.
- Assets, CSS, package docs, and built files declared in the manifest.
- Pi tools, custom messages, resource folders, and runtime behavior that Pi supports and the package declares.
- More use of SDK capabilities, methods, and scopes the installed SDK already has.
- Package storage keys and package configuration.
- UI code that uses the existing optional SDK, theme, and UI helpers and still mounts through `mount(context)`.
- Added or removed network origins, local build commands, or runtime requirements. They apply with the update, with no question.

These need an OpenWaggle update:

- A new contribution family, or a new surface or container in the app.
- A visual runtime other than `federated-module`.
- An execution placement other than the supported ones.
- A new SDK capability, method, scope, data shape, action, or settings schema.
- A new shared SDK, theme, or UI helper that OpenWaggle must supply instead of the extension bundling it.
- A new fallback renderer for a standard question kind.
- A new Pi question type that OpenWaggle must understand in the desktop app.
- Changes to which folders OpenWaggle searches for packages, how the content hash is calculated, network origin enforcement, CSP or protocol behavior, or when local builds run.
- A change to how the packaged app is distributed, such as shipping a first-party extension, or changing how the installed OpenWaggle and Pi docs are generated.

If the installed app reports `sdk.openwaggle` as incompatible, changing the extension's code cannot fix it. Target the installed SDK range, or update OpenWaggle.
