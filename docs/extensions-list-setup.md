# Extension list setup

This runbook turns on the published extension list (issue #671, ADR 0096). A GitHub workflow, `.github/workflows/extensions-list.yml`, builds the list every three hours and stores it through `https://openwaggle.ai/api/v1/extensions`, the same Pages Functions endpoint as the usage statistics (ADR 0045, [Usage statistics setup](usage-statistics-setup.md)). The website's extensions page and the app's Browse view read it there, and each release ships a copy for offline use.

The code ships with no secret and no namespace id. Until these steps are done the workflow logs a notice and does nothing, `GET /api/v1/extensions` answers 503, releases ship the empty list committed in `build/extensions-directory.json`, and the website builds `/extensions/` from that empty copy and says it is loading until the browser's read of the list fails.

## 1. Create the KV namespace

The list lives in its own namespace, `EXTENSIONS_KV`, apart from `STATS_KV`, so the statistics and the list can never fill or clear each other.

1. Create it:
   ```bash
   npx wrangler kv namespace create EXTENSIONS_KV
   ```
2. In `wrangler.toml`, uncomment the `EXTENSIONS_KV` `[[kv_namespaces]]` block at the end, replace `<EXTENSIONS_KV namespace id>` with the printed `id`, and merge that change. Cloudflare reads bindings from the file because it declares `pages_build_output_dir`, so the dashboard cannot add them.

The namespace holds one key. Each run writes it once, eight times a day, far inside the Free plan's 1,000 writes a day. Every read of the list is one KV read; Free allows 100,000 a day, shared with the statistics.

## 2. Generate the token and set the Pages secret

1. Generate a token:
   ```bash
   openssl rand -hex 32
   ```
   Keep the value for step 3. Use a new one, not `STATS_SNAPSHOT_TOKEN`: each token then opens one route.
2. Set it on the Pages project, from the dashboard (**Workers & Pages > openwaggle > Settings > Variables and Secrets**, type Secret) or from a terminal:
   ```bash
   npx wrangler pages secret put EXTENSIONS_LIST_TOKEN --project-name openwaggle
   ```
3. Deploy the website as usual, so the new binding and secret apply. A Git-connected Pages project redeploys on merge.

## 3. Set the GitHub secret

In **Settings > Secrets and variables > Actions**, add the repository secret `EXTENSIONS_LIST_TOKEN` with the same value as the Pages secret.

The workflow searches GitHub and reads manifests with its own `GITHUB_TOKEN`, so it needs no other secret. That token allows 1,000 REST requests an hour for this repository and 30 searches a minute. A run costs one search per 100 repositories, one request per repository with the topic, and one per npm package whose repository is on GitHub but not in the search results. That is plenty for hundreds of extensions; past that, the next step is a GitHub App token.

## 4. Rate limiting

The rate-limiting rule from the usage statistics setup (step 5.6 there) matches every path under `/api/v1/`, so it already covers `/api/v1/extensions`. Nothing to change.

The list itself is public and cheap to serve: the endpoint sends it with `Cache-Control: public, max-age=300`, so a browser, or a cache between it and openwaggle.ai, may reuse a read for five minutes. Cloudflare's edge cache does not keep a Function's answer, so every read that reaches openwaggle.ai is one Functions request and one KV read, which KV answers from the data center's own copy for 60 seconds after the first (`cacheTtl`). A new list therefore reaches the website's visitors within about six minutes of its publication: up to 60 seconds for KV, then up to 300 for a browser's copy. The app keeps the list it fetched for up to an hour and fetches it again only after that, or when someone clicks **Check for new extensions** in Browse, so it can be an hour and a minute behind. If reads ever approach the Free plan's 100,000 Functions requests a day, cache the answer inside the Function with the Workers Cache API.

## 5. First run

Run the workflow by hand: **Actions > Extensions List > Run workflow**. The log lists what it found, each package or repository it skipped and why, and ends with `Published N extensions: {"stored":N}`. After that it runs every three hours, at 41 minutes past.

What the log lines mean:

- `Skipped npm package <name>: <reason>.` The author has something to fix: no `openwaggle.extension.json` in the published tarball, an invalid one (the first issues are quoted), no `repository` in `package.json`, or the keyword missing from the latest version.
- `Skipped GitHub repository <owner/name>: <reason>.` The same for a repository with the topic, whose manifest is read from its default branch.
- `::warning::Could not read <source> (...); kept its published entry.` npm or GitHub failed for that one source this run, so it keeps the entry it had. With no earlier entry it is left out until the next run.
- `Listed <id> once, from <source>; left out <source>.` Two sources share a manifest id. The source the published list already has for that id keeps it while it is still found, whatever its label, unless a By OpenWaggle source claims the id. For an id not listed yet, a By OpenWaggle source wins, then npm over git, then the first published. Verified publisher does not count here: it shows where a package was built, not who owns the id.
- `Blocked <id> (<source>): <reason>.` The block list removed it.
- `::warning::The endpoint stored nothing: <reason>.` The endpoint is not configured yet (step 1 or 2). The run still succeeds.

A failed or partial npm or GitHub search fails the run and publishes nothing, so a search that answers less than it found never drops extensions from the list: GitHub's `incomplete_results`, or npm returning fewer packages than its `total`. A run also fails and publishes nothing when it cannot read the published list (an error answer or an invalid list), since that list is what keeps an entry npm or GitHub could not serve and an id's source. Before the first run there is none, and the `404` that answers is fine. As a last guard, a run fails and publishes nothing when its list loses more than a tenth of the published extensions, and at least three, that the block list does not name; the error names them. When they are really gone (their authors removed the keyword or the topic, or broke their manifests), publish the shorter list once from a terminal with `EXTENSIONS_LIST_ALLOW_DROP=1 EXTENSIONS_LIST_TOKEN=<token> GITHUB_TOKEN=$(gh auth token) bun scripts/extensions-list.ts`; the scheduled runs compare with that list from then on. The same variable builds a list without a published list that cannot be read, with a warning, when the endpoint keeps failing to serve it.

To try the job without publishing, run it locally. A dry run needs no list token and prints the list it would publish:

```bash
GITHUB_TOKEN=$(gh auth token) bun scripts/extensions-list.ts --dry-run
```

## 6. Verify

1. Read the list as the website and the app do:
   ```bash
   curl -sS -D - https://openwaggle.ai/api/v1/extensions | head -20
   ```
   Expect `200`, `Content-Type: application/json; charset=utf-8`, `Cache-Control: public, max-age=300` and a body with `"formatVersion":1`. A `404` means no run has published yet; a `503` means the binding from step 1 is missing.
2. Check that writes are refused without the token:
   ```bash
   curl -sS -X PUT https://openwaggle.ai/api/v1/extensions -d '{}'
   ```
   Expect `401 {"error":"invalid token"}`.
3. Run `npx wrangler pages deployment tail --project-name openwaggle` during a workflow run. Each request logs one line with path, outcome, status and latency; the list's requests send nothing to PostHog.
4. Check the release copy: `bun run extensions:snapshot` writes the published list to `build/extensions-directory.json`. The release workflow runs it before each platform's `bun run build`. When openwaggle.ai cannot serve a valid list it warns and keeps the committed copy, so it never fails a release. Do not commit a refreshed copy by hand; the committed file is the empty seed.

## The By OpenWaggle label

The job labels every npm package in the `@openwaggle/` scope **By OpenWaggle**, with or without provenance, and every repository with the topic that the `openwaggle` GitHub account owns (decision Q43). Nothing else earns it, including a package whose `package.json` names this repository. Anything published to the scope is listed with the label on the next run and takes over any id it declares.

So whoever can publish to `@openwaggle/` can publish a labelled extension. Keep the scope's publish rights to the maintainers and publish from CI. If a token that can publish to the scope leaks, revoke it on npm, deprecate or unpublish what it published, and block the package by name (`"npm"`, below) until it is gone.

## Handling an extension report

The **Report** link on each entry, in Browse and on the website, opens the **Report an extension** issue form (`.github/ISSUE_TEMPLATE/extension-report.yml`, built by `extensionReportUrl` in `src/shared/extensions-directory/report.ts`). The issue arrives labelled `needs-triage`, titled `[Extension report] <name>`, with the extension's id, repository and version filled in. Reports with details that should not be public come through private vulnerability reporting instead (**Security > Advisories**).

1. Read the report and the extension's repository. Confirm the entry it names: the id and the repository in the issue are what the list showed when the reporter clicked.
2. When the extension is harmful, impersonates another, or breaks the list's rules, block it (next section), and link the issue in the block list entry's `reason`.
3. Answer on the issue with what you did and close it. A blocked extension leaves the website within about six minutes of the next published run and the app within an hour and a minute, as below.

## Blocking an extension

OpenWaggle reviews no extension, so the block list is the only way to take one off the list. Once a run publishes the list, the change reaches the website's extensions page within about six minutes (60 seconds of KV cache, then up to 300 of a browser's copy), the app within an hour and a minute (the app keeps its copy for up to an hour unless someone clicks **Check for new extensions**), and the page's built HTML on the next website build.

1. Add an entry to `.github/extensions-blocklist.json`, with the reason:
   ```json
   {
     "blocked": [
       { "id": "bad-extension", "reason": "Uploads workspace files to a third party (issue #123)." },
       { "npm": "@someone/typosquat", "reason": "Impersonates @openwaggle/obsidian-vault." },
       { "repository": "https://github.com/someone/stealer", "reason": "Reads provider credentials." }
     ]
   }
   ```
   - `id` removes every source with that manifest id, npm and git. Use it for a harmful extension.
   - `npm` removes one npm package, and `repository` one repository (any address form npm accepts). Another source with the same id can then still be listed, so use these for a duplicate or impersonating copy.
2. Merge it, then run the workflow by hand (step 5) so the list changes now rather than within three hours. The log shows `Blocked <id> (<source>): <reason>.`

A block list the job cannot read (an entry without a reason, or naming two things) fails the run, so a mistake there never publishes the extension it was meant to remove. Blocking does not uninstall: people who installed the extension keep it until they remove it.
