# First-run dialog

Status: shipped in the soft-launch build (December 2026). Launch roadmap item "First-run Welcome checklist"; the maintainer approved the work, and chose the dialog over a card on the Welcome screen because onboarding happens once and should not sit where the chat is.

## Goal

A stranger gets from first launch to a first agent reply in under 10 minutes, and in under 2 minutes with a key or subscription they already have. Before this, a new install opened on an empty new-chat screen. The person had to find Settings › Connections, paste a key, turn on a model and open a folder with nothing pointing the way.

## What the person sees

On a new profile, a modal dialog titled **Welcome to OpenWaggle** opens over the Welcome screen (`FirstRunDialog.tsx`, built on `ModalDialog`, the native `<dialog>`). It has three pages, a step bar naming them, and a footer with **Skip for now**, **Back** and **Next** (**Send prompt** on the last page). **Next** stays disabled, with the reason beside it, until the page is done. The dialog opens on the first page not yet done: once the window's first provider catalog read has ended and any model the dialog enables has been written, it settles on that page and then moves only when the person presses **Next** or **Back**, so connecting a provider never jumps past the confirmation.

1. **Connect a model provider.** Done once an enabled model can run (Pi reports it available); the page then says "Connected: PROVIDER. New sessions use MODEL". It offers, in this order:
   - **Found on this computer**: a local Ollama server, when one answers on `127.0.0.1:11434` and Pi lists no `ollama` provider yet, with **Connect Ollama**. A credential Pi already finds on the machine (an environment variable, Pi's own `auth.json` or `models.json`, a sign-in made with the `pi` CLI) needs no click: the provider is connected when the catalog loads.
   - **Sign in with a subscription you already have**: the OAuth providers Pi reports, Anthropic, OpenAI Codex (ChatGPT) and GitHub Copilot first, at most three, each the same row and flow as Settings › Connections (manual code, choices, errors).
   - **Or use an API key**: up to four API-key providers that have a key page (Anthropic, OpenAI, Google, OpenRouter first), each with **Get a key** and **Paste key**. Pi's catalog has no key page, so the Host's provider service adds one for the providers whose page it knows (`pi-provider-key-pages.ts`: Anthropic, OpenAI, Google, OpenRouter, Groq, DeepSeek, Mistral, xAI); Settings' key editor shows the same link. **Paste key** opens Settings' key editor, which saves the key through the Session Host.
   - **Show all N providers**: every provider Pi reports, searchable by name or id, grouped as **Sign in with a subscription**, **Use an API key** (a provider that supports both is in both, as in Settings) and **Needs more than a key** (a provider Pi offers neither for), whose **Set up in Settings** link opens Settings › Connections (empty with Pi's current catalog: Amazon Bedrock and the other cloud providers take a key, with Settings' key editor). The lists come from Pi's catalog, so a provider Pi adds shows up with no change here; only the suggested order and the key pages are OpenWaggle's.
2. **A model is enabled automatically.** While the dialog is open, when a provider is connected and no enabled model can run, it enables one model of the preferred connected provider (a subscription sign-in, then a saved key, then a key Pi found). It does this once per provider, counted only once the settings write succeeded (a failed write leaves the page saying no model is enabled, and is tried again the next time the dialog opens), so a model the person turns off later is never turned back on (the page then says none is enabled and links to Settings), and it never writes a Default model (ADR 0074): a new Session starts on the first enabled model. The model is the provider's available, non-virtual model that is not a small, embedding or preview tier and not a dated snapshot, newest name first (`first-run-model.ts`). The person changes it in the model picker.
3. **Choose a project.** **Open a folder…** (the usual folder dialog), **Try the sample project**, or a recent folder when there is one. The choice is the window's project, as from the Welcome screen's picker.
4. **Send your first prompt.** Three suggested prompts for the chosen project, the first selected: the sample project's first asks for a tour and the fix of its bug, a folder's first asks for a short tour. None needs a command or a network beyond the model. Below them, when the app still asks it, is the optional "How did you hear about OpenWaggle?" question. **Send prompt** sends the selected prompt as a new Session's first message, through the same path as a failed turn's Retry (`sendStarterPrompt`, which reports a failure in a toast), and closes the dialog.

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
| A model enabled automatically | none | none |
| **Open a folder…**, a recent folder or **Try the sample project** | `project-opened` (the settings write) | `project_within_first_day` |
| **Send prompt** and the Run | the Run's own observations | `run_within_first_day` |
| A heard-from choice | saved as the dialog closes, as the card saved it | `heard_from` |
| **Skip for now**, Close, Escape | none | none |

Opening the sample project counts as opening a project, because it is one. The heard-from question keeps its rules: it shows only while usage statistics are on and the install's `install.onboarding` is unsent. The choice is held while the dialog is open, so it can be changed, and saved once when the dialog closes, by **Send prompt**, by skipping or by a link to Settings; "Prefer not to say" and no choice send nothing.

## Tests

- `src/renderer/src/features/chat/components/__tests__/WelcomeScreen.first-run.component.test.tsx`: the provider page's order, **Show all** and its search, the Settings link, sign-in, the automatic model once and the page the dialog opens on, Ollama connect and its failures, and the Session catalog gate.
- `WelcomeScreen.first-run-pages.component.test.tsx` (same folder): the sample project and its prompts, **Send prompt**, the heard-from choice saved on close, and closing for good.
- `src/renderer/src/features/onboarding/components/__tests__/FirstRunHeardFrom.component.test.tsx`: the heard-from choices and when the app asks.
- `src/renderer/src/features/onboarding/lib/__tests__/`: model choice, provider preference, the sample project's path and prompts.
- `src/main/adapters/first-run/__tests__/`, `src/main/adapters/pi/__tests__/pi-models-config-ollama.unit.test.ts`: the probe, the `models.json` write and its refusals, permissions and links, and the sample files.
- `src/main/application/__tests__/host-ui-first-run-dispatcher.unit.test.ts`: the channels take no arguments, Connect probes again, and only an added Ollama records `provider-connected`; `local-session-first-run-revision.unit.test.ts` pins revision 37 and the drain decisions.

## Not in this change

- Pi's own per-provider default model (`defaultModelPerProvider`) is not exported by `@earendil-works/pi-coding-agent`, so the automatic model is chosen by the rule above. Exporting it upstream would let the dialog use Pi's choice.
- Pi's catalog has no key page per provider; a field for it upstream would give every provider a **Get a key** link.
- "Split this across 3 Workers" after the first reply, and the first-session line naming AGENTS.md, skills and MCP servers, are later roadmap items.
