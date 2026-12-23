# OpenWaggle — One-Page Summary

## What It Is

OpenWaggle is a **desktop coding workspace** built on Pi's agent runtime and model ecosystem. It enables **collaborative AI problem-solving** by pairing two Pi-supported provider/model references on the same task, trading context and challenging assumptions to reach better solutions than either would achieve alone.

## Core Concept: Waggle Mode

The flagship feature. Configure two AI agents with different models and roles, then watch them collaborate:
- **Sequential turns** — agents build on each other's work in structured rounds
- **Structured turns** — both agents alternate over the same Pi-backed session projection
- **Stop early on agreement** — the agents call `waggle_agree` and the Waggle stops once both have; max turns always applies
- **Pairs** — save and reuse your favorite agent pairings
- **Parallel Waggle** — send one message to several models, each in its own session, then compare, Keep one or Fuse them (ADR 0100)
- **Conflict tracking** — warns when agents edit the same files

## Key Features

### Pi-Derived Provider Support
Provider/model/auth metadata comes from Pi `ModelRuntime`:
- API-key providers, environment/custom provider credentials, and cloud providers are surfaced from Pi metadata.
- OAuth providers are whatever Pi reports through its provider metadata.
- Model ids are provider-qualified (`provider/modelId`) so the same hosted model through different providers remains distinct.

### Pi-Native Coding Agent Toolkit
- **Native Pi tools** — read, write, edit, search/listing, and shell activity provided by Pi
- **First-party MCP** — optional, scoped MCP with modern and legacy protocol support, trust, Tasks, Apps, prompts, resources, and explicit context control
- **Tool timeline** — OpenWaggle renders Pi-emitted tool calls without a parallel runtime layer
- **Session Tree** — Pi session nodes and branches projected into a right-side tree navigation surface
- **Skills/resources** — Pi-native project resource loading with `.openwaggle > .pi > .agents` precedence
- **Git integration** — live diff stats, Git branch management, commit dialog, side-by-side diffs

### Rich Input & Interaction
- **Attachments** — drag-and-drop text files, PDFs (text extraction), images (OCR)
- **Voice input** — local Whisper transcription (audio never leaves your machine)
- **Slash commands** — type `/` to reference cataloged skills, start Waggle, or run `/compact`
- **Built-in terminal** — session-bound xterm.js PTYs with tabs, split panes, bottom/right-panel
  docking, shell/environment fidelity, process-aware close protection, safe links,
  selection-to-chat, and persisted scrollback (toggle with `Ctrl+J`)
- **Browser preview** — Session-owned native tabs with persistent or Incognito profiles, responsive
  viewports, captures, and approved agent control in the same page the user sees

### Local-First & Secure
- Sessions and settings are stored locally; Pi credentials are resolved by Pi auth storage/environment/custom provider configuration
- Project-specific config via `.openwaggle/settings.json`, with Pi runtime settings nested under `pi`
- No data leaves your machine except API calls to your chosen providers

## Technical Stack

**Platform:** Electron + React 19 + TypeScript (strict mode)

| Layer | Technology |
|-------|-----------|
| Main Process | Effect runtime, Pi SDK adapters, SQLite session projection |
| Renderer | React 19, Zustand (state), Tailwind CSS v4 |
| Validation | Effect Schema (runtime + compile-time types) |
| Bundler | Vite + electron-vite |
| Testing | Vitest and Testing Library (unit, integration, component); no E2E suite (ADR 0033) |

**Three-Process Architecture:**
- **Main** — Node.js Pi runtime adapters, persistence, IPC handlers
- **Preload** — Typed `contextBridge` API exposing main capabilities to renderer
- **Renderer** — React SPA with streaming chat UI and settings management

## Use Cases

- **Complex refactoring** — pair a reasoning model with a coding specialist
- **Exploratory debugging** — one agent analyzes, the other proposes fixes
- **Architecture decisions** — different models challenge each other's assumptions
- **Learning** — observe how different AI models approach the same problem
- **Single-agent workflows** — use any provider/model as a traditional coding assistant

## Quick Start

```bash
git clone https://github.com/OpenWaggle/OpenWaggle.git
cd openwaggle
bun install
bun run dev
```

1. Open Settings → Connections
2. Authenticate with API-key or OAuth providers shown by Pi
3. Enable the models you want in the composer
4. Pick a model in the composer and start a session or configure Waggle presets

## Current Status

**Developer Preview** — Functional for local development, active iteration on core features.

The release workflow publishes macOS .dmg/.zip (Developer ID signed and notarized), Windows NSIS, and Linux AppImage artifacts; Windows and Linux are unsigned.

---

**Philosophy:** In nature, honeybees don't solve problems alone — they waggle. OpenWaggle brings that collaborative intelligence to AI-assisted coding.
