---
status: accepted
---

# Clients reach Environments over the network, in stages

Date: 2026-12-07

OpenWaggle runs on one computer. A person with a laptop, a desktop and a server cannot see or drive the agents on one from another, which T3 Code offers. The maintainer's goal is the same capability, with one priority above effort: it has to be easy and safe without the person having to think about it. ADR 0079 makes the Session Host able to serve a client that is not on its computer. This ADR decides what a client connects to, how, and in what order the pieces ship. ADR 0081 covers the hosted service.

## Decision

- **A client connects to an Environment.** An Environment is one user's OpenWaggle on one computer, served by exactly one Session Host. Two accounts on the same server are two Environments. It has an Environment identity that is random, created once and never derived from a hostname, address or hardware, and an Environment name that defaults to the computer name and carries no authority. A client may be connected to several Environments at once.
- **Clients.** The first releases serve the desktop app and a browser client. Nothing in the design assumes those two, so a phone app is additive.
- **Pairing.** A client becomes a Paired client by redeeming a one-time Pairing link. A Paired client has full authority over the Environment. The first release has full pairings only, but every command declares the capability it needs, so narrower pairings can arrive later using the capability and project-scope vocabulary CLI profiles already have. A pairing credential is tied to the client's own key.
- **Routes.** A client reaches an Environment by a direct address, Tailscale, SSH managed by the desktop app, or OpenWaggle Portal. A Route is an untrusted hint. The client checks the Environment identity before it sends a credential, never downgrades a route from HTTPS to HTTP, and tries an Environment's routes in order.
- **Setting up a server from the desktop app.** Add Environment over SSH installs or updates the Host on the server, starts it and connects, after saying what it will install and where. Given a root login it offers the choice the installer does (ADR 0079). The SSH route needs no open port. A Host opens no network listener until the person turns a route on, and a Pairing link is printed only when asked for and never written to logs.
- **Encryption until sealing covers every route.** Tailscale, SSH and HTTPS routes rely on their own encryption. A plain HTTP address is the one unencrypted case. The Host listens for it only after the person allows it for that network, and the connection is labelled "Not encrypted" wherever it is shown. From the first network release every Environment and every device has its own key, and the handshake carries a version and the capabilities each side supports.
- **Sealed connections on every route from stage 4.** Portal needs sealing anyway (ADR 0081), and the same layer is then switched on for the other routes. After the Compatibility window it is required. A browser that loaded the client over plain HTTP cannot seal, so that case ends then, and the docs say so from the start.
- **One protocol, two transports.** The Session protocol is the versioned commands, subscriptions, snapshots and event cursors a client speaks to a Session Host. The Local Session transport carries it on the same computer and trusts the operating system's peer identity. The Network Session transport carries it to a Paired client over a Route and trusts the pairing.
- **Compatibility window.** A newer client connects to an older Host for at least three months, with features that Host lacks hidden. A release with a known security hole can be refused inside the window, and a client that refuses a Host for that reason can still do one thing on it, which is update it. Any Paired client with the authority can update an Environment in one action, and the Host waits for or warns about active Runs. The window starts when an Environment can first be reached over the network and is then part of the Compatibility promise.
- **Projects first.** A client lists projects once across its Environments. Project folders with the same Repository identity, meaning clones of the same Git repository, are one project whose Sessions each name their Environment. A folder name never matches, and a folder that is not a repository is never merged. A Session belongs to exactly one Environment and never moves without an explicit action. Project settings belong to the Environment that holds the folder.
- **The browser client loads from two places.** Each Environment serves it, and a hosted site serves it too. The hosted site keeps its list of Environments in browser storage and connects to them directly.
- **Browser preview.** The Host's headless browser is streamed to browser clients. The desktop app loads the person's own tabs natively, through a loopback tunnel when the Environment is remote, and refuses to load a tab while the tunnel is down.
- **A Hive lives in one Environment.** A Worker runs where its parent runs. Workers on another Environment, moving a Session, picking an Environment automatically and sharing a Session by link all come after Portal, each with its own decision.
- **"Session environment mode" becomes Workspace kind**, and the Session Summary's Environment section becomes Workspace, so "Environment" has one meaning. The database column keeps its name.

## Stages

1. The standalone Session Host that owns machine work (ADR 0079). It blocks `1.0.0`.
2. Network access for the desktop app: Pairing links, direct, Tailscale and SSH routes, and the projects-first view.
3. The browser client served by each Environment, the streamed Browser preview and the tunnel.
4. OpenWaggle Portal (ADR 0081) and Sealed connections on every route.
5. Narrower pairings, phone notifications and the cross-Environment features.

Stages 2 to 5 ship after `1.0.0` as minor releases. Each works without the next.

## Considered Options

- **One Environment at a time, behind a switcher.** Rejected. The person has to remember which computer holds what before seeing anything, and the app could never pick a computer for them.
- **Exact version match with one-click update, as T3 Code does.** Rejected as the only rule. An automatic update on a laptop would lock its owner out of a server that is in the middle of a long Run.
- **Sealing every route from stage 2.** Deferred to stage 4. It needs an outside security review before it can be relied on, and Portal pays for that review anyway. Until then the unencrypted case is opt-in and labelled.
- **Refusing plain HTTP outright.** Rejected. It would make people set up certificates to reach a computer on their own network.
- **Agent Client Protocol as the Session protocol.** Rejected. It connects one editor to one agent and defines only a stdio transport today. It has no Hives, queues, reconnect cursors, git, terminals or settings. It could later be an optional adapter at the Session Control boundary, like the Codex protocol adapter.

## Consequences

- The Host opens a network listener only when the person turns network access on. ADR 0030 rejected a TCP listener as the default local path and left remote control to "an explicit separately authenticated adapter". The Network Session transport is that adapter, and the Local Session transport is unchanged.
- Host UI commands (settings, MCP, extensions, worktrees) are accepted only from `gui:local-user` today. A Paired client with full authority needs them, so they join the capability vocabulary.
- For the length of the Compatibility window every Session protocol change has to stay readable by older Hosts, tested against real old builds. The protocol accepts exactly one revision today.
- How a fork and its original match under Repository identity is left to the implementation.
- The Environment's key is what stops another computer posing as it. Revoking a Paired client and re-issuing the key have to be easy.
- Two spikes come first: the direct-connection libraries in the standalone Host on every platform, and the streamed preview.

## Decided when stage 2 starts

- **Whether an Environment keeps its computer awake**, and when. A sleeping laptop cannot be reached.
- **Tailscale built into the Host.** Rex's server joins a tailnet as its own device, so the machine needs no Tailscale install. Our plan so far is a helper around an installed Tailscale.
- **A Host that describes its own commands.** Rex's CLI and scripting build themselves from the API description of the server they are connected to, so they always match it. That could let the `openwaggle` command work with an older or newer Host, alongside the Compatibility window.
- **Paths that assume one disk.** Attachments, the project folder picker, the Agent-definition source picker and inline visualization content pass a path between the app and the Host today. A remote client needs to upload bytes and browse the Host's folders.
- **What Open in editor, Reveal and Delete mean on a remote Environment.** The first two act on the client's desktop, and a server has no Trash.
- **Which settings belong to the client and which to the Environment.** Browser preview profiles are stored in Host settings and used by the client's tabs, and syntax themes are the reverse case.
- **Whether a client can turn start at boot on or off for a remote Host**, and whose `gh` files feedback.

