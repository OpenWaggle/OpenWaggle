---
title: "List your extension"
description: "Get an extension listed on openwaggle.ai/extensions and in Browse, and earn the Verified publisher label with npm provenance."
order: 10
section: "Developer docs"
kind: "guide"
---

OpenWaggle lists extensions on [openwaggle.ai/extensions](https://openwaggle.ai/extensions/) and on the **Browse** tab of the app's **Extensions** page. You list your own extension. There is no pull request to send and nobody at OpenWaggle approves it. Add a keyword or a topic, ship a valid manifest, and a scheduled job picks it up within a few hours.

OpenWaggle reviews nothing on the list. The labels an entry can carry state facts about where it was published from, never that someone read its code. To build the extension first, see [Build an extension](/docs/extending/openwaggle-extensions).

## Get listed

Your extension needs three things.

1. **A tag the list job searches for.** Add the keyword `openwaggle-extension` to your npm package, or the topic `openwaggle-extension` to your GitHub repository.
2. **A valid `openwaggle.extension.json`** at the root of the package, or of the repository's default branch. Set its `category` to one of the values below.
3. **A link to its repository.** An npm package names it in the `repository` field of `package.json`. A GitHub repository is its own link. The job skips a package without one.

For an npm package, the keyword and the repository go in `package.json`:

```json
{
  "name": "@acme/openwaggle-issues",
  "version": "1.2.0",
  "keywords": ["openwaggle-extension"],
  "repository": {
    "type": "git",
    "url": "git+https://github.com/acme/openwaggle-issues.git"
  },
  "files": ["openwaggle.extension.json", "modules"]
}
```

Then publish as usual. The job searches npm and GitHub every few hours, so a new extension or version shows up within a few hours of publishing.

## Pick a category

The manifest's `category` decides the chip your extension appears under. Pick one:

| Value | Chip |
| --- | --- |
| `memory` | Memory |
| `workflow` | Workflow |
| `usage` | Usage |
| `providers` | Providers |
| `devops` | DevOps |
| `preview-and-files` | Preview & files |
| `agent-setup` | Agent setup |
| `themes` | Themes |

A missing `category`, or a value that is not on this list, lists the extension under **Other**. The [manifest reference](/docs/extending/extension-manifest#manifest-fields) has the field.

## What your entry shows

Each entry shows the manifest's `name` and `description` (the npm or GitHub description when the manifest has none), the npm publisher or the GitHub owner as the author, the category, and the version. For npm that is the `latest` version. For a GitHub-only extension it is the manifest's version on the default branch.

It also shows the repository's GitHub stars and the npm downloads of the last 30 days. An extension only on GitHub has no download count. People can sort the list by stars, downloads, last update, first publication or name.

The entry links to your repository and tells people how to install it: `npm:` and the package name for npm, or the repository's clone URL for GitHub, which installs the default branch.

## One entry per extension

The list has one entry per manifest `id`. Once your extension is listed, it keeps its `id` for as long as the job finds it where it was listed from. Another package that declares the same `id` stays off the list, even with the **Verified publisher** label. Only an extension by OpenWaggle takes a listed `id`.

When a new `id` is on both npm and GitHub, the list shows it once and installs it from npm. When two packages declare a new `id`, the one published first is listed. Keep the `id` the same everywhere you publish.

A git repository without the topic is not listed, but anyone can still install it from its URL. See [Install extensions](/docs/extending/plugins#install-an-extension).

## The block list

The list leaves out anything on OpenWaggle's block list. It is the one thing OpenWaggle can do about a harmful extension after it is published. The job runs every three hours. Once it publishes, the website drops a blocked entry within about six minutes. The app keeps the list it read for up to an hour, so its **Browse** tab drops the entry within an hour, or sooner when you click **Check for new extensions**.

## Report an extension

Every entry has a **Report** link, on the website and in **Browse**. It opens the **Report an extension** issue form on GitHub with the extension's name, `id`, repository and version filled in. Say what happened and submit it. The maintainers read each report and decide whether the extension goes on the block list.

The issue is public. If the problem is a vulnerability, or malware whose details should not be public, use [GitHub private vulnerability reporting](https://github.com/OpenWaggle/OpenWaggle/security/advisories/new) instead.

## Earn Verified publisher

An entry is marked **Verified publisher** when its npm package has provenance that links it to the public repository the entry lists. Provenance is npm's signed record of the source repository and the CI run that built the package, so it proves the package was built from that code. The job checks it on every run. Any author can earn it, and nobody at OpenWaggle does anything by hand.

To earn it:

1. Keep the repository public.
2. Make `repository` in `package.json` point at that repository.
3. Publish from GitHub Actions with `--provenance`, in a job that has the `id-token: write` permission.

This workflow publishes each GitHub release with provenance. Add an npm access token as the repository secret `NPM_TOKEN` first:

```yaml
name: Publish to npm

on:
  release:
    types: [published]

permissions:
  contents: read
  id-token: write

jobs:
  publish:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
      - uses: actions/setup-node@v5
        with:
          node-version: 24
          registry-url: https://registry.npmjs.org
      - run: npm ci
      - run: npm run build
      - run: npm publish --provenance --access public
        env:
          NODE_AUTH_TOKEN: ${{ secrets.NPM_TOKEN }}
```

A version published from your own computer has no provenance, so the label goes away until you publish one from CI again.

**Verified publisher** says where the package came from. It does not say the code is safe. People who install your extension still run it with their own permissions.

## By OpenWaggle

**By OpenWaggle** marks OpenWaggle's own extensions: any npm package in the `@openwaggle/` scope, or a GitHub repository the OpenWaggle organization owns. Only OpenWaggle can publish to the scope, so the label does not need provenance. Naming OpenWaggle's repository in your `package.json` does not earn it. No other extension can carry it.

## Pi packages

The list holds OpenWaggle extensions only. A Pi package goes on [pi.dev/packages](https://pi.dev/packages) through the `pi-package` keyword instead. OpenWaggle loads Pi packages too. See [Pi extensions](/docs/extending/pi-extensions).
