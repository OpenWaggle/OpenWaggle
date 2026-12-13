<p align="center">
  <img src="build/branding/openwaggle-logo-lockup.svg" width="528" alt="OpenWaggle" />
</p>

<p align="center">
  <strong>A desktop app for working on code with AI agents.</strong>
  <br />
  <a href="https://openwaggle.ai">Website</a> &middot; <a href="https://openwaggle.ai/docs/getting-started/first-run">Get started</a> &middot; <a href="https://github.com/OpenWaggle/OpenWaggle/releases">Download</a> &middot; <a href="https://openwaggle.ai/discord">Discord</a>
</p>

Ask questions about a project, request changes, and review the results. OpenWaggle brings the conversation, code diffs, a terminal, and a browser preview into one app for macOS, Windows, and Linux.

![OpenWaggle coding workspace](website/public/screenshots/feature-coding-agent.png)

## Install

[Download OpenWaggle from GitHub Releases](https://github.com/OpenWaggle/OpenWaggle/releases).

- **macOS:** choose the `.dmg` for Apple Silicon or Intel.
- **Windows:** use the `.exe` installer.
- **Linux:** use the `.AppImage`.

On macOS and Linux, you can also use the installer script:

```bash
curl -fsSL https://openwaggle.ai/install | bash
```

On macOS, you can also install with Homebrew:

```bash
brew install openwaggle/tap/openwaggle
```

See [Installation](https://openwaggle.ai/docs/getting-started/installation) for platform-specific steps, signing and first-launch warnings, and updates.

Released builds send anonymous usage statistics and error reports. Statistics never include prompts, code, file paths, or any identifier for you or your install. [Usage statistics](https://openwaggle.ai/docs/configuration/usage-statistics) lists every field and how to turn both off.

## Get started

Connect your provider in **Settings → Connections**, enable a model, and open a project folder. Start by asking about the code, then request a small change and inspect the diff.

The [Get started guide](https://openwaggle.ai/docs/getting-started/first-run) walks through setup, approvals, and sending feedback on a change.

You use your own provider account. Its charges and usage limits apply. Sessions and settings are stored locally, but messages and code included in requests to hosted models leave your machine. See [Privacy and data](https://openwaggle.ai/docs/configuration/security-privacy).

## Documentation

- [Reviewing changes and Git](https://openwaggle.ai/docs/developer-workflow/git-integration)
- [Browser preview and visual feedback](https://openwaggle.ai/docs/developer-workflow/browser-preview)
- [Conversation branches](https://openwaggle.ai/docs/using-openwaggle/session-tree)
- [Providers and models](https://openwaggle.ai/docs/providers/overview)
- [Project instructions](https://openwaggle.ai/docs/extending/agents-md), [skills](https://openwaggle.ai/docs/extending/skills-system), and [MCP connections](https://openwaggle.ai/docs/configuration/mcp)

For tasks that benefit from multiple agents, [Hives](https://openwaggle.ai/docs/using-openwaggle/hives-and-sessions) coordinate separate worker sessions. [Waggle](https://openwaggle.ai/docs/using-openwaggle/waggle-mode) lets two agents take turns in one conversation. Both are optional.

## Contributing

Bug reports, documentation feedback, and feature requests are welcome through [GitHub Issues](https://github.com/OpenWaggle/OpenWaggle/issues). Code contributions are welcome through pull requests; see [Contributing](CONTRIBUTING.md) for the CLA and the process.

Join the [OpenWaggle Discord](https://openwaggle.ai/discord) to chat with users and maintainers, get help, share what you build, and follow release announcements. Not on Discord? Start a [GitHub Discussion](https://github.com/OpenWaggle/OpenWaggle/discussions) instead; either place works for questions and ideas.

- [Build from source](https://openwaggle.ai/docs/developer-guide/building-from-source)
- [Architecture](docs/architecture.md)
- [Project roadmap](https://github.com/orgs/OpenWaggle/projects/1)

## License & trademark

The app is released under the [GPL-3.0 license](LICENSE); each `@openwaggle/*` package in `packages/` ships its own [MIT](packages/waggle-core/LICENSE) license file. OpenWaggle and the OpenWaggle logos are trademarks of Diego Garcia Brisa — see [TRADEMARKS.md](TRADEMARKS.md) for what that means for forks and redistribution. Contributions are accepted under the [CLA](CLA.md).

---

Built on [Pi](https://pi.dev/).
