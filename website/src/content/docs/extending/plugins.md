---
title: "Install extensions"
description: "Install an extension from npm, git, a zip or a folder, then turn it off or remove it on the Extensions page."
order: 6
section: "Customize"
kind: "guide"
---

An extension adds features to OpenWaggle, such as a settings page, a side panel, commands, or tools for the agent. Unlike a [skill](/docs/extending/skills-system), which is only instructions, an extension runs code on your computer with your permissions, at your own risk. OpenWaggle does not review extensions. Install one only from a source you trust.

Installing an extension is trusting it. OpenWaggle turns it on as soon as it finds it, runs its build if it has one, and asks you nothing. You manage installed extensions on the [**Extensions** page](/docs/using-openwaggle/sidebar#open-a-page).

## Install an extension

Install with the `openwaggle` command. It takes an npm package, a git repository, a `.zip` file, or a folder:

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

The extension's card shows **Running** when it works. It shows **Not running** with the reason, such as **Build failed**, **Failed to load**, an SDK range that does not include your version, or missing files. Fix what it names, then choose **Disable** and **Enable** to try again.

![The GitHub Issues Overview package on the Extensions page, Running, with what its manifest declares](/screenshots/extensions-review.png)

When the install recorded the repository the extension lives in, the card links to it under the package path. **What it declares** lists the capabilities, network origins, local build and main-process code the manifest declares. It is there for your information. The extension can use only what it declares, and nothing asks you to approve it.

A running extension's settings sections appear at the top of the **Extensions** page, under **Extension settings**. Each one runs in its own frame.

![Extension settings on the Extensions page, showing the GitHub Issues Settings form with repository owner, repository name, and tracked labels](/screenshots/extensions-settings-section.png)

To see where an extension's side panels, transcript cards, and status widgets appear, see [Build an extension](/docs/extending/openwaggle-extensions#choose-where-your-extension-appears).

## Update an extension

Run `openwaggle extensions update` to update every installed extension, or name one. An update applies without a question, and an extension installed at a fixed version or git tag stays on it. When you edit an extension's files by hand, OpenWaggle runs the new files the next time it lists extensions, and builds them first if they need a build.

## Turn off or remove an extension

Choose **Disable** to stop everything the extension adds without deleting it. It stays off until you choose **Enable**, including after updates. For a global extension, choose **Disable for project** on its card to turn it off in the current project only. When the extension is in several projects, **Project availability** lists each one with its own button.

Choose **Remove** and confirm to uninstall the extension, or run `openwaggle extensions remove`. OpenWaggle takes its features out of the app first, then deletes the package. Removing a global extension asks for a second confirmation, because it affects other projects. Removing a folder install deletes only OpenWaggle's link to the folder, never the folder. OpenWaggle keeps the data the extension stored, unless it offers a separate option to delete it.

If an agent helps you create, update, or remove a package, review the change it proposes and its scope before you approve. Ask the agent to use OpenWaggle's package workflow instead of deleting an installed directory itself.

## Extensions from earlier versions

Extensions you trusted and enabled before this version keep running, with no question. An extension you had trusted, or approved a build for, but never enabled turns on with the upgrade. So does one the earlier version turned off after it failed to load. It runs again once its files change. An extension you turned off with **Disable** stays off until you choose **Enable**.

Two rare cases stay off after the upgrade: an extension you trusted and then approved a build for, and one whose update you accepted, both without enabling it. Choose **Enable** on its card to turn it on.

## Build your own extension

See [Build an extension](/docs/extending/openwaggle-extensions) for the manifest, SDK, and build requirements. To change the agent's tools or runtime behavior, see [Pi extensions](/docs/extending/pi-extensions).
