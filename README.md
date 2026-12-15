<p align="center">
  <img src="build/branding/openwaggle-logo-lockup.svg" width="528" alt="OpenWaggle" />
</p>

<p align="center">
  <strong>A desktop app for working on code with AI agents.</strong>
  <br />
  <a href="https://openwaggle.ai/?utm_source=github">Website</a> &middot; <a href="https://openwaggle.ai/docs/getting-started/first-run/?utm_source=github">Get started</a> &middot; <a href="https://openwaggle.ai/?utm_source=github#download">Download</a> &middot; <a href="https://openwaggle.ai/discord?utm_source=github">Discord</a>
</p>

<p align="center">
  <a href="docs/media/readme/openwaggle-hive-loop.mp4"><img src="docs/media/readme/openwaggle-hive-loop.gif" width="800" alt="The Hive panel of a Queen session named Ship 1.0, listing its Worker sessions with their workspace and state: Working, Ready for review, Finished its turn or Accepted" /></a>
</p>

OpenWaggle is an open-source (GPL-3.0) desktop app for coding with AI agents, built on [Pi](https://pi.dev/). The conversation, code diffs, a terminal and a browser preview share one window, on macOS, Windows and Linux. Use any model Pi supports, with your own API key or subscription. A [Hive](https://openwaggle.ai/docs/using-openwaggle/hives-and-sessions/?utm_source=github) splits a job across Worker sessions that run in parallel, each with its own transcript and, if you like, its own worktree. In [Waggle](https://openwaggle.ai/docs/using-openwaggle/waggle-mode/?utm_source=github) mode, two agents, each on its own model, take turns on one task, so one can propose a change while the other checks it.

## Install

[Download OpenWaggle](https://openwaggle.ai/?utm_source=github#download). The website picks the installer for your system:

- **macOS:** a `.dmg` for Apple silicon or Intel.
- **Windows:** an `.exe` installer. Windows support is experimental, and the installer is not signed yet.
- **Linux:** an `.AppImage`.

Every app build is also on [GitHub Releases](https://github.com/OpenWaggle/OpenWaggle/releases), marked as a pre-release until 1.0.

On macOS and Linux, you can also use the installer script:

```bash
curl -fsSL "https://openwaggle.ai/install?ref=github" | bash
```

On macOS, you can also install with Homebrew:

```bash
brew install openwaggle/tap/openwaggle
```

See [Installation](https://openwaggle.ai/docs/getting-started/installation/?utm_source=github) for platform-specific steps, signing and first-launch warnings, and updates.

Released builds send anonymous usage statistics and error reports. Statistics never include prompts, code, file paths, or any identifier for you or your install. [Usage statistics](https://openwaggle.ai/docs/configuration/usage-statistics/?utm_source=github) lists every field and how to turn both off.

## Get started

Connect your provider in **Settings → Connections**, enable a model, and open a project folder. Start by asking about the code, then request a small change and inspect the diff.

The [Get started guide](https://openwaggle.ai/docs/getting-started/first-run/?utm_source=github) walks through setup, approvals, and sending feedback on a change.

You use your own provider account. Its charges and usage limits apply. Sessions and settings are stored locally, but messages and code included in requests to hosted models leave your machine. See [Privacy and data](https://openwaggle.ai/docs/configuration/security-privacy/?utm_source=github).

## Documentation

- [Reviewing changes and Git](https://openwaggle.ai/docs/developer-workflow/git-integration/?utm_source=github)
- [Browser preview and visual feedback](https://openwaggle.ai/docs/developer-workflow/browser-preview/?utm_source=github)
- [Conversation branches](https://openwaggle.ai/docs/using-openwaggle/session-tree/?utm_source=github)
- [Providers and models](https://openwaggle.ai/docs/providers/overview/?utm_source=github)
- [Hives](https://openwaggle.ai/docs/using-openwaggle/hives-and-sessions/?utm_source=github) and [Waggle mode](https://openwaggle.ai/docs/using-openwaggle/waggle-mode/?utm_source=github), both optional
- [Project instructions](https://openwaggle.ai/docs/extending/agents-md/?utm_source=github), [skills](https://openwaggle.ai/docs/extending/skills-system/?utm_source=github), and [MCP connections](https://openwaggle.ai/docs/configuration/mcp/?utm_source=github)

## Contributing

Bug reports, documentation feedback, and feature requests are welcome through [GitHub Issues](https://github.com/OpenWaggle/OpenWaggle/issues). Code contributions are welcome through pull requests; see [Contributing](CONTRIBUTING.md) for the CLA and the process.

Join the [OpenWaggle Discord](https://openwaggle.ai/discord?utm_source=github) to chat with users and maintainers, get help, share what you build, and follow release announcements. Not on Discord? Start a [GitHub Discussion](https://github.com/OpenWaggle/OpenWaggle/discussions) instead; either place works for questions and ideas.

- [Build from source](https://openwaggle.ai/docs/developer-guide/building-from-source/?utm_source=github)
- [Architecture](docs/architecture.md)
- [Project roadmap](https://github.com/orgs/OpenWaggle/projects/1)

## License & trademark

The app is released under the [GPL-3.0 license](LICENSE); each `@openwaggle/*` package in `packages/` ships its own [MIT](packages/waggle-core/LICENSE) license file. OpenWaggle and the OpenWaggle logos are trademarks of Diego Garcia Brisa — see [TRADEMARKS.md](TRADEMARKS.md) for what that means for forks and redistribution. Contributions are accepted under the [CLA](CLA.md).

---

Built on [Pi](https://pi.dev/).
