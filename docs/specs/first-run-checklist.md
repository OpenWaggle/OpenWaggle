# First-run checklist on the Welcome screen

Status: shipped in the soft-launch build (December 2026). Launch roadmap item "First-run Welcome checklist"; the maintainer approved the work.

## Goal

A stranger gets from first launch to a first agent reply in under 10 minutes, and in under 2 minutes with a key or subscription they already have. Before this, a new install opened on an empty new-chat screen. The person had to find Settings › Connections, paste a key, turn on a model and open a folder with nothing pointing the way.

## What the person sees

The Welcome screen (the new-chat and new-session screen, `WelcomeScreen.tsx`) shows a card titled **Get to your first reply** above the optional "How did you hear about OpenWaggle?" card. The composer stays below and works throughout, so the card never blocks anyone who knows what to do. **Hide** puts it away for good.

1. **Connect a model provider.** Done once an enabled model can run (Pi reports it available). While not done, it offers, in this order:
   - **Sign in with a subscription you already have**: the OAuth providers Pi reports, Anthropic, OpenAI Codex (ChatGPT) and GitHub Copilot first, at most three, each the same row and flow as Settings › Connections (manual code, choices, errors).
   - **Found on this computer**: a local Ollama server, when one answers on `127.0.0.1:11434`, with **Connect Ollama**.
   - **Or use an API key**: up to four API-key providers that have a key page (Anthropic, OpenAI, Google, OpenRouter first), each with **Get a key** and **Paste key**. Pi's catalog has no key page, so the Host's provider service adds one for the providers whose page it knows (`pi-provider-key-pages.ts`: Anthropic, OpenAI, Google, OpenRouter, Groq, DeepSeek, Mistral, xAI); Settings' key editor shows the same link. **Paste key** opens Settings' key editor, which saves the key through the Session Host.
   - A link to Settings › Connections for every other provider.

   A credential Pi already finds on the machine (an environment variable, Pi's own `auth.json` or `models.json`, a sign-in made with the `pi` CLI) needs no click: the provider is connected when the catalog loads.
2. **A model is enabled automatically.** While the card shows, when a provider is connected and no enabled model can run, the card enables one model of the preferred connected provider (a subscription sign-in, then a saved key, then a key Pi found) and the step reads "Using MODEL from PROVIDER". It does this once per provider, counted only once the settings write succeeded (a failed write is tried again the next time the screen shows), so a model the person turns off later is never turned back on, and it never writes a Default model (ADR 0074): a new Session starts on the first enabled model. The model is the provider's available, non-virtual model that is not a small, embedding or preview tier and not a dated snapshot, newest name first (`first-run-model.ts`). The person changes it in the model picker.
3. **Choose where to work.** **Open a folder…** (the usual folder dialog) or **Try the sample project**. The step can be skipped: a chat needs no folder (ADR 0076).
4. **Send your first prompt.** One suggested prompt, sent with **Send this prompt** as a new Session's first message, through the same path as a failed turn's Retry (`sendStarterPrompt`). Disabled until a model can run. The prompt fits the workspace: the sample project asks for a tour and the fix of its bug, a folder asks for a short tour, a chat asks what the agent can help with. None needs a command or a network beyond the model.

## When it shows

The card's code is a lazy chunk: a small eager gate (`useFirstRunVisible`) loads it only while the first run lasts, so an existing profile's launch carries none of it. `useFirstRunVisible` and the persisted `useFirstRunStore` (`localStorage` key `openwaggle:first-run:v1`, per profile, kept in memory only in a pop-out window):

- Never before the Session catalog has been read (`sessionCatalogLoaded`), so an existing profile never sees it flash.
- Only while the profile has no Session, active or archived.
- Once the Welcome screen sees a Session, however it was started, or the person chose **Hide**, the status becomes `done` and the card never returns, even if every Session is deleted later. (A profile whose only Sessions were made and deleted while the Welcome screen never showed still counts as new.)

An upgraded install with Sessions therefore never sees it. A new profile with keys in its environment sees steps 1 and 2 done and goes straight to a folder or the sample and the prompt.

## The sample project

`first-run:prepare-sample-project` writes a tiny, dependency-free project to `<userData>/sample-projects/openwaggle-sample` and returns the folder, which the window opens like any folder (`setProjectPath`). Its text is bundled in the app (`sample-project-files.ts`), so it needs no network: a README, an AGENTS.md, a `package.json` whose test script is `node --test`, `src/cart.js` with one bug (the total ignores quantities) and `test/cart.test.js` that shows it. A file that already exists is never overwritten, so opening the sample again keeps the agent's changes; a deleted file is restored. It is not a Git repository, and nothing in it runs on its own.

## Connecting Ollama

`first-run:detect-ollama` asks `http://127.0.0.1:11434/api/tags` with a 1.5 s timeout and returns the names of the pulled models that can chat (a model whose reported capabilities lack `completion`, such as an embedding model, is left out); anything else means "not running". `first-run:connect-ollama` takes no arguments: it probes Ollama again and adds the chat models Ollama reports (the window sends no names) as an `ollama` provider to Pi's `models.json` in Pi's agent directory (`PI_CODING_AGENT_DIR`, else `~/.pi/agent`), exactly as Pi's models guide documents it (`openai-completions` at `http://127.0.0.1:11434/v1`, placeholder key `ollama`, one entry per pulled model). It writes beside the real file (through a symlinked `models.json`, keeping the link), with the file's own permissions (owner-only for a new file, since `models.json` can hold literal keys), and renames it over, removing the temporary file on failure. It only extends the file: an existing `ollama` provider is left as it is (`already-configured`), and a file that is not a JSON object, or whose `providers` is not an object, is never rewritten (`failed`, with the file's path, shown in the card). The provider catalog sees the change through the file's stamp, and the window reads the catalog again.

The three channels act on the computer where the work lives, so the Session Host answers them (ADR 0079): the window relays each with `hostHandle` (`first-run-handler.ts`), and `host-ui-first-run-dispatcher.ts` routes them to the `FirstRunSetup` port, whose adapter finds Pi's agent directory with Pi's own `getAgentDir`. They are Host UI channels of Local Session revision 36 (`HOST_UI_REVISION_36_FIRST_RUN_CHANNELS`) and take no arguments. The probe only reads and stays answered while the Host drains for an update.

## Usage statistics

No new event, field or observation. The checklist goes through the paths that already record the onboarding steps of `install.onboarding` ([campaign measurement](usage-statistics-campaign-measurement.md), [fields](usage-statistics-fields.md#onboarding-flags)):

| Checklist action | Observation | Onboarding field |
| --- | --- | --- |
| Subscription sign-in completes | `provider-connected` (Host, as in Settings) | `provider_within_first_day` |
| API key saved | `provider-connected` (Host, as in Settings) | `provider_within_first_day` |
| **Connect Ollama** adds Ollama to `models.json` | `provider-connected` (Host, as for sign-in) | `provider_within_first_day` |
| A key Pi found on the machine | none: nothing was connected; counted once a Run happens | `provider_within_first_day` (implied by `run_within_first_day`) |
| A model enabled automatically | none | none |
| **Open a folder…** or **Try the sample project** | `project-opened` (the settings write) | `project_within_first_day` |
| **Send this prompt** and the Run | the Run's own observations | `run_within_first_day` |
| **Hide** | none | none |

Opening the sample project counts as opening a project, because it is one. `heard_from` is unchanged: the card shows below the checklist under its own rules, and either can be answered or hidden without the other.

## Tests

- `src/renderer/src/features/chat/components/__tests__/WelcomeScreen.first-run.component.test.tsx`: order of the offers beside the heard-from card, sign-in, automatic model once, Ollama connect and its failure, the sample project and its prompt, Hide, and the Session catalog gate.
- `src/renderer/src/features/onboarding/lib/__tests__/`: model choice, provider preference, the prompt for each workspace.
- `src/main/adapters/first-run/__tests__/`, `src/main/adapters/pi/__tests__/pi-models-config-ollama.unit.test.ts`: the probe, the `models.json` write and its refusals, permissions and links, and the sample files.
- `src/main/application/__tests__/host-ui-first-run-dispatcher.unit.test.ts`: the channels take no arguments, Connect probes again, and only an added Ollama records `provider-connected`; `local-session-first-run-revision.unit.test.ts` pins revision 36 and the drain decisions.

## Not in this change

- Pi's own per-provider default model (`defaultModelPerProvider`) is not exported by `@earendil-works/pi-coding-agent`, so the automatic model is chosen by the rule above. Exporting it upstream would let the checklist use Pi's choice.
- "Split this across 3 Workers" after the first reply, and the first-session line naming AGENTS.md, skills and MCP servers, are later roadmap items.
