---
title: "Install extensions"
description: "Find an extension in Browse or install one from npm, git, a zip or a folder on the Extensions page, then update, turn off or remove it."
order: 6
section: "Customize"
kind: "guide"
---

An extension adds features to OpenWaggle, such as a settings page, a side panel, commands, or tools for the agent. Unlike a [skill](/docs/extending/skills-system), which is only instructions, an extension runs code on your computer with your permissions, at your own risk. OpenWaggle does not review extensions. Install one only from a source you trust.

Installing an extension is trusting it. OpenWaggle turns it on as soon as it is installed, runs its build if it has one, and asks you nothing. You find, install and manage extensions on the [**Extensions** page](/docs/using-openwaggle/sidebar#open-a-page).

Pi extensions keep working in OpenWaggle, except for anything drawn with Pi's terminal UI. See [Pi extensions](/docs/extending/pi-extensions).

## The Extensions page

The page opens with the install box. Below it is the line "An extension runs code on your computer with your permissions. Install only what you trust." Then come two tabs:

- **Installed (N)** lists the extensions you have, with N their count.
- **Browse** lists the extensions you can install.

## Find an extension in Browse

**Browse** shows the extensions their authors listed, the same list as [openwaggle.ai/extensions](https://openwaggle.ai/extensions/). Each entry shows its name, description, author, category, version, where it installs from (npm or GitHub), its GitHub stars and npm downloads of the last 30 days, and a link to its repository. An extension only on git has no download count.

Click a category chip to see one category. **All** shows every entry, and **Other** appears when an entry has no known category. The sort menu orders the list:

| Sort | Order |
| --- | --- |
| **Most popular** | GitHub stars, most first. The default |
| **Most downloaded** | npm downloads of the last 30 days, most first |
| **Recently updated** | Last publication or push, newest first |
| **Newest** | First publication, newest first |
| **A–Z** | Name |

The switch beside the menu shows the entries as a list or a grid. The chip you picked stays through every sort and both layouts.

Click **Install** to install an entry for all projects. An extension you already have shows **Installed** instead.

Click **Report** on an entry to report a broken, misleading or harmful extension. It opens a GitHub issue form with the entry filled in. See [Report an extension](/docs/extending/list-your-extension#report-an-extension).

Two labels mark some entries. Neither one is a review, and OpenWaggle reads no extension's code:

- **By OpenWaggle** means OpenWaggle published it from its own repository.
- **Verified publisher** means npm provenance proves the package was built from the public repository it links to.

Other entries carry no label. Point at a label to read what it means.

The app reads the list from openwaggle.ai and keeps a copy, so **Browse** still works when the site is down. Each release also ships a copy, so **Browse** works offline from the first launch. A new extension shows up within a few hours of its author publishing it. To get your own listed, see [List your extension](/docs/extending/list-your-extension).

**Browse** lists OpenWaggle extensions only. Pi packages are listed on [pi.dev/packages](https://pi.dev/packages).

## Install an extension

Type a source into the install box and click **Install**. The box takes:

| Source | Example |
| --- | --- |
| npm | `npm:@acme/openwaggle-issues`, or `npm:@acme/openwaggle-issues@1.2.0` for a fixed version |
| git | `git:github.com/acme/openwaggle-issues@v1.2.0` |
| A URL | `https://github.com/acme/openwaggle-issues.git#v1.2.0`, or an `ssh://` or `git@` address. The `#ref` part is optional |

To install a `.zip` file, click **Zip…** and pick it. To install a folder, click **Folder…** and pick it.

The install box and **Install** in **Browse** install the extension for all projects.

You can also install with the `openwaggle` command. It takes the same sources:

```bash
openwaggle extensions install npm:@acme/openwaggle-issues
```

Without `--project`, the extension is global and runs in every project. Add `--project` to install it in the current project only:

```bash
openwaggle extensions install git:github.com/acme/openwaggle-issues@v1.2.0 --project
```

OpenWaggle copies an npm, git or zip extension into its own folder. A folder install runs from the folder you name, which suits an extension you are writing. [Command line](/docs/developer-workflow/command-line#extensions) lists every source form, how a version stays pinned, and `list`, `update` and `remove`.

You can also put an extension in a project by hand:

```text
<project>/.openwaggle/extensions/<extension-id>/
```

The directory must contain `openwaggle.extension.json`, and its name must match the `id` in that manifest. Keep the package's source and built files together, as the author ships them.

## What happens when OpenWaggle finds an extension

1. OpenWaggle reads the manifest and checks that the extension's SDK range includes your version of OpenWaggle.
2. If the extension needs a local build, OpenWaggle runs its build command. It runs the build again whenever the extension's source files change.
3. The extension starts. Its settings sections, side panels and other features appear where they belong.

A project's extensions load when you open the project, as its [Pi packages](/docs/extending/pi-extensions) do. Opening a repository someone else wrote runs the code in its `.openwaggle/extensions/` folder.

## Check an installed extension

**Installed** lists one compact row per extension, grouped by scope: the extensions for all projects first, then those of each project. A row shows the extension's icon, name and label, its version and source, a short summary of what it can use, and a link to its repository. It has **Update**, **Remove** and an on/off switch. When the list has a newer version of an npm or git install that is not pinned to a version, the row shows an **Update to** tag with that version.

Click a row to open its details:

- the package path, version, SDK range and content hash
- what it adds to the app, and what its manifest declares
- its build, diagnostics and runtime requirements
- the projects it runs in
- the extension's own settings sections

The details show **Running** when the extension works. They show **Not running** with the reason, such as **Build failed**, **Failed to load**, an SDK range that does not include your version, or missing files. Fix what they name, then turn the extension off and on again with its switch to try again.

![The GitHub Issues Overview row in Installed with its details open, Running, with its contributions and what its manifest declares](/screenshots/extensions-review.png)

When the install recorded the repository the extension lives in, the row and the details link to it. **What it declares** lists the capabilities, network origins, local build and main-process code the manifest declares. It is there for your information. The extension can use only what it declares, and nothing asks you to approve it.

A running extension's settings sections appear in its details. Each one runs in its own frame.

![Extension settings in an extension's details, showing the GitHub Issues Settings form with repository owner, repository name, and tracked labels](/screenshots/extensions-settings-section.png)

To see where an extension's side panels, transcript cards, and status widgets appear, see [Build an extension](/docs/extending/openwaggle-extensions#choose-where-your-extension-appears).

## Update an extension

Click **Update** on a row, or run `openwaggle extensions update` to update every installed extension or the one you name. An update applies without a question, and an extension installed at a fixed version or git tag stays on it. When you edit an extension's files by hand, OpenWaggle runs the new files the next time it lists extensions, and builds them first if they need a build.

## Turn off or remove an extension

Turn the switch off to stop everything the extension adds without deleting it. It stays off until you turn it on again, including after updates. For a global extension, choose **Disable for project** on its row to turn it off in the current project only. When the extension is in several projects, the projects it runs in are listed in its details, each with its own button.

Choose **Remove** and confirm to uninstall the extension, or run `openwaggle extensions remove`. OpenWaggle takes its features out of the app first, then deletes the package. Removing a global extension asks for a second confirmation, because it affects other projects. Removing a folder install deletes only OpenWaggle's link to the folder, never the folder. OpenWaggle keeps the data the extension stored, unless it offers a separate option to delete it.

If an agent helps you create, update, or remove a package, review the change it proposes and its scope before you approve. Ask the agent to use OpenWaggle's package workflow instead of deleting an installed directory itself.

## Extensions from earlier versions

Extensions you trusted and enabled before this version keep running, with no question. An extension you had trusted, or approved a build for, but never enabled turns on with the upgrade. So does one the earlier version turned off after it failed to load. It runs again once its files change. An extension you turned off stays off until you turn it on.

Two rare cases stay off after the upgrade: an extension you trusted and then approved a build for, and one whose update you accepted, both without enabling it. Turn it on with its switch.

## Build your own extension

See [Build an extension](/docs/extending/openwaggle-extensions) for the manifest, SDK, and build requirements, and [List your extension](/docs/extending/list-your-extension) to get it into **Browse**. To change the agent's tools or runtime behavior, see [Pi extensions](/docs/extending/pi-extensions).
