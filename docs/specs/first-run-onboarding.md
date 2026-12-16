# First-run dialog

Status: shipped in the soft-launch build (December 2026). Launch roadmap item "First-run Welcome checklist"; the maintainer approved the work, and chose the dialog over a card on the Welcome screen because onboarding happens once and should not sit where the chat is. The Models and Bring your setup pages, Pi's own default model and the models turned on outside the dialog were added in the same PR, after QA found that skipping the dialog left no model on; the maintainer chose them from an interactive prototype of the options.

## Goal

A stranger gets from first launch to a first agent reply in under 10 minutes, and in under 2 minutes with a key or subscription they already have. Before this, a new install opened on an empty new-chat screen. The person had to find Settings › Connections, paste a key, turn on a model and open a folder with nothing pointing the way.

## What the person sees

On a new profile, a modal dialog titled **Welcome to OpenWaggle** opens over the Welcome screen (`FirstRunDialog.tsx`, built on `ModalDialog`, the native `<dialog>`). It has five pages, a step bar naming them, and a footer with **Skip for now**, **Back** and **Next** (**Import N and continue** on Bring your setup when something is checked, **Send prompt** on the last page). **Next** stays disabled, with the reason beside it, until the page is done. Once the window's first provider catalog read has ended, the dialog opens on **Connect** while no provider is connected and on **Models** otherwise (a key Pi found on the machine connects one), then moves only when the person presses **Next** or **Back**, so connecting a provider never jumps past its page.

