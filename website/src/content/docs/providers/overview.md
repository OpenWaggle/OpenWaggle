---
title: "Providers and models"
description: "Connect a provider account, enable models, and choose a model for your conversation."
order: 1
section: "Customize"
kind: "guide"
---

A provider is the company or server that runs the AI models OpenWaggle talks to. You bring your own account, so the provider's prices and usage limits still apply. Getting a model ready takes two steps: connect the provider, then turn on the models you want. For a first setup, connect one provider and enable one model. You can add more later.

## Connect a provider and pick a model

1. Click the gear icon in the sidebar and open **Connections**.
2. Expand **API Key Providers** to paste a key, or **OAuth Providers** to sign in through your browser. Use whichever your account supports.
3. Under **Available Models**, turn on the models you want to use.
4. Go back to your conversation and pick one of them in the model selector beside the message box.

To paste a key, expand **API Key Providers** and open a provider's key field:

![Settings > Connections with API Key Providers expanded and a provider's Auth key field open with a made-up key](/screenshots/settings-api-key-providers.png)

Settings can list models your account cannot use. The model selector shows only the models you turned on that Pi, the agent engine inside OpenWaggle, reports as available. Turning a model on does not buy access or change what your provider lets you use.

For models that can reason before answering, the thinking-level menu sits beside the model selector. See [Thinking levels](/docs/configuration/thinking-levels).

## Choose how to sign in

An API key is a secret your provider issues for apps to use its service. A chat subscription does not always include API access or API credits. See [API key authentication](/docs/providers/api-key-auth) to save, test and clear a key.

Browser sign-in (OAuth) lets you log in on the provider's website instead of pasting a key. Whether a subscription works this way depends on the provider and your plan. See [Browser sign-in](/docs/providers/oauth-auth) to connect and disconnect.

For a private endpoint, a local model server or a gateway that is not in the list, see [Custom providers](/docs/providers/custom-providers).

## Choose the model new sessions start on

Picking a model beside the message box changes only that session, or the new session you are about to start. It never changes a default. To choose the model every new session starts on, open **Settings > Connections > Default model** and pick it under **All projects**.

A project can have its own default. Choose **Add project**, pick the project's folder, and set a model in one of two columns:

- **Only me** keeps the default for you, in OpenWaggle's own storage.
- **Shared** saves it as `defaultModel` in the project's `.openwaggle/settings.json`, so everyone who opens the repository gets it once you commit the file. See [Per-project configuration](/docs/configuration/per-project-config#default-model).

A new session takes the first of these it can run: **Only me**, **Shared**, then **All projects**. A model you ask for by name, an agent definition's model, and a worker's parent session's model all come before any default. OpenWaggle skips a default that Pi does not list as available to you, or that the project's provider restrictions refuse. A default you have not turned on under **Available Models** still counts. The **In use** column shows which model a new session in that project starts on, and any default it skipped and why. Each project is checked against its own model list, which can include providers its extensions add. **Remove** clears a project's defaults. When it would clear a **Shared** default, it asks first, because that edits the project's `.openwaggle/settings.json` for everyone who uses the file. The same order applies to sessions started from the app, the command line, MCP, a Hive and a scheduled task.

## Tell models apart

A model's full name includes its provider:

```text
provider/modelId
```

The same model can appear under several providers. Pick the one you connected. Each route can have its own credentials, prices, limits and model access.

## If a model is missing or fails

If a model is not in the model selector, check that it is turned on under **Available Models** and that its provider has working credentials in the project you have open. If a connected model fails, read the error before you change settings. A bad key, a missing plan, billing, rate limits and network trouble each need a different fix.

## When a usage limit or your credits run out

When a provider's plan limit is used up, or your prepaid credits run out, the run does not fail. It stops where it was and waits for you, with a card above the message box. OpenWaggle never moves your session to another model by itself. You choose what happens:

- **Continue** goes on with a model you pick. The list starts empty, and it offers only the models you turned on that your project allows, never one from the provider that hit its limit. Your session then uses that model. The run picks up at the step that failed, and tools that already ran do not run again.
- **Try again now** sends the failed step again on the same model, right away. Use it when you think the limit already reset or you added credits. If the provider refuses again, the card comes back.
- **Wait for reset** keeps the run waiting and tries again on the same model when the limit resets. It shows only when the provider said when that is. The status line under the conversation says what time it tries again. The day is named when the reset is not today.
- **Stop** ends the run and shows the provider's message.

When the same limit stops several sessions, each card lists all of them, so you can pick a model for each one. **Try again for all**, **Wait for reset for all** and **Stop all** answer every one of them at once. OpenWaggle sends one notification for that provider, not one per session.

### Resume runs when a usage limit resets

Turn on **Resume runs when a usage limit resets** in **Settings > General > Usage limits** to answer the card ahead of time. A paused run then tries again on the same model at the time the provider gave, and the card says **Resumes at** that time instead of offering **Wait for reset**. You can still pick another model, try again now or stop the run before then. It is off by default.

It never resumes a run that ran out of credits, or one whose provider gave no reset time. Those wait for you. OpenWaggle must be running at the reset time. If the provider refuses the resumed run again with a reset time already past, the card waits for you. Two resumes of the same run are at least a minute apart. The setting is read when the reset comes, so turning it off before then leaves the card waiting for you.

### Who answers the card

Only you can answer the card, or turn on the setting that answers it. An agent in a [Hive](/docs/using-openwaggle/hives-and-sessions) sees that its worker is waiting for you, and it cannot choose a model in your place. Neither can the CLI or an MCP client. While a run waits, it still counts as running. A rate limit of up to 15 minutes is different: OpenWaggle waits and retries without asking. See [Rate limited by the provider](/docs/configuration/session-recovery#rate-limited-by-the-provider). A Waggle run that hits a limit fails with the usage-limit message.

Your conversation history stays on your computer, but requests to a hosted model leave it. They can include your messages, file contents and tool output. See [Security and privacy](/docs/configuration/security-privacy).

OpenWaggle takes its provider and model list from Pi, so the providers on offer can change with an app update or your own configuration. For provider-specific setup, see Pi's documentation:

- [Pi providers](https://pi.dev/docs/latest/providers)
- [Pi custom models](https://pi.dev/docs/latest/models)
- [Pi custom providers](https://pi.dev/docs/latest/custom-provider)

The [Settings reference](/docs/reference/settings#connections) lists every setting on the **Connections** page.
