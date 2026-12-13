---
title: "Virtual models"
description: "Use a router model that sends each request to a different real model, and see which model answered."
order: 3
section: "Customize"
kind: "guide"
---

A virtual model is a model you pick like any other, but it does not answer by itself. A small program called a router looks at each request and sends it to a real model. A router might send quick questions to a small, cheap model and hard problems to a large one, while you keep one model selected for the whole session.

Virtual models come from Pi extensions. OpenWaggle shows every virtual model your Pi extensions register, so a router you already use with the Pi command line works here unchanged. To write one, see [Pi virtual models](https://pi.dev/docs/latest/virtual-models).

## Turn one on

1. Install or enable the Pi extension that provides the router. See [Pi extensions](/docs/extending/pi-extensions).
2. Open **Settings > Connections** and, under **Available Models**, enable the virtual model. It is listed under the provider the extension chose, for example **Auto** under `router`.
3. Pick it in the model picker beside the message box.

A virtual model listed under a real provider, such as `openai-codex/auto`, is available when that provider is connected. One listed under its own name is always available, but the models it routes to still need their providers connected.

## If it is missing

- **Available Models** lists the models of the project you have open. A virtual model from a package installed for one project, in its `.pi/settings.json`, appears only while that project is open. A `packages` list in the `pi` object of `.openwaggle/settings.json` replaces the one in `.pi/settings.json`, so check that file too. See [Share a Pi package with one project](/docs/extending/pi-extensions#share-a-pi-package-with-one-project).
- The model picker leaves out every provider that the project's provider restrictions refuse, and the virtual model's provider counts like any other. If a folder scope allows only some providers, add the virtual model's provider, such as `router`, to it. See [Providers](/docs/configuration/per-project-config#providers) in the project configuration guide.
- A session in a worktree loads the packages listed in that worktree's `.pi/settings.json`, which comes from the commit the worktree started from. Until you commit the line that adds the package, only sessions in the project folder itself can run the virtual model.
- Pi skips a package it cannot install, for example when you are offline or the git source needs a sign-in it does not have. The session still starts, without that package's virtual model. Check that the package has a folder under `.pi/git/` or `.pi/npm/` in that checkout.

Provider restrictions check the virtual model's provider, not the models it routes to. Allowing it lets its router send requests to any model it picks.

## See which model answered

After the virtual model has answered, the model picker shows where the latest request went, for example **Auto → GPT-6 Luna**. Hover it to read the full sentence. The label updates when each run ends and is still there after you reopen the session. Right after you switch to a virtual model it shows no destination until that model has answered.

## Read the context meter and cost

Different real models have different context windows. The context meter always measures against the window of the real model that produced the latest response, never the virtual model's. Before the first response, it uses the limits the router declared, if any.

Hover the context meter to see the session's total tokens and cost, split by the real models that answered. OpenWaggle counts costs against the models the router used, not the virtual model. See [Context management](/docs/using-openwaggle/context-management).

## Before you rely on one

- Switching real models between turns loses the provider's prompt cache, which can make the next request slower and more expensive. Good routers keep follow-up requests on the model that started the turn.
- If the extension that provides the virtual model is removed, a session that used it falls back to the real model that answered last. The run says so in the transcript ("Could not restore model … Using …"), and the model picker shows the model that answered. A Waggle agent's pinned model never falls back. Its run stops and names the missing model.
- Waggle agents can pin a virtual model like any other model.