1. **Connect a model provider.** Done once a provider is connected; the page then says "Connected: PROVIDERS. Next, choose which of their models to use." It offers, in this order:
   - **Found on this computer**: a local Ollama server, when one answers on `127.0.0.1:11434` and Pi lists no `ollama` provider yet, with **Connect Ollama**. A credential Pi already finds on the machine (an environment variable, Pi's own `auth.json` or `models.json`, a sign-in made with the `pi` CLI) needs no click: the provider is connected when the catalog loads.
   - **Sign in with a subscription you already have**: the OAuth providers Pi reports, Anthropic, OpenAI Codex (ChatGPT) and GitHub Copilot first, at most three, each the same row and flow as Settings › Connections (manual code, choices, errors).
   - **Or use an API key**: up to four API-key providers that have a key page (Anthropic, OpenAI, Google, OpenRouter first), each with **Get a key** and **Paste key**. Pi's catalog has no key page, so the Host's provider service adds one for the providers whose page it knows (`pi-provider-key-pages.ts`: Anthropic, OpenAI, Google, OpenRouter, Groq, DeepSeek, Mistral, xAI); Settings' key editor shows the same link. **Paste key** opens Settings' key editor, which saves the key through the Session Host.
   - **Show all N providers**: every provider Pi reports, searchable by name or id, grouped as **Sign in with a subscription**, **Use an API key** (a provider that supports both is in both, as in Settings) and **Needs more than a key** (a provider Pi offers neither for), whose **Set up in Settings** link opens Settings › Connections (empty with Pi's current catalog: Amazon Bedrock and the other cloud providers take a key, with Settings' key editor). The lists come from Pi's catalog, so a provider Pi adds shows up with no change here; only the suggested order and the key pages are OpenWaggle's.
2. **Choose your models.** Every connected provider, most likely first (a subscription sign-in, then a saved key, then a key Pi found), with its models: the enabled ones first, then Pi's default (tagged **Pi default**), then the rest in Pi's order (the order is fixed when the list appears, so a row never moves under the pointer), six before **Show all N models**, and one search over all of them. Each checkbox turns a model on or off in the composer's model menu at once (`setEnabledModels`, the same setting as Settings › Connections). A checked model has a **Default** radio: the model new Sessions start on (`settings.selectedModel`, ADR 0074), saved when picked. Until the person picks one, the page shows the saved default when it is on and can run, otherwise the first enabled model of the most likely provider, and **Next** saves that one, so a sign-in made here outranks a key found in the environment. **Next** waits until every connected provider has at least one model on ("Pick at least one PROVIDER model"). How a provider starts is under [Models that turn on by themselves](#models-that-turn-on-by-themselves).
3. **Bring your setup.** What the person already set up in other tools, each item checked until unchecked, and imported by **Import N and continue**:
   - **MCP servers** from the files of the coding tools Settings › MCP imports from (Codex, Cursor, Windsurf, OpenCode, Claude Desktop, VS Code, Zed and Anthropic's CLI), through the same preview and import as Settings › MCP (`mcp:preview-imports`, `mcp:apply-imports`): servers not imported yet, or whose name is taken (renamed), into OpenWaggle's global file so they work in every project. The page says that a server runs its command on this computer.
   - **Agent definitions** found in other tools' folders, translated to OpenWaggle's format (see [Agent definitions from other tools](#agent-definitions-from-other-tools)).
   - **When an agent wants to take a protected action**: **Ask for Approval** (a new install's default; the agent asks first, for example before a project action or an MCP tool) or **YOLO (Full Access)** (those actions run without asking), saved at once as the default approval mode (`defaultAuthorizationMode`, ADR 0023). Because this choice lives here, the page shows even when nothing was found ("Nothing to bring: …").

   A failed import keeps the page open with the reason; the person can uncheck what failed or skip.
4. **Choose a project.** **Open a folder…** (the usual folder dialog), **Try the sample project**, or a recent folder when there is one. The choice is the window's project, as from the Welcome screen's picker.
5. **Send your first prompt.** Three suggested prompts for the chosen project, the first selected: the sample project's first asks for a tour and the fix of its bug, a folder's first asks for a short tour. None needs a command or a network beyond the model. The line under them names the project and the default model. Below them, when the app still asks it, is the optional "How did you hear about OpenWaggle?" question. **Send prompt** sends the selected prompt as a new Session's first message, through the same path as a failed turn's Retry (`sendStarterPrompt`, which reports a failure in a toast), and closes the dialog.

## Models that turn on by themselves

A provider starts with its **starting models** (`startingModels` in `first-run-model.ts`): all of its runnable, non-virtual models when it has 5 or fewer (Ollama, xAI, DeepSeek), otherwise Pi's own default model for it, otherwise none, and the person picks one on the Models page. Pi's default is the model the `pi` CLI starts on after a sign-in (`defaultModelPerProvider` in Pi's model resolver, for example `claude-opus-5-5` for Anthropic and `gpt-6.2-sol` for OpenAI in Pi 1.7.0). Pi does not export that table, and OpenWaggle keeps no copy: the Host asks Pi through its public `createAgentSession`, which uses the table when a Session starts with no model and no saved default (`pi-default-models.ts`). Each signed-in provider is asked alone, in an in-memory Session that never runs, with a runtime that reports only that provider's models as runnable, no saved settings, no extensions and no files written; a provider Pi has no default for gets its first model, so it is asked again with the models reversed and only an answer both agree on counts; a provider with one model is not asked, since its only model is the answer either way (it starts whole as a small catalog). Answers are kept for the life of the Host per provider and model list. The provider catalog carries the answer as `defaultModelId` (`providers:get-models`). `pi-default-models.unit.test.ts` pins Pi 1.7.0's answers, so a Pi upgrade that changes them fails a test rather than turning on another model.

Two places turn starting models on, each once per provider (`autoEnabledProviders` in the first-run store, counted only once the settings write succeeded, so a failed write is tried again in the next window and a model the person turns off later is never turned back on):

- **Anywhere, when no enabled model can run** (`useAutomaticModels`, mounted at the app root of the main window, never in a pop-out): the starting models of the most likely connected provider. This covers the paths the dialog never sees: skipping it and then connecting in Settings › Connections, a key Pi finds in the environment, a sign-in with the `pi` CLI. Before this, those paths left no model on and the composer refused to send ("Select a model in Settings before sending.").
- **The dialog**, for every connected provider with no enabled model, so a provider connected next to a key Pi found also gets its default.

Neither writes the Default model; the Models page's **Next** does, as described above.

## Agent definitions from other tools

The page asks the Host for `agent-definitions:discover-imports` (a Host UI channel of Local Session revision 37, read-only, refused while the Host drains because it loads Pi). With no project it reads only the user folders of the tools the importer knows (`agent-definition-import-roots.ts`: Anthropic's CLI, Codex, Cursor, Gemini CLI, GitHub Copilot, OpenCode), at most 200 files, 1,000 entries per folder, depth 3 and 1 MiB per file, following a link only to a file in the same folder. The answer is one import plan per file, from the existing importer (`agent-definition-importer.ts`, ADR 0030), plus per-file errors and a `truncated` flag. The translation:

- **Model**: a tool's alias (`sonnet`, `opus`, `haiku`) or bare id resolves through Pi's own `resolveCliModel`, behind the `AgentDefinitionModelResolver` port, preferring the tool's own provider where the person is signed in; `inherit` leaves the model out, so the Session's model is used; a model Pi cannot resolve is left out and reported.
- **Tools**: each tool's names translate to OpenWaggle's (`Read`→`read`, `Glob`→`find`, `WebFetch`→`fetch_content`, `Task`→`hive`, and so on), and the result never grows: an entry that cannot be translated, a deny list or a read-only mode makes the list narrower and marks the field `incompatible`. Skills, MCP servers and hooks are left out, so an imported role keeps the caller's.
- **Needs review**: a plan carries `needsReview` and one sentence per reason (`reviewReasons`) when it is blocked, would replace a definition, or a field was dropped or translated only approximately (a presentation-only field such as `color` never counts).

The page offers the plans that are ready and install a new definition. One that needs review starts unchecked and shows its reasons, a deviation from "found items start checked" so that an agent which lost a limit in translation is installed only after the person read why. **Import N and continue** sends `agent-definitions:manage` `import-apply` for each checked plan with `targetScope: 'user'` and no project, and the plan's source digest, so a file changed since it was found fails alone. Imported agents work in every project and are edited in Settings › Agents.

## When it opens and closes

The dialog's code is a lazy chunk: a small eager gate (`FirstRunOnboarding`, with `useFirstRunVisible`) in the Welcome screen loads it only while the first run lasts, so an existing profile's launch carries none of it. It opens:

- Never before the Session catalog has been read (`sessionCatalogLoaded`), so an existing profile never sees it flash.
- Only while the profile has no Session, active or archived, and never in a Session pop-out.
- Only while the persisted `useFirstRunStore` (`localStorage` key `openwaggle:first-run:v1`, per profile) says `open`.

**Skip for now**, Close, Escape, a link to Settings and **Send prompt** set it to `done`, and so does the Welcome screen seeing a Session, however it was started. A `done` profile never sees the dialog again, even if every Session is deleted later, and nothing reopens it: everything in it is also in Settings. (A profile whose only Sessions were made and deleted while the Welcome screen never showed still counts as new.) An upgraded install with Sessions therefore never sees it. Skipping it skips the whole onboarding, the heard-from question included; the Welcome screen behind it carries no onboarding card.

## The sample project

`first-run:prepare-sample-project` writes a tiny, dependency-free project to `<userData>/sample-projects/openwaggle-sample` and returns the folder, which the window opens like any folder (`setProjectPath`). Its text is bundled in the app (`sample-project-files.ts`), so it needs no network: a README, an AGENTS.md, a `package.json` whose test script is `node --test`, `src/cart.js` with one bug (the total ignores quantities) and `test/cart.test.js` that shows it. A file that already exists is never overwritten, so opening the sample again keeps the agent's changes; a deleted file is restored. It is not a Git repository, and nothing in it runs on its own.

## Connecting Ollama

`first-run:detect-ollama` asks `http://127.0.0.1:11434/api/tags` with a 1.5 s timeout and returns the names of the pulled models that can chat (a model whose reported capabilities lack `completion`, such as an embedding model, is left out); anything else means "not running". `first-run:connect-ollama` takes no arguments: it probes Ollama again and adds the chat models Ollama reports (the window sends no names) as an `ollama` provider to Pi's `models.json` in Pi's agent directory (`PI_CODING_AGENT_DIR`, else `~/.pi/agent`), exactly as Pi's models guide documents it (`openai-completions` at `http://127.0.0.1:11434/v1`, placeholder key `ollama`, one entry per pulled model). It writes beside the real file (through a symlinked `models.json`, keeping the link), with the file's own permissions (owner-only for a new file, since `models.json` can hold literal keys), and renames it over, removing the temporary file on failure. It only extends the file: an existing `ollama` provider is left as it is (`already-configured`), and a file that is not a JSON object, or whose `providers` is not an object, is never rewritten (`failed`, with the file's path, shown in the dialog). The provider catalog sees the change through the file's stamp, and the window reads the catalog again.

The three channels act on the computer where the work lives, so the Session Host answers them (ADR 0079): the window relays each with `hostHandle` (`first-run-handler.ts`), and `host-ui-first-run-dispatcher.ts` routes them to the `FirstRunSetup` port, whose adapter finds Pi's agent directory with Pi's own `getAgentDir`. They are Host UI channels of Local Session revision 37 (`HOST_UI_REVISION_37_REQUIRED_CHANNELS`, capability `host-ui:first-run-v1`), since beta.55 shipped revision 36 without them, and take no arguments. The probe only reads and stays answered while the Host drains for an update.

## Usage statistics

No new event, field or observation. The dialog goes through the paths that already record the onboarding steps of `install.onboarding` ([campaign measurement](usage-statistics-campaign-measurement.md), [fields](usage-statistics-fields.md#onboarding-flags)):

| Dialog action | Observation | Onboarding field |
| --- | --- | --- |
| Subscription sign-in completes | `provider-connected` (Host, as in Settings) | `provider_within_first_day` |
| API key saved | `provider-connected` (Host, as in Settings) | `provider_within_first_day` |
| **Connect Ollama** adds Ollama to `models.json` | `provider-connected` (Host, as for sign-in) | `provider_within_first_day` |
| A key Pi found on the machine | none: nothing was connected; counted once a Run happens | `provider_within_first_day` (implied by `run_within_first_day`) |
| A model turned on automatically, a model or Default changed on the Models page | none | none |
| MCP servers or agent definitions imported, the approval mode chosen | none | none |
| **Open a folder…**, a recent folder or **Try the sample project** | `project-opened` (the settings write) | `project_within_first_day` |
| **Send prompt** and the Run | the Run's own observations | `run_within_first_day` |
| A heard-from choice | saved as the dialog closes, as the card saved it | `heard_from` |
| **Skip for now**, Close, Escape | none | none |

Opening the sample project counts as opening a project, because it is one. The heard-from question keeps its rules: it shows only while usage statistics are on and the install's `install.onboarding` is unsent. The choice is held while the dialog is open, so it can be changed, and saved once when the dialog closes, by **Send prompt**, by skipping or by a link to Settings; "Prefer not to say" and no choice send nothing.

## Tests

- `src/renderer/src/features/chat/components/__tests__/WelcomeScreen.first-run.component.test.tsx`: the provider page's order, **Show all** and its search, the Settings link, sign-in, Pi's default turned on once and the page the dialog opens on, a failed write, Ollama connect and its failures, and the Session catalog gate.
- `WelcomeScreen.first-run-models.component.test.tsx` (same folder): the Models page with Pi 1.7.0's real Anthropic catalog (Pi's default only, **Show all**, search), turning models on and off, the Default radio, a sign-in made in the dialog winning the default over a key found in the environment, a big catalog with no Pi default waiting for a pick.
- `WelcomeScreen.first-run-setup.component.test.tsx` (same folder): Bring your setup's import of the checked servers into the global file, a failed import, agent definitions imported into the user scope with one that needs review left unchecked, and the approval mode with nothing found.
- `src/main/agents/__tests__/agent-definition-import-{discovery,translation}.unit.test.ts`, `src/main/adapters/pi/__tests__/agent-definition-model-resolver.unit.test.ts`, `src/main/application/__tests__/host-ui-agent-definition-discovery.unit.test.ts`: the folders scanned and their limits, the model and tool translation, and the channel.
- `WelcomeScreen.first-run-pages.component.test.tsx` (same folder): the sample project and its prompts, **Send prompt**, the heard-from choice saved on close, and closing for good.
- `src/renderer/src/features/onboarding/hooks/__tests__/useAutomaticModels.component.test.tsx`: skipping the dialog and connecting later turns on Pi's default; never twice; never while a model can run; not before the catalog or in a pop-out; a failed write.
- `src/renderer/src/features/onboarding/components/__tests__/FirstRunHeardFrom.component.test.tsx`: the heard-from choices and when the app asks.
- `src/renderer/src/features/onboarding/lib/__tests__/`: starting models (Pi's default, a small catalog, none), the automatic choice, the shown default, provider preference, the sample project's path and prompts.
- `src/main/adapters/pi/__tests__/pi-default-models.unit.test.ts` and `pi-provider-catalog-snapshot.unit.test.ts`: Pi 1.7.0's default per provider, no default for a provider Pi has none for (Ollama), and only signed-in providers asked.
- `src/main/adapters/first-run/__tests__/`, `src/main/adapters/pi/__tests__/pi-models-config-ollama.unit.test.ts`: the probe, the `models.json` write and its refusals, permissions and links, and the sample files.
- `src/main/application/__tests__/host-ui-first-run-dispatcher.unit.test.ts`: the channels take no arguments, Connect probes again, and only an added Ollama records `provider-connected`; `local-session-first-run-revision.unit.test.ts` pins revision 37 and the drain decisions.

## Not in this change

- Pi's per-provider default model (`defaultModelPerProvider`) is read through `createAgentSession` because Pi does not export it; an export upstream would replace the probe with a lookup.
- Pi's catalog has no key page per provider; a field for it upstream would give every provider a **Get a key** link.
- "Split this across 3 Workers" after the first reply, and the first-session line naming AGENTS.md, skills and MCP servers, are later roadmap items.
