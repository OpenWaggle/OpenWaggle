---
status: proposed
---

# Web search is OpenWaggle's own fork of pi-web-access, on by default

Pi has no web search, and `pi-ai` does not pass a provider's hosted search through. An agent in OpenWaggle could `curl` a page it already knew but could not look anything up, which a general assistant in a **Chat** needs on its first day. OpenWaggle forks [`nicobailon/pi-web-access`](https://github.com/nicobailon/pi-web-access) whole into a repository it owns and ships the fork inside the app. **Web search** is on in every Chat and every project Session unless the user turns it off, and all of its configuration is made in **Settings > Web search**.

The fork now runs in every Session with fixed settings: Automatic search, no keys, and everything below that is off by default left off (#577). Settings > Web search, keys and the fallback when a limit is reached are not built yet. This record stays `proposed` until they land.

## What ships

- **The whole package, in its own repository.** The fork keeps the upstream code and its MIT notice, which `THIRD_PARTY_NOTICES.md` reproduces. It cannot live under `packages/`, because OpenWaggle's lint and standards checks cover `packages/**` and the package is about 35,000 lines in 93 files written to other rules. It is [`OpenWaggle/web-access`](https://github.com/OpenWaggle/web-access): `main` follows upstream, and OpenWaggle's changes sit on the `openwaggle` branch as the package `@openwaggle/web-access`. The app pins one commit of that branch (docs/dependency-updates.md, "GitHub commit pins") and bundles its TypeScript source into the main bundle.
- **Automatic by default.** A search uses OpenAI's hosted search when the Session's model runs on a ChatGPT sign-in, and Exa's keyless endpoint otherwise. The user can pick one service, add keys, and set the order Automatic tries them in.
- **Settings only.** The page has the switch, the service and the keys. An Advanced section holds the order, a custom service, PDFs, hosted readers, GitHub cloning, video, browser sign-in for Gemini, and summaries. Keys go into OpenWaggle's secret store. A `web-search.json` written for the `pi` command is not read.
- **A limit never ends the answer.** When a service reaches its limit, the next one in the order is tried. With none left, the agent is told to search in the Browser preview and to say that it did.
- **The user is told where the question goes.** Each search sends the question text to a search service. The conversation names that service on the search line, and Settings and the user docs say the same.

## Considered Options

- **The Browser preview alone.** No new code, and it works: a background preview tab got results from DuckDuckGo, Bing and Brave with no robot check. It is slower, and every page read sends a screenshot. It stays as the last fallback.
- **Exa's keyless endpoint as a built-in MCP server.** No dependency and no key. A search past the free limit then fails, and there is nothing to configure.
- **Upstream at a pinned version.** Nothing to maintain until a version bump. Rejected because the maintainer wants OpenWaggle to own the code it ships with full access to the computer, and wants every setting to be reachable from the app, where upstream reads one hand-edited file.
- **A trimmed fork**, about 9,000 lines for search and page reading. Every upstream fix would then be ported by hand.
- **The provider's own search**, which the agents T3 Code runs, such as Codex, get from their model provider. Pi would have to support it first.

## Consequences

- OpenWaggle maintains code it did not write. Upstream published eight releases between 14 October and 12 November 2026, mostly by one author. Merging them is the fork's running cost, so the fork's own changes have to stay small. It has four commits, 382 lines added and 71 removed over 64 files, most of them one changed import line: it takes its settings and keys from the app that embeds it (`createWebAccessExtension`, `host.ts`) and names that app to Exa, a retrieval-only setting can keep OpenAI's hosted search, and the package is renamed and declares the embedding entry's types. Run by the `pi` command, it behaves as upstream does.
- The package brings nine direct dependencies and about 200 in its tree, all MIT, BSD, ISC or Apache-2.0. `DEPENDENCIES.md` gets its line when the fork is added.
- Exa's terms do not mention the keyless endpoint. Clause 4.2(e) forbids reselling or sublicensing the service to a third party without Exa's consent, and Exa's documentation describes the keyless route as a way to try search "at a free rate limit", with no number. Each user's computer would call Exa directly, but the maintainer should ask Exa before a release makes it the default for every user. Upstream names itself to Exa in an `x-exa-integration` header, and the fork must send its own name.
- One keyless Exa search returned in 0.4 seconds. DuckDuckGo's HTML endpoint, another keyless service in the package, answered a plain request with a robot check, which is why it is not in the default order.
- Three of the package's files draw with Pi's terminal UI, which the desktop app does not run. Its tools should still work. Its review window is off by default and stays off.
- The package can call a model by itself for summaries and for its answer and extract modes. That stays off unless the user turns Summaries on, because it spends the user's credits without a message from them.
- Reading browser cookies to sign in to Gemini stays off unless the user turns it on.
- OpenWaggle must not also load a `pi-web-access` the user installed for the `pi` command, as it already skips an installed `@openwaggle/pi-waggle`. Two `web_search` tools would collide.
