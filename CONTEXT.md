# OpenWaggle Context

OpenWaggle is an Electron desktop coding-agent workspace built on Pi. This glossary captures product-domain language that should stay stable across planning, issues, docs, and implementation.

In user-facing docs (`website/src/content/docs/`), write the glossary's ordinary nouns in lowercase (session, run, worker, follow-up, steering, delegation, workspace, project, branch) and keep capitals only for names (OpenWaggle, Pi, Hive, Queen, Waggle, Session Host) and UI labels spelled as the app shows them (ADR 0061). Code, issues, ADRs, and agent-facing text keep the capitalised terms below.

Unless a statement is explicitly labelled as current implementation, this glossary describes the agreed product model. The Session Host cutover implements the Session Control, Hive, and native Hive-tool model below; since ADR 0053 the tool, CLI and MCP tool are named `hive`, `openwaggle hive` and `openwaggle_hive`, and their former `sessions` names are not accepted. Older entries that describe the pre-cutover runtime are historical context.

## Language

**Codex parity baseline**:
The normative observable behavior OpenWaggle follows for sessions, subagents, workspace placement, lifecycle, steering, queues, CLI coordination, and user-visible activity whenever Codex defines that behavior.
_Avoid_: Codex-inspired, approximate parity, similar UX

**Codex protocol adapter**:
An optional boundary adapter that translates a negotiated supported subset of Codex App Server JSON-RPC thread and turn operations into Session Control without making Codex wire types part of OpenWaggle's domain or persistence model.
_Avoid_: Session Control protocol, direct Codex storage, parity requirement

**OpenWaggle MCP integration**:
The complete first-party product capability through which OpenWaggle consumes and optionally serves the Model Context Protocol.
_Avoid_: Pi MCP extension, MCP plugin

**Pi portability**:
The promise that OpenWaggle is the GUI for the Pi ecosystem: everything a Pi coding-agent user carries, including configuration, logins, MCP servers, extensions and packages, skills, prompts, context files, and existing Pi sessions, works in OpenWaggle unchanged, and OpenWaggle supports every capability the Pi coding agent supports.
_Avoid_: Pi import, Pi compatibility mode, partial Pi support

**Agent harness**:
The program that runs an agent's loop for a Session, such as Pi, the only one OpenWaggle uses today.
_Avoid_: agent runtime, kernel, agent backend, provider (that is a model provider or a **Memory provider**)

**Discovered Pi session**:
A Pi session created outside OpenWaggle, such as by the `pi` CLI, whose working directory is an OpenWaggle project or a folder inside it, listed in that project as an ordinary Session that keeps using the same Pi session file.
_Avoid_: imported session, Pi session import, Session discovery (which is search)

**Prompt image normalization**:
Pi's own resizing and re-encoding of every image a prompt carries, to the inline image budget of the selected model. OpenWaggle hands the image over and normalizes nothing itself; it only decodes a format Pi cannot read, so an image Pi could not carry still reaches the model intact.
_Avoid_: OpenWaggle image resize, attachment downscale, duplicated normalization

**Inline image budget**:
The limits one model declares for a single prompt image: its largest base64 payload, its largest dimensions, and how many images one message or one request may carry. OpenWaggle reads them from Pi's own model metadata and never invents its own.
_Avoid_: attachment size limit, global image cap, OpenWaggle image registry

**Pi continuation choice**:
A person's answer, when they send from the composer in a Session the `pi` CLI wrote to last, to continue it in OpenWaggle or keep running it in pi; it may be remembered for one project, for that person only.
_Avoid_: session takeover, Pi lock

**Pi MCP parity**:
The guarantee that a user or project already configured for Pi's MCP support works unchanged in OpenWaggle: the same configuration files, server and tool names, exposure meanings, and model-facing tools.
_Avoid_: MCP import, Pi-compatible MCP, partial parity

**MCP migration**:
The one-time, silent conversion of OpenWaggle's older MCP files to Pi's entry format at upgrade. It keeps every server as on or off as it was, for every project OpenWaggle knew then (settings and Sessions' projects), by writing `enabled` overrides into OpenWaggle's files, and carries an old MCP-off Session switch over to the **Session MCP switch**.
_Avoid_: MCP import, trust migration

**MCP runtime**:
Pi's built-in MCP extension running inside each OpenWaggle Pi session, with OpenWaggle supplying its transports, credential store, browser opening, and configuration writes.
_Avoid_: MCP agent loop, OpenWaggle MCP client, second MCP implementation

**MCP effective configuration**:
The server list Pi's MCP extension receives after merging the five MCP files, with the file that defines each server and the file that overrides it.
_Avoid_: merged mcp.json, Pi settings

**Codemode**:
Pi's sandboxed script tool through which the model calls several tools in one step, with only the script's output entering model context and every child call passing the normal tool approval. It is on by default for every Session, not only when MCP servers are configured, and the user can turn it off.
_Avoid_: MCP orchestration, `mcp_run`, Code Mode as a provider feature

**Tool search**:
Pi's `tool_search` tool that finds deferred tools and declares them to the model for the rest of the branch.
_Avoid_: MCP gateway, MCP discovery handle

**MCP exposure**:
The Pi-defined way a server's tools reach the model: `codemode`, `deferred`, `direct`, or `hidden`, set per server and overridable per tool.
_Avoid_: MCP direct exposure as a separate opt-in, MCP capability handle

**Session MCP switch**:
Session state that turns MCP off for one Session: its Runs start no MCP servers and its open servers close. A new Session is on unless it comes from a Session that is off: a fork or copy, a Worker, and a root a Session's agent launches start with that Session's switch, while a Session the user creates or launches starts on. The one-time migration carried an old off switch over; the composer's + menu shows it as "Use MCP servers" and turns it back on. It changes no MCP file.
_Avoid_: global MCP switch, MCP off, per-Session MCP file

**MCP compatibility module**:
An isolated implementation of deprecated or vendor-specific protocol behavior that cannot weaken modern MCP defaults.
_Avoid_: silent legacy fallback

**MCP catalog**:
The curated first-party list of recommended servers offered for one-click install as an ordinary entry in OpenWaggle's MCP file for the chosen scope.
_Avoid_: marketplace, plugin store, trust tier

**MCP App host**:
The sandboxed OpenWaggle-owned container and JSON-RPC bridge for standard `ui://` MCP Apps.
_Avoid_: extension runtime, trusted webview

**OpenWaggle MCP server profile**:
The authenticated, revocable set of projects, session operations, agent capabilities, rates, and approval delegation exposed by `openwaggle mcp serve` to one caller. It is a **CLI client profile** named with `--profile`, narrowed by the server's `--grant` and scope flags, or with `--owner` the desktop user's authority narrowed the same way; `--profile` is never a mere label.
_Avoid_: inherited desktop permissions

**Session Control**:
The first-party OpenWaggle domain service through which authorized agents or adapters list, read, create, fork, steer, wait for, interrupt, hand off, and organize sessions.
_Avoid_: MCP-owned sessions, loopback MCP orchestration

**Environment**:
One user's OpenWaggle state on one computer (its projects, Sessions, Workspaces and credentials), which a client connects to and which exactly one **Session Host** serves. A client may be connected to several.
_Avoid_: server, machine, remote, Session environment mode (that is **Workspace kind**)

**Environment identity**:
The stable identifier an **Environment** creates once and keeps across restarts, address changes and renames. It is never derived from a hostname, network address or hardware.
_Avoid_: machine ID, hostname, Host instance (that changes on every Session Host start)

**Environment name**:
The label people see for an **Environment**. It defaults to the computer's name, can be changed, and plays no part in authorization.
_Avoid_: hostname, Environment identity

**Pairing link**:
A one-time, expiring secret an **Environment** issues so that one client can become a **Paired client**. It is spent on first use and is never shown again after it is created.
_Avoid_: invite, access token, password

**Paired client**:
A desktop or browser client holding its own revocable credential for one **Environment**, obtained by redeeming a **Pairing link** or through **Client approval**. It has the local desktop app's full authority unless the pairing was narrowed to chosen capabilities and projects.
_Avoid_: device (one device can hold several), CLI client profile (a local tool's identity), Local-user identity (proved by the operating system, not by pairing)

**Repository identity**:
What makes project folders on different **Environments** the same project: the Git repository they are clones of, known by its `origin` remote when that is written in a plain, canonical form and names a host whose name says it is the same machine from every Environment. Any other remote, or none, leaves the repository known only by its common git directory, so it is never the same project as a folder on another Environment. When unsure, two folders stay separate projects: a missed merge is fixable, a wrong one is not. A host is judged by its name alone, so a private DNS name or an ssh_config alias with a dot that names different machines on different Environments still gives the same Repository identity, and two unrelated repositories behind it can look like one project. A folder name never decides it, and a folder that is not a Git repository has none.
_Avoid_: project name, project path (that identifies a project inside one Environment)

**OpenWaggle Portal**:
The hosted service that introduces a person's clients to their **Environments** so they connect from any network without setup. Traffic is sealed end to end between client and Environment, so the service cannot read it, and it admits no client to an Environment without **Client approval**.
_Avoid_: portal (unqualified or lowercase), Connect, Remote, relay (only its fallback path), cloud (agents never run on it)

**Route**:
One way a client reaches an **Environment**: a direct address, Tailscale, SSH, or **OpenWaggle Portal**. A route is an untrusted hint, never an identity: the client checks the **Environment identity** before it sends a credential, and an Environment may have several routes that are tried in order.
_Avoid_: endpoint, connection (a connection is what a route produces), host address

**Sealed connection**:
A connection encrypted between a client and an **Environment** with keys only those two hold, so nothing that carries it, including **OpenWaggle Portal** and its relay, can read it. Connections through Portal are sealed from its first release; the other **Routes** rely on their own encryption until sealing covers every route.
_Avoid_: encrypted connection (HTTPS to a relay is encrypted and still readable by the relay), secure connection

**Portal plan**:
The set of limits an **OpenWaggle account** has on **OpenWaggle Portal**: how many **Environments** it may link and its **Relay allowance**. Every account has one from the start; "Free" is the only plan until a paid one is decided. Limits are data on the Portal that the app reads, never values built into the app.
_Avoid_: tier, subscription (no plan is paid for yet), quota

**Relay allowance**:
The relay data a **Portal plan** carries at full speed each month. Past it the relay slows to a speed that still carries conversations and terminals. Direct connections never count towards it and are never limited.
_Avoid_: bandwidth cap, data cap (the relay slows, it does not cut off)

**Relay ceiling**:
The most relay data **OpenWaggle Portal** carries in a month across all accounts, set by the project so its cost cannot pass a chosen amount. When it is reached, the relay slows for accounts on the Free plan until the month ends.
_Avoid_: budget (the ceiling is what enforces one), global quota

**OpenWaggle account**:
The identity a person signs in to **OpenWaggle Portal** with, so that their clients can find and reach their **Environments** without network setup. Signing in alone opens no Environment; that takes **Client approval**.
_Avoid_: account (unqualified, it collides with **Provider account**), login, profile

**Client approval**:
The one-time confirmation, given at the **Environment** or from an existing **Paired client**, that turns a client signed in to the same **OpenWaggle account** into a **Paired client** of that Environment.
_Avoid_: device approval, authorization request (that holds a run), pairing (that redeems a **Pairing link**)

**Session Host**:
The single OpenWaggle process that serves one **Environment**: it owns Session Control, live agent runs, durable Follow-up queues, and their ordered live event stream.
_Avoid_: Electron window process, CLI daemon, MCP session server, Environment (the Host is the process, the Environment is what it serves)

**Session protocol**:
The versioned commands, subscriptions, canonical snapshots and bounded **Session event cursors** a client speaks to a **Session Host**. It is the same on every connection; what differs between transports is who is trusted and why.
_Avoid_: Local Session protocol (it is not only local), host API, WebSocket API

**Local Session transport**:
The authenticated full-duplex connection that carries the **Session protocol** between out-of-process OpenWaggle clients and the Session Host on the same computer, trusted through the operating system's peer user identity.
_Avoid_: WebSocket API, database coordination, loopback MCP

**Network Session transport**:
The connection that carries the **Session protocol** between a **Paired client** and a Session Host over a **Route**, trusted through pairing and never through the operating system's peer identity.
_Avoid_: remote API, WebSocket API (a WebSocket is one carrier), Local Session transport

**Hive tool**:
The compact capability-scoped Pi-native surface, named `hive`, through which an OpenWaggle-hosted agent invokes Session Control: coordinating its Workers first, and reaching other authorized Sessions in service of that work.
_Avoid_: Sessions tool, CLI shell command, loopback MCP tool, parallel session runtime

**Session Control contract version**:
The declared schema revision of a Session Control boundary adapter's commands, results, events, and errors, used to reject incompatible mutation semantics rather than reinterpret them silently.
_Avoid_: host protocol revision, database schema version, app version

**Session creation**:
An operation that creates an idle configured session without starting an agent run.
_Avoid_: spawn, run start

**Session launch**:
An atomic operation that creates an independent root Session and starts its initial agent Run from one objective.
_Avoid_: Session spawn, create then start, root spawn

**Session spawn**:
An atomic operation that creates a configured session and starts its initial agent run from one objective.
_Avoid_: create then submit, subagent process

**Spawn lineage**:
The immutable parent-session, parent-run, child-session, depth, and origin relationship created by a Session spawn.
_Avoid_: session folder, caller label

**Hive**:
The user-facing and agent-facing name for the complete family of Sessions connected through Spawn lineage from one root Session.
_Avoid_: process pool, hidden agent group, Workspace

**Queen Session**:
The single root Session of a Hive, named for originating the Hive rather than for commanding its descendants.
_Avoid_: every parent Session, privileged Session, supervisor process

**Worker Session**:
Any non-root Session in a Hive, including one that is itself the parent of further Worker Sessions.
_Avoid_: disposable subagent, sub-agent, subagent, child process, leaf Session

**Delegation Contract**:
The durable objective-bearing agreement attached to a Session spawn that progressively records the assigned outcome, scope claims, deliverables, acceptance criteria, dependencies, and completion evidence.
_Avoid_: spawn prompt, child transcript, session status, task label

**Delegation specification**:
An immutable revision of a Delegation Contract's objective, deliverables, acceptance criteria, and dependencies against which one submission may be reviewed.
_Avoid_: mutable prompt, child-authored assignment, current session instructions

**Delegation state**:
The lifecycle classification of an unresolved, reviewable, accepted, or cancelled Delegation Contract independently of its child Session and Run states.
_Avoid_: child status, run phase, Active/Done group

**Next actor**:
Who must act next on a Hive member: `user` (the person), `parent` (the agent that spawned it), `worker` (the Worker itself) or `none` (the Delegation is closed), derived from its **Delegation state**, why it needs attention, any request it parked for the person, and whether its parent will pick it up (ADR 0059).
_Avoid_: owner, assignee, status

**Needs you**:
The only user-facing name for a Hive member whose **Next actor** is the user: a Run parked an approval or a question for the person, or the Worker is **Stuck**.
_Avoid_: needs attention (in user-facing UI), You, Needs input

**Stuck**:
A Worker whose last Run failed or was interrupted, or that asked its parent for help, while its parent has no active Run and nothing queued to deliver, so no agent will pick it up.
_Avoid_: blocked, failed Worker, dead Worker

**Running Workers**:
The Workers below a Session, at any depth and pinned or not, that have an active or connecting Run right now. Every parent Session has them, a Queen and a Worker that spawned Workers alike; for a Queen they are the whole Hive apart from herself. They describe Runs, not **Delegation state**: a Worker whose Delegation is still `working` but has no active Run is not running, and queued Follow-ups do not count until their Run starts. User-facing text says "running" for this, never "working", which names the **Next actor** group.
_Avoid_: Workers working, active Workers, busy Hive

**Done below**:
A parent Session's finished-while-away state: the last Run in that Session or anywhere below it ended after the person last visited that Session. Visiting the Session clears it; visiting one of its Workers does not. A failed last Worker Run still reads as done on the parent, because that Worker reaches the person through **Needs you** or waits for its parent.
_Avoid_: Hive completed, all Workers accepted

**Delegation submission**:
An immutable revisioned result and evidence set offered by a child or captured by the Session Host for review against one Delegation Contract.
_Avoid_: final message, mutable result, acceptance

**Delegation evidence**:
A provenance-bearing bounded reference supporting a Delegation submission through an observed command, Workspace diff, artifact, source reference, or explicitly asserted note.
_Avoid_: copied log, unlabelled claim, mutable attachment

**Delegation verification**:
An immutable reviewer-authored result against one exact Delegation submission, recording a `passed`, `failed`, or `inconclusive` outcome and bounded verification evidence without accepting the contract implicitly.
_Avoid_: acceptance alias, hidden test rerun, mutable check result, self-verification

**Delegation scope claim**:
A mutable advisory declaration of the Workspace resources a child expects to read or write while fulfilling one Delegation Contract.
_Avoid_: filesystem permission, lock, ownership, sandbox rule

**Delegation claim target**:
The typed Workspace-relative file, Workspace-relative directory tree, or namespaced logical resource named by a Delegation scope claim.
_Avoid_: arbitrary glob, absolute path, unresolved alias

**Delegation conflict**:
The durable advisory evidence that two active write Delegation scope claims intersect in one live Workspace or across related repository Workspaces.
_Avoid_: filesystem lock, merge conflict, permission denial

**Undeclared write observation**:
The durable advisory evidence that a write attributable to one isolated Worker turn changed a Workspace path outside every write claim in that Delegation's latest claim revision.
_Avoid_: permission violation, inferred shared-worktree authorship, blocked write

**Delegation dependency**:
An acyclic relationship requiring another Delegation Contract to reach a declared review condition before the dependent contract may be accepted.
_Avoid_: hidden run queue, session dependency, automatic spawn ordering

**Derived child-management grant**:
The non-escalating capability grant returned to a spawning agent for authorized control of the newly spawned child session.
_Avoid_: inherited target permissions, workspace-wide grant

**Spawn profile inheritance**:
The resolution of a new child session's execution profile from the parent's live profile plus authorized child-specific specialization.
_Avoid_: permission inheritance, caller profile transfer

**Launch profile seeding**:
The resolution of an independent root Session's non-authority execution defaults from its initiating context without creating parent lineage or transferring a management grant.
_Avoid_: Spawn profile inheritance, authorization inheritance, root specialization

**Agent definition**:
An optional user- or project-scoped named specialization selectable for one Session launch or spawn, containing its purpose, Agent instructions, and permitted execution-profile defaults without defining lineage or a multi-agent workflow.
_Avoid_: Worker Session, Queen Session, required agent class, Waggle preset, CLI client profile, session template

**Agent instructions**:
The reusable agent-level instruction layer supplied by an Agent definition's Markdown body, kept separate from the per-invocation Delegation task and mapped by the runtime adapter to the provider's appropriate system or developer instruction mechanism.
_Avoid_: Delegation task, concatenated spawn prompt, permission grant

**Agent definition document**:
The canonical Markdown file whose strictly validated YAML frontmatter configures one Agent definition and whose Markdown body supplies its Agent instructions.
_Avoid_: agent JSON, Codex TOML layer, executable Markdown, prompt template

**Agent definition schema**:
The published versioned JSON Schema and semantic validation contract for OpenWaggle Agent-definition frontmatter and Markdown-body requirements.
_Avoid_: parser implementation, example file, foreign agent schema

**Agent definition import plan**:
The non-mutating conversion result that maps one recognized foreign agent definition into the OpenWaggle schema and reports every mapped, defaulted, dropped, incompatible, and user-choice field before writing.
_Avoid_: file copy, best-effort parse, automatic discovery

**Imported Agent snapshot**:
The canonical OpenWaggle Agent definition created from one foreign definition with source tool, source path, source digest, importer version, and refresh baseline recorded as provenance rather than a live link.
_Avoid_: synchronized agent file, foreign definition proxy, watched import

**Agent role selection**:
The optional choice of an Agent definition for one Session launch or spawn, resolved by stable name before its effective execution profile is produced.
_Avoid_: Waggle invocation, model override, caller identity

**Resolved Agent snapshot**:
The immutable validated Agent-definition content and provenance captured when one Session launch or spawn is accepted, including its stable name, source scope, schema version, source digest, instructions, and effective specialization.
_Avoid_: live Agent definition, Imported Agent snapshot, agent file reference

**Agent definition discovery**:
The bounded on-demand listing or search of authorized Agent-definition names, descriptions, and scopes without injecting every definition into each agent Run.
_Avoid_: automatic prompt injection, eager definition loading, foreign-agent discovery

**Agents page**:
The **Sidebar page** for listing, validating, creating, editing, duplicating, importing, and deleting project- and user-scoped Agent definition documents while leaving their Markdown files canonical.
_Avoid_: Agent definitions settings surface (it left Settings in ADR 0093), session sidebar section, Agent role picker, proprietary definition database

**Parent concurrency limit**:
The user-configurable maximum number of child sessions that one parent session may have running concurrently.
_Avoid_: hard-coded worker count, host-wide limit, queued spawn count

**Host run ceiling**:
The app-global user-configurable maximum number of active runs of agents' work owned by one Session Host: the runs of Workers some parent spawned and of top-level sessions an agent, a client profile or a **Scheduled task** firing an agent's work created, launched or forked, and a run an agent, a client profile or such a task starts in a session the person made. The person's runs in sessions the person made never count toward it, and a run the person starts is never refused by it. Settings calls it **Active Workers**.
_Avoid_: workspace limit, provider rate limit, session count, hidden run queue, limit on the person's sessions

**Live orchestration smoke suite**:
The mandatory pre-release QA workflow that uses a real configured model provider to prove multi-session spawning, control, event projection, and completion across the OpenWaggle agent, GUI, CLI, and external MCP boundaries.
_Avoid_: ordinary CI, mocked integration test, manual happy-path note

**Hive activity surface**:
The Session Hub's one-row summary of a Session's Hive: its role, Worker count and attention, opening the **Hive panel**, which is the complete list of Workers in a Hive. A Queen Session's sidebar card may additionally expand a bounded inline drawer showing only active Workers that matter right now (**Needs you** and **Running Workers**), linking to the Hive panel for the full list.
_Avoid_: child activity surface, subagent store, hidden session list, child transcript copy, full sidebar Worker list

**Session identity header**:
The persistent top-of-session title and metadata surface that identifies the selected Session's Hive role and optional Resolved Agent snapshot without becoming a navigation or management panel.
_Avoid_: Hive activity surface, Session sidebar row, Agents page

**Agent Session identity context**:
The small host-authored per-Run context that tells an agent its Session identity, Hive role and immediate parent, Resolved Agent snapshot name, current Workspace binding, and effective Session Control operations.
_Avoid_: eager Hive transcript, child-session prompt injection, Agent instructions, user-authored identity claim

**Orchestration update**:
An OpenWaggle-authored model-visible report of child-session progress or completion delivered to its parent workflow. Each one is its own entry, delivered in the order it happened: a submission, an end-of-turn reply, a failed Run or a request for help never replaces an earlier one, and each names what it is and the Run it came from.
_Avoid_: user message, steering message, follow-up message

**Cross-session report**:
An explicitly authored durable model-visible context item routed from one Session to authorized lineage targets without steering, interrupting, or reopening a Run or changing a Delegation Contract. A passive report waits for the target's next model request or Run (except from an `accepted` or `ready_for_review` Worker to its idle parent or Queen once that Run ends); passing `wake: true` or `requestReply: true` from a non-cancelled Worker wakes its idle parent or Queen immediately.
_Avoid_: Message submission, Orchestration update, Delegation submission, broadcast by implication

**Session wait**:
A bounded operation that returns when one target session reaches a requested condition or the wait timeout expires.
_Avoid_: subscription, polling loop, watch

**Session subscription**:
A persistent live event feed from the Session Host for authorized session targets, with only bounded recent-event replay.
_Avoid_: wait, WebSocket, renderer listener

**Session event cursor**:
A host-instance-scoped position in the Session Host's bounded recent-event replay window, used to bridge snapshot-to-subscription and short connection gaps rather than as durable history.
_Avoid_: transcript cursor, permanent replay offset, database log position

**Session resynchronization**:
The recovery path that discards a client's stale projection and rebuilds it from canonical Session state and paginated history after its Session event cursor is unavailable.
_Avoid_: replaying the run, restarting the session, best-effort continuation

**Session watch**:
The CLI presentation of a Session subscription as a continuous human-readable or structured event stream.
_Avoid_: wait, tailing session files

**Session title**:
The short, stable recognition label a person uses to find a Session again, set near its start and changed afterwards only by an explicit user rename or **Title regeneration**.
_Avoid_: topic summary, live summary, first prompt, session name (Pi's term for the same field)

**Session link**:
A shareable link that names one Session by its stable identity, so a person can open that Session in OpenWaggle and another Session's agent can address it.
_Avoid_: session ID copy, thread link, chat deep link, session URL

**Provisional title**:
The trimmed first message, or a Worker's trimmed Delegation objective, shown as a **Session title** until a generated one replaces it, and kept when generation is unavailable or fails.
_Avoid_: title seed, fallback title, default title (that is "New session")

**Title refinement**:
The single automatic regeneration of a generated **Session title** after the first completed turn, owed when the first generation could not name the request: the model flagged it as too vague, gave no usable title, or failed, or the first message was only an attachment.
_Avoid_: retitling, title drift, live title

**Title regeneration**:
A user-requested generation of a new **Session title** from the Session's whole history, applied directly and superseded if the title changes while it runs.
_Avoid_: title suggestion, auto-retitle, refresh title

**Title model**:
The model that generates **Session titles**: Automatic by default, meaning the cheapest available model from the Session's own provider; a model the user selects; or Off, which leaves **Provisional titles** in place.
_Avoid_: small model, utility model, text generation model

**Session discovery text**:
The compact searchable description of a session formed from its title, initial objective, and current preview.
_Avoid_: transcript, full session content, hydrated session

**Session discovery**:
The read-only operation that finds authorized sessions through hybrid lexical and semantic retrieval over Session discovery text and metadata without loading, resuming, or subscribing to them.
_Avoid_: transcript search, session read, sidebar filter

**Session conversation view**:
The read projection combining a Session tree with its selected active branch, selected node, branch state, and resulting transcript path for navigation and rendering.
_Avoid_: Session workspace, execution workspace, transcript read snapshot

**Session catalog scope**:
The explicit `working-path`, `project`, or `all` boundary applied before authorized session listing or discovery: the caller's resolved current Working path, every Workspace in its repository project, or the complete authorized catalog. An agent's `hive search` without one looks at every Chat from a Chat and at its project otherwise; the caller's reach still bounds it.
_Avoid_: authorization scope, transcript scope, implicit global search

**Session discovery mode**:
The caller-selected hybrid, lexical, or semantic retrieval policy for one Session discovery query.
_Avoid_: search provider, ranking preset, fuzzy-search flag

**Semantic discovery readiness**:
The reported availability and freshness of the local embedding model and semantic projection used by Session discovery.
_Avoid_: model download spinner, search enabled flag, vector database status

**Semantic discovery preparation**:
The observable background operation that downloads, validates, loads, or rebuilds the resources required for semantic Session discovery.
_Avoid_: search request, implicit retry loop, model installer

**Semantic discovery snapshot**:
The latest published set of session embeddings and model revision available for semantic Session discovery.
_Avoid_: live transcript index, search cache, database snapshot

**Session discovery evidence**:
The bounded authorized explanation of a discovery result's match kind, matched fields, snippet, rank, and semantic freshness.
_Avoid_: raw relevance score, ranking trace, transcript excerpt

**Session discovery window**:
The bounded relevance-ranked set selected from the complete authorized session corpus for one Session discovery query.
_Avoid_: exhaustive session list, search page, vector candidate set

**Session discovery cursor**:
The opaque caller-bound position within one immutable short-lived Session discovery window.
_Avoid_: list offset, reusable page token, database cursor

**Session read**:
The read-only retrieval of one session's metadata, model and thinking level, runtime state, queue summary, lineage, semantic status, and optionally a bounded transcript slice.
_Avoid_: session resume, subscription, full-history response

**Transcript read snapshot**:
The stable authorized transcript scope and high-water mark through which every matching turn and item can be traversed with bounded pages.
_Avoid_: transcript window, session export, live subscription

**Transcript turn**:
The durable transcript grouping corresponding to one OpenWaggle run from accepted start through terminal outcome.
_Avoid_: user message, assistant response, Pi entry

**Transcript item**:
One ordered durable message, tool activity, interaction, state change, or outcome belonging to a Transcript turn.
_Avoid_: turn, rendered message bubble, raw stream chunk

**Transcript item view**:
The none, summary, or full content depth requested for Transcript items returned with Transcript turns.
_Avoid_: transcript filter, export format, renderer mode

**Transcript search**:
The read-only operation that searches authorized conversational content beyond Session discovery text. An agent's `hive search` runs it by default, archived Sessions included, so past Sessions serve as history (#622); the CLI and MCP run it on request.
_Avoid_: session discovery, session read, semantic memory

**Transcript search scope**:
The caller-selected classes of authorized Transcript item content eligible for one Transcript search.
_Avoid_: branch scope, session capability, item view

**Semantic transcript projection**:
The lazily prepared target-scoped embedding index whose matches reference exact Transcript turn and item ranges.
_Avoid_: global transcript vector store, Session discovery embedding, transcript summary

**Semantic transcript storage policy**:
The durable bounded-cache policy that leases active Semantic transcript projections, expires inactive scopes, evicts them by least-recent access, and reports partial coverage when an admitted scope exceeds its node, vector-byte, queue, or per-Session limits.
_Avoid_: transcript retention policy, semantic completeness guarantee, unbounded vector cache

**Session export**:
The schema-versioned streamed representation of an authorized session read snapshot as canonical JSONL, readable Markdown, or a resource bundle.
_Avoid_: Pi session file, database backup, transcript read

**Session export bundle**:
The portable manifest, canonical JSONL, and explicitly included authorized resources with integrity metadata.
_Avoid_: project archive, worktree export, raw attachments folder

**Export redaction profile**:
The explicit named transformation that removes or replaces selected authorized export content and records every change in the manifest.
_Avoid_: silent secret filtering, read authorization, lossy format

**Session export operation**:
The durable Session Host work record that produces a destination file or bundle independently of the initiating client connection.
_Avoid_: stdout stream, agent run

**Hive CLI**:
The stable `openwaggle hive` command family through which people and external agentic tools invoke Session Control. It mirrors the **Hive tool**: each tool action is a `hive` subcommand of the same name, Delegation and Agent-definition discovery included, except Scheduled task actions, which keep `openwaggle schedules` (ADR 0053 amendment).
_Avoid_: Sessions CLI, Delegations CLI, session shell, Pi CLI, MCP session client

**Access CLI**:
The administrative `openwaggle access` command family for user-authorized management of optional local caller identities and credentials outside Session Control.
_Avoid_: sessions access command, authentication daemon, project policy file

**Hive CLI machine output**:
The schema-versioned JSON or JSONL response contract emitted only when explicitly requested by a Hive CLI caller.
_Avoid_: TTY detection, parsed human output, mixed progress stream

**Hive CLI message input**:
The single explicit text, stdin, UTF-8 file, typed request, or attachment-bearing source selected for one messaging command.
_Avoid_: implicit prompt, inferred pipe, shell-history message

**CLI client profile**:
An optional named revocable caller identity, credential, capability grants, and project or session scopes used when a local tool needs less authority or separate attribution than the Local-user identity.
_Avoid_: shell user, model profile, MCP server profile

**Local-user identity**:
The zero-setup Session Host caller identity assigned to a CLI connection whose OS peer credentials match the signed-in OpenWaggle user.
_Avoid_: machine ID, implicit named profile, hardware fingerprint

**CLI client profile revocation**:
The emergency invalidation of a CLI client profile, its live connections, and every active or queued authority chain derived from it without deleting the sessions or transcripts it created.
_Avoid_: ceiling reduction, session deletion, credential rotation

**Profile-management envelope**:
The maximum capabilities, targets, and Authorization ceiling within which a named caller holding `access:profiles` may administer other restricted CLI profiles.
_Avoid_: unrestricted profile admin, caller policy, session grant

**Same-user hostile-process boundary**:
The explicit limit of CLI client profile isolation: OpenWaggle does not claim to contain a hostile process that already has unrestricted access to the user's account, processes, filesystem, and credential material.
_Avoid_: local sandbox, profile escape guarantee, OS-user isolation

**Bundled CLI shim**:
The user-installed `openwaggle` command that delegates to the exact packaged OpenWaggle executable and version that owns the Session Host protocol.
_Avoid_: standalone npm CLI, copied Electron binary, shell alias

**Session Host handoff**:
The negotiated drain and ownership transfer from an idle older Session Host to a compatible newer installed version.
_Avoid_: force restart, parallel host, app relaunch

**Session Host loss**:
The unexpected termination of the Session Host that interrupts owned live runs without proving whether their external side effects completed.
_Avoid_: run failure, graceful shutdown, host handoff

**Stale Session Host**:
A **Session Host** that still runs but can no longer look up its own user, because the macOS login it started in has ended. Work it starts cannot reach git remotes, GitHub or stored accounts. A Host from another login that still works is not stale.
_Avoid_: old Host (an older version, see **Session Host handoff**), dead Host, unreachable Host

**Session Host restart**:
Ending the running **Session Host** on the person's request and leaving a fresh one from their current login. It interrupts active runs, and a Host that does not exit in time is killed, which is a **Session Host loss** for the runs it still had.
_Avoid_: force restart, Session Host handoff, app relaunch

**Session Host cutover migration**:
The one-time alpha migration that builds and validates the complete canonical Session Host database from the previous OpenWaggle database, then atomically installs it without maintaining legacy read or write paths.
_Avoid_: lazy backfill, dual read, compatibility shim, database reset

**Session Host cutover change**:
The single integration pull request and alpha release that removes the development gate and ships the Session Host, full migration, Session Control adapters, Codex-parity surfaces, documentation, and complete verification together.
_Avoid_: feature train, partial rollout, permanent feature flag, compatibility release

**Pre-cutover recovery copy**:
The previous canonical OpenWaggle database retained after successful Session Host migration until the user explicitly removes it, used only by an explicit loss-aware recovery operation.
_Avoid_: automatic rollback, live replica, legacy read store

**Session capability grant**:
A caller-, operation-, workspace-, ancestry-, and target-bound authorization to use Session Control without inheriting another session's permissions.
_Avoid_: desktop session permission inheritance

**Follow-up queue**:
The durable ordered session-owned collection of messages waiting to start new runs after the active run reaches an eligible delivery boundary.
_Avoid_: Pi queue, renderer queue, steering queue

**Follow-up message**:
Input retained outside the active run in the Follow-up queue for later delivery as a new run.
If the intended active run settles immediately before an explicit Follow-up is admitted, Session Control atomically starts that input as the next run instead of leaving it stranded in an otherwise runnable queue.
A Follow-up message carries its content (text, attachments, skill or Waggle invocation), not the Session's model or thinking level; its run uses the Session's settings when it starts.
_Avoid_: steering message, deferred steer

**Session thinking level**:
The thinking level a Session's next run uses, kept by Pi with the Session like the Session's model. It can be changed only while the Session has no active run, and is never stored as a project preference. When the desktop user changes it, it also becomes the default for Sessions created afterwards (Pi's global default), without changing any existing Session. New Sessions start from that global default only; a project-level Pi default is never used.
_Avoid_: message thinking level, project thinking preference

**Provider scope**:
One level at which a **Provider restriction** is set: the whole app, a parent folder, or a single project. A project's effective restriction resolves through its scopes from the most specific to the least.
_Avoid_: provider profile, provider group, permission level, project group

**Provider restriction**:
The Pi providers one project permits its Sessions to use, set at a **Provider scope**. A provider may be enabled or disabled at any scope, so a narrower scope can both withdraw and grant a provider, and no scope seals its descendants. The nearest **Provider scope** that mentions a provider decides that provider. A scope may close itself to only the providers it names, refusing every other provider there, including one an outer scope allows; a provider no scope mentions or closes is allowed. A Session's model must resolve to one of them, so a request that names a model from any other provider is refused rather than having its choice silently replaced. It binds every surface that resolves a model for a new Session in that project, and an existing Session from its next Run, leaving only a Run already in flight untouched; the composer shows those providers' models instead of refusing a pick.
_Avoid_: model allowlist (the unit is the provider, not the model), provider filter (a picker is filtered, but a named model is refused), enabled provider (OpenWaggle enables no provider individually)

**Provider rate limit**:
A provider refusing requests for seconds or minutes because too many arrived too fast. Trying again shortly can succeed. One that asks for a wait over 15 minutes is treated as a **Provider usage limit**.
_Avoid_: quota, usage limit

**Provider usage limit**:
The allowance a provider plan grants over a period, such as a ChatGPT or Claude subscription's hourly, weekly or monthly use. It resets on its own; until then the person waits or chooses another connection or model. OpenWaggle never switches for them. A Run it stops takes a **Usage-limit pause**. A **Provider rate limit** whose wait is over 15 minutes counts as one: a Claude subscription's spent window is inferred from that length, not named by the provider.
_Avoid_: quota, rate limit (a usage limit lasts hours, not seconds), credits

**Usage-limit pause**:
What a Run does when a **Provider usage limit** or exhausted **Provider credits** stops it: it waits for the person instead of failing, keeps its run slot, and only a person answers it. The person picks a model to continue on from an empty picker (the allowed models of other providers), waits for the reset when the provider named one, tries again now on the same model, or stops the Run. Continue retries the failed step on the picked model without repeating a tool call. The person may also give a standing answer ahead of time, in Settings: at a usage limit's reset (never for credits) the Run then resumes on the same model, at most once a minute. That setting is the person's answer, not an agent's, and no agent, CLI or MCP client can set it. One notice gathers every Session the same provider's limit paused. A **Provider rate limit** of 15 minutes or less never pauses a Run, and a Waggle Run fails instead (ADR 0092).
_Avoid_: fallback, auto-switch (OpenWaggle never switches the model), quota pause

**Provider credits**:
The money a pay-as-you-go provider account holds, or the spending cap set on it. When it runs out, only paying, raising the cap or choosing another connection or model lets the Run continue.
_Avoid_: quota, usage limit (a usage limit resets without payment)

**Enabled model**:
A model the person has curated into the composer's model picker. OpenWaggle keeps one app-wide list of them, which a project's **Provider restriction** narrows for that project.
_Avoid_: available model (Pi decides what can run from auth and its catalog), allowed model (the allowed unit is the provider), model allowlist

**Default model**:
The model a new Session starts on when nothing more specific names one, chosen deliberately by the person; picking a model for one Session or draft never changes it.
_Avoid_: selected model, last-used model, global model

**Project default model**:
A **Default model** chosen deliberately for one project, which outranks the app-wide **Default model** for new Sessions in that project. It is set either as shared, committed with the project for everyone who opens it, or as personal, kept only for this person on this machine.
_Avoid_: project model, project selected model, project preference model

**Provider rate-limit wait**:
How long a provider asked OpenWaggle to wait after refusing a request as too many, read from its `Retry-After` or reset headers. Pi's retry of that Run waits exactly that long, and every other Run in the Session Host on the same provider connection, the Queen's or a Worker's, holds its next request until the wait is over. A wait over 15 minutes is not retried or shared: a rate limit that long becomes a **Usage-limit pause**, spent credits pause the Run as they always do, and any other refusal ends the Run and says when to try again.
_Avoid_: backoff (Pi's own fixed retry delay), cooldown, quota

**Usage window**:
One limit a provider counts against a plan or key, as the Session Summary's **Usage** section shows it: a period such as 5 hours or a week, with the percent used and when it resets, or a balance with no limit, such as credits. The Session Host reads usage windows from the provider with the credential Pi already holds, never renewing it, and only the rows reach the window. A window is **Near limit** at 80% used and **Limit reached** at 100%.
_Avoid_: quota (one window is not the whole allowance), rate limit (a rate limit is one kind of window), usage (alone: ambiguous with **Usage statistics** and the **Usage & Cost view**)

**Run start**:
An operation that begins a new run from submitted input while the target session is idle.
_Avoid_: send, resume

**Message submission**:
The state-adaptive default operation that either starts an idle session run or appends a Follow-up message without altering an active run.
_Avoid_: steer, replace, ambiguous send

**Steering message**:
Input addressed to a specific active run for incorporation at its next safe model boundary without cancelling the run or creating a new turn.
_Avoid_: replacement prompt, queued follow-up, cancel-and-restart steering

**Steering promotion**:
An operation that converts one selected Follow-up message into a Steering message for the targeted active run.
_Avoid_: queue promotion, move to front

**Undelivered steering message**:
A Steering message its active run has accepted but not yet incorporated. If that run is stopped before incorporating it, it returns to the front of the Follow-up queue as a Follow-up message.
_Avoid_: queued steer, pending follow-up, sent message

**Run replacement**:
An explicit operation that cancels a targeted active run and starts a new run from replacement input.
_Avoid_: steering message, interrupt

**Run interruption**:
An explicit operation that cancels a targeted active run without starting another run.
_Avoid_: pause, replace, steer

**Descendant interruption**:
An explicit operation that interrupts selected active child runs or all active descendants of a parent without changing the durable identity of any involved session.
_Avoid_: parent interruption, profile revocation, session deletion

**Follow-up withdrawal**:
An operation that removes one or more selected Follow-up messages before delivery.
_Avoid_: interrupt, dismiss notification

**Follow-up reordering**:
An operation that changes the relative delivery order of pending Follow-up messages.
_Avoid_: steering promotion, replace

**Follow-up edit**:
An operation that replaces a pending Follow-up message's intent snapshot while preserving its Follow-up identity and queue position. Only the user who queued a Follow-up message can edit it; its Message provenance never changes.
_Avoid_: withdraw and re-queue, replace, steer

**Follow-up adoption**:
An operation by which the desktop user sends a Follow-up message that needs attention because the authority it was queued under was revoked or changed, under the user's own authority. The Follow-up keeps its identity, position, and content; the user becomes its caller and its original author is kept as provenance. An adopted Follow-up carries no Run authorization override and cannot be edited.
_Avoid_: re-authorize, use current access, approve

**Follow-up edit hold**:
A Host-owned, leased state that stops Follow-up queue delivery at the Follow-up message being edited, including every message behind it, until the edit is saved or cancelled or the editing window closes. Leaving the Session keeps the hold and shows it as waiting on the user's edit.
_Avoid_: queue pause, skip, lock

**Follow-up queue pause**:
A state that retains pending Follow-up messages while preventing their automatic delivery.
_Avoid_: interrupt, clear queue

**Follow-up queue resumption**:
An explicit operation that makes a paused Follow-up queue eligible to deliver its next message.
_Avoid_: run start, retry

**Expected run identity**:
The caller-supplied identity of the active run that a run-control operation is allowed to mutate.
_Avoid_: current run hint, session ID

**Follow-up identity**:
The stable identity of one message in a Follow-up queue across callers, retries, and process restarts.
_Avoid_: array index, renderer key

**Follow-up queue revision**:
The monotonic version of a Follow-up queue required to guard operations that mutate queue-wide state or ordering.
_Avoid_: message count, updated timestamp

**Mutation idempotency key**:
The caller-selected retry identity that makes repeated execution of the same authorized mutation produce at most one effect and replay its outcome.
_Avoid_: follow-up identity, request identity, request timestamp

**Follow-up intent snapshot**:
The durable non-authority message content and turn intent captured when a Follow-up message is accepted, and replaced only by a Follow-up edit.
_Avoid_: queue payload, execution profile snapshot

**Target execution profile**:
The target session's effective model, project, tools, MCP, filesystem, network, approval, and credential configuration resolved when a run starts.
_Avoid_: caller profile, inherited permissions

**Message provenance**:
The immutable OpenWaggle-authored attribution that identifies the origin, caller, source session and run, delivery action, and acceptance time of submitted input.
_Avoid_: caller-supplied attribution, message prefix

**Compaction policy**:
The user-configured rule that decides whether and when an active Pi session compacts across models. The active model's declared capabilities select the Compaction mechanism used to satisfy the policy.
_Avoid_: OpenWaggle compactor, universal native compaction

**Automatic compaction threshold**:
The global user preference for the percentage of the active model's advertised context window at which Pi starts automatic compaction. It defaults to 80 percent, applies to every project and session without an override, and may take effect earlier only when required by a safe model or transport limit.
_Avoid_: fixed reserve-token trigger, composer warning threshold, provider-specific threshold, project compaction threshold, session compaction threshold

**Automatic compaction boundary**:
The Codex-compatible safe point at which Pi evaluates the Automatic compaction threshold: before a new turn records its context updates and user message, or after a completed sampling step when tool, model, or queued-input follow-up requires another sampling request. A completed turn does not compact while idle; its next turn performs the pre-turn check. Compaction never interrupts an active model stream.
_Avoid_: background compaction, eager post-turn compaction, mid-stream compaction, incoming-prompt preflight

**Compaction mechanism**:
The Pi-owned strategy used for one compaction: Native compaction when the active model's transport declares Responses Compaction protocol support, or Portable compaction otherwise.
_Avoid_: user-selected provider implementation, hidden quality equivalence

**Compaction projection**:
The replaceable, model-compatible active context produced by a Compaction mechanism from the authoritative append-only Pi session branch. It never deletes or becomes the only representation of the original session entries, and it is never what the transcript shows.
_Avoid_: canonical session record, destructive transcript rewrite

**Compaction marker**:
The transcript row for one durable Pi `compaction` entry ("Context compacted" or "Context automatically compacted"), shown where Pi appended the entry. The transcript keeps the whole conversation before it and every earlier marker; only the model's context starts from the latest compaction's checkpoint.
_Avoid_: compaction divider that hides history, transcript truncation, working-context transcript

**Compaction compatibility identity**:
The model-runtime and transport declaration that determines whether an opaque Native compaction projection can be replayed by the active model. Equality permits replay; a missing or different identity requires Target-model reconstruction.
_Avoid_: model name comparison, provider name comparison, generic Responses support

**Target-model reconstruction**:
The replacement of an incompatible Compaction projection using only the newly selected model and the authoritative Pi session branch. If the target cannot fit the full reconstruction input, Pi removes the oldest complete units from the model-facing attempt until it fits while leaving every source entry durable. Pi installs the replacement only after successful compaction.
_Avoid_: previous-model bridge, destructive branch trimming, incompatible opaque replay

**Native compaction**:
A provider-backed Compaction mechanism that uses the Responses Compaction protocol to preserve model state in an opaque provider item which can be replayed only by a declared compatible model runtime.
_Avoid_: model-independent checkpoint, readable summary, lossless transcript

**Responses Compaction protocol**:
The single native compaction wire contract OpenWaggle supports: a compatible Responses transport accepts the current context window and returns a canonical replacement window containing an opaque compaction item for verbatim replay.
_Avoid_: provider-name allowlist, generic Responses API support, provider-specific compaction protocol

**Portable compaction**:
The provider-independent fallback Compaction mechanism that replaces older active context with a versioned structured handoff plus a recent verbatim tail when the Responses Compaction protocol is unavailable.
_Avoid_: arbitrary prose summary, provider-specific fallback, opaque checkpoint, lossless compaction

**Portable handoff**:
The model-authored part of Portable compaction, using Codex's local handoff contract: current progress and key decisions; important context, constraints, and user preferences; remaining work and clear next steps; and critical data, examples, or references needed to continue. Pi stores it in a versioned provider-independent envelope.
_Avoid_: transcript recap, chain of thought, provider-native summary block, unversioned summary string

**Recent conversation tail**:
The newest provider-independent session entries Pi retains verbatim beside a Portable handoff. Its target is Codex's 20,000 tokens and it has no separate post-compaction percentage target. Pi clamps it lower only when required to fit the active model's hard input allowance beside mandatory context and the Portable handoff. Pi selects complete chronological units newest-first; user and assistant messages remain whole, and each tool call with its result is an indivisible unit that is retained or omitted together.
_Avoid_: model-generated tail, user-message-only tail, independently truncated message, independently truncated tool result, fixed unsafe tail, post-compaction percentage target

**Composer context meter**:
The existing composer indicator of current context usage and the active model's context window. Compaction settings and mechanism details do not add information to this surface.
_Avoid_: compaction configuration control, mechanism badge, automatic compaction threshold marker

**Compaction status strip**:
The existing transient composer surface that reports generic manual, threshold, overflow, or retry activity and offers its current stop action. It does not identify the Compaction mechanism or restate policy settings.
_Avoid_: provider status, mechanism diagnostics, settings summary

**OpenWaggle extension package**:
A first-class local package that can add OpenWaggle desktop contributions and optionally Pi runtime resources.
_Avoid_: plugin, addon

**Development extension fixture**:
An extension package used only for local QA, tests, or demos and never shipped as product content.
_Avoid_: bundled extension

**Extension authoring root**:
A user-writable extension package directory exposed by installed OpenWaggle so users and agents can create or modify extension packages.
_Avoid_: development fixture directory, bundled extension directory

**OpenWaggle desktop contribution**:
A declared addition to an OpenWaggle-owned product surface.
_Avoid_: widget, plugin component

**Agent-loop contribution**:
An OpenWaggle desktop contribution that renders or collects feedback during an active Pi agent loop.
_Avoid_: OpenWaggle tool runtime, custom loop

**Display-only agent-loop contribution**:
An Agent-loop contribution that renders Pi agent-loop progress or results without collecting user feedback.
_Avoid_: passive tool

**Interactive agent-loop contribution**:
An Agent-loop contribution that renders a pending Pi interaction and returns a typed user response to the Pi agent loop.
_Avoid_: direct Pi mutation, renderer callback

**Pi interaction primitive**:
A Pi-native user interaction request such as confirm, select, input, editor, notify, or typed custom.
_Avoid_: extension-defined modal protocol

**Extension interaction schema**:
The public typed request-and-response contract for rendering Pi interaction primitives in OpenWaggle.
_Avoid_: undocumented payload shape

**Agent-loop event DTO**:
An OpenWaggle public data shape that preserves Pi agent-loop semantics for extension renderers without exposing Pi package internals.
_Avoid_: raw Pi SDK type in renderer

**Custom desktop interaction**:
A typed OpenWaggle rendering of a Pi custom interaction request for cases not covered by standard Pi interaction primitives.
_Avoid_: Pi TUI component in Electron

**Agent-loop fallback renderer**:
An OpenWaggle-owned renderer used when an Agent-loop contribution is missing, disabled, unsupported, or fails.
_Avoid_: silent failure, hanging tool UI

**Agent-loop binding identity**:
The Pi-native tool name or custom message type that an Agent-loop contribution renders.
_Avoid_: renderer-only event name, OpenWaggle tool id

**Extension contribution surface**:
The OpenWaggle-owned place where an extension contribution appears, such as a route, side panel, dialog, settings section, transcript card, or status widget.
_Avoid_: lane, slot

**Extension contribution container**:
The OpenWaggle-owned shell around mounted extension content, including placement, chrome, sizing, docking, and persistence rules.
_Avoid_: extension-owned shell

**Extension contribution runtime**:
The execution model OpenWaggle uses to load and mount a visual extension contribution.
_Avoid_: lane

**Extension execution placement**:
The runtime location where a visual extension contribution runs, such as the OpenWaggle renderer or an isolated frame.
_Avoid_: trust level

**Federated module runtime**:
The default visual extension contribution runtime where OpenWaggle loads an extension-provided module at runtime and gives it a mount context.
_Avoid_: trusted-react as the general term

**Extension mount context**:
The object OpenWaggle passes to a federated module so it can attach UI to a host-provided root and use the public extension SDK in any execution placement.
_Avoid_: props, renderer internals

**Composer extension surface**:
An OpenWaggle-owned compact composer-adjacent action surface for extension controls such as buttons, selectors, or launchers.
_Avoid_: arbitrary composer injection

**Composer add menu**:
The composer `+` menu that exposes attachment, project-file reference, skill, and Waggle entry points. Each entry opens the existing composer-native flow and produces the same draft node and message metadata as its keyboard-driven equivalent.
_Avoid_: second attachment flow, second mention picker, duplicate skill or Waggle state

**Transcript quote**:
A removable composer attachment that cites part of an agent's earlier reply or reasoning in the shown Session, carrying the whole source blocks it touches, the exact highlighted words, and who wrote them.
_Avoid_: terminal context, pasted text, reply reference, snippet

**Slash command menu**:
The composer-native chooser for skills, one-shot Waggle presets, and slash commands. The `/` invocation character is stable prompt syntax rather than a configurable application shortcut.
_Avoid_: command palette, search palette

**File mention menu**:
The composer-native chooser opened by the stable `@` invocation character to reference project files in a prompt.
_Avoid_: project file picker, configurable application shortcut

**Global command palette**:
The app-wide modal chooser for navigation and product actions, including session creation, project switching, file/content search, settings, session operations, every **Right panel surface** (built-in and extension), recent sessions, and feedback. Choosing a surface always shows it and never closes the **Right panel**. It does not contain prompt skills, Waggle presets, or slash commands.
_Avoid_: Slash command menu, composer palette

**Shortcut registry**:
The persisted, conflict-free mapping from product commands to user-recorded cross-platform key combinations. Core navigation commands remain assigned but can be remapped; optional workspace commands can be cleared or reset. Every **Right panel surface**, **All panels**, and each extension side panel has a command whose binding toggles that surface like its **Panel rail** icon; new panel commands start unassigned, and extensions cannot declare default bindings.
_Avoid_: component-local shortcut literal, silent shortcut replacement

**Waggle invocation**:
An explicit, one-shot user or standard-agent request to run a saved Waggle preset for one prompt. Like a skill invocation, a user's Waggle invocation is part of the prompt's content, so editing a queued Follow-up message can add or remove it. A Waggle invocation cannot start another Waggle while collaboration is already active.
_Avoid_: hidden mode toggle, implicit collaboration

**Waggle handoff**:
A terminating transition from the standard agent to a Waggle invocation after the current turn settles. The collaboration reuses the same session context and returns control when it finishes. An agent-triggered handoff is a visible Pi tool invocation and does not add a separate confirmation step.
_Avoid_: parallel transcript copy, nested Waggle run

**Waggle execution bar**:
The transient status toolbar above the composer while a Waggle invocation is pending or running. It disappears when the invocation completes, stops, is cancelled, or fails.
_Avoid_: Waggle mode toolbar, ready banner

**Workspace file surface**:
The session-scoped place for inspecting one project file from the active Working path. Opened from the **Panel rail** without a target, it reopens the Session's last inspected file, or shows only the workspace navigator when there is none or that file no longer exists.
_Avoid_: IDE workspace, read-only attachment preview, renderer filesystem access

**Focused file edit**:
An explicit single-file editing state for a targeted manual change within the Workspace file surface.
_Avoid_: IDE mode, full workspace editing, language-service session

**Large-file source view**:
The read-only form of the Workspace file surface for a text file too large for Focused file edit.
_Avoid_: large-file mode, force full edit, oversized editor model

**Progressive syntax rendering**:
The code-rendering lifecycle in which readable source appears before its Syntax theme tokens.
_Avoid_: highlighting spinner, blocking tokenization, plain-text preview

**Syntax-eligible content**:
Code or structured text with a reliable Syntax language or declared data format.
_Avoid_: highlight every monospace string, tokenize logs, infer a language from prose

**External editor handoff**:
Opening the active file from the exact Working path in another installed editor.
_Avoid_: export to editor, temporary editor copy, VS Code-only action

**Transcript agent-loop surface**:
The durable chat-transcript surface for rendering Pi tool progress, tool results, approvals, and custom agent-loop messages.
_Avoid_: ephemeral-only tool UI

**Inline visualization**:
The complete in-conversation capability in which an agent following the Visualize authoring contract emits a structured `visualize` content reference to an agent-authored HTML fragment and OpenWaggle presents it as borderless, interactive sandboxed transcript content aligned to the chat transcript width. The page renders as written with no host card border, no error badge, and hover-only actions to expand into the **Visualization focus layer** or open a sandboxed standalone copy in the system browser; hung frames stay mounted silently with whatever they last painted, while navigation away, protocol loss, or an unreadable source replace the frame with a fallback card. The capability spans authoring, content reference handling, storage and replay, host-provided runtime services, failure fallback, and explicit export; it is not merely an HTML renderer.
_Avoid_: HTML attachment, workspace-file preview, extension frame, MCP App, hosted site

**Visualize compatibility**:
Compatibility with the documented Visualize authoring and host contract, including its HTML-fragment rules, structured `visualize` content reference, supported attributes, theme and icon environment, and documented host interactions. A fragment may reach any public web address; addresses on the person's own computer or local network stay closed to it. OpenWaggle owns the internal storage and renderer; Codex-private directives, sandbox APIs, and implementation details are outside this compatibility promise.
_Avoid_: Codex renderer clone, private directive compatibility

**Inline visualization source**:
The durable, source-session-owned HTML fragment named by an Inline visualization's structured content reference. It remains the live source when the transcript is revisited: updating the same file updates the visualization, while a missing or rejected source produces a stable fallback. OpenWaggle does not automatically freeze a separate copy for each reference.
_Avoid_: per-message visualization snapshot, temporary preview file

**Inline visualization producer**:
The authenticated agent turn whose transcript output contains an Inline visualization's structured content reference. Any agent runtime may produce one when its session can emit the documented reference and write to a host-authorized source root; Pi is the first adapter, not part of the visualization contract. An OpenWaggle extension may supply skills, tools, or runtime resources that help the agent author the source, but renderer and extension-frame code cannot inject Inline visualizations directly into transcript history.
_Avoid_: extension-injected transcript content, renderer-authored visualization

**Inline visualization environment**:
The versioned, OpenWaggle-owned sandbox and host runtime shared by every Inline visualization. Installed extensions cannot add globals, resource origins, styles, IPC methods, or permissions to this environment, so replay and authority do not depend on which extensions are installed.
_Avoid_: extension-augmented visualization sandbox, per-extension CSP

**Visualization check**:
A render of an Inline visualization source under the same rules as the transcript, outside the person's view, that reports what would go wrong: errors, failed loads, a blank result, horizontally clipped or overflowing text, visible text or controls touching a bordered or filled container's edge, or a frame the host would end or mark unresponsive. The producing agent runs one before it replies, and the host runs one on each new reference the agent did not already check; a failed host check gives the agent the failure to fix, a bounded number of times.
_Avoid_: screenshot QA, preview server, render test

**Visualization focus layer**:
The app-wide modal presentation of an Inline visualization. It promotes the same mounted frame in place, without reparenting or frame navigation, so local interaction state survives the transition and narrow chat layouts do not constrain the visual.
_Avoid_: widened transcript card, second visualization frame, visualization route

**Inline visualization state snapshot**:
A bounded JSON value that an Inline visualization explicitly reports through its authenticated host runtime to describe its current semantic selection, filters, or controls. OpenWaggle scopes the untrusted snapshot to the active session and source, and attaches the most recently updated mounted snapshot as clearly delimited user context when that user next addresses the agent. It is not DOM capture, trusted instruction, or durable transcript state.
_Avoid_: visualization DOM scrape, hidden system prompt, trusted widget state

**Blocking agent-loop interaction**:
An Interactive agent-loop contribution that pauses agent progress until the user responds.
_Avoid_: hidden prompt

**Authorization request**:
A blocking request for the user to grant or deny a clearly identified agent capability within an explicit scope.
_Avoid_: generic confirmation, interaction requested, Pi permission

**Authorization mode**:
The global, project, or session preference that determines whether authorization requests are granted automatically or presented to the user.
_Avoid_: permission level, sandbox mode, interaction mode

**Authorization mode override**:
An explicitly chosen Authorization mode at project or session level that replaces the inherited default until it is cleared.
_Avoid_: copied default, session mode snapshot, birth-time mode

**Run authorization override**:
An Authorization mode requested only for one newly created run and inherited by descendants of that run, always bounded by its Authorization ceiling and never persisted as a session default. A caller requests it only when launching or spawning a Session or starting a run on an idle Session; it is refused while a run is active, so a Follow-up message never carries one.
_Avoid_: session override, permanent YOLO, caller permission

**Draft authorization override**:
An explicit Authorization mode choice made before a draft has a durable session. It is persisted as that session's Authorization mode override before the first task is launched; absence means the draft still inherits.
_Avoid_: copied default, disabled first-run control, implicit session snapshot

**Effective authorization mode**:
The Authorization mode a run actually uses, resolved when an authorization request occurs from the nearest Authorization mode override and otherwise from the global default, then clamped by the run's Authorization ceiling.
_Avoid_: stored session mode, snapshotted mode

**Authorization ceiling**:
The most permissive Authorization mode a Local-user identity, CLI client profile, or derived spawn grant may apply to a run, regardless of a more permissive inherited default or requested runtime override.
_Avoid_: session default, approval grant, sandbox mode

**YOLO (Full Access)**:
The default Authorization mode that automatically grants a request only when the agent asks to act itself inside the current workspace and session.
_Avoid_: YOLO mode, no-safety mode, auto-answer mode, unrestricted mode

**Request purpose**:
The declared category of a blocking request — authorization, user input, disclosure, or external navigation — that decides whether an Authorization mode may answer it without the user.
_Avoid_: interaction kind, confirm title, inferred intent

**Ask for Approval**:
An Authorization mode that presents an authorization request when no matching scoped grant already exists.
_Avoid_: Ask mode, manual mode, confirmation mode

**Scoped authorization grant**:
A revocable authorization bound to one project, requester, capability, and resource or destination. The requester is identified by its stable id, not by its display name, so renaming it neither drops the grant nor lets a reused name inherit one.
_Avoid_: blanket permission, global allow, trusted requester

**Authorization decision**:
The outcome of an Authorization request: continue without access, allow once, allow for the session, or create a Scoped authorization grant.
_Avoid_: interaction response, confirmation result, approval boolean

**Authorization history entry**:
The single durable transcript record that presents an Authorization request and its eventual Authorization decision in user-facing language.
_Avoid_: request card, resolved card, raw interaction event

**Agent notification**:
A non-blocking, attributed message from an agent run with informational, warning, or error severity that never requires a user response.
_Avoid_: interaction request, approval, acknowledgement prompt

**Notification stack**:
The floating, corner-anchored presentation of the current session's Agent notifications, ordered by severity, collapsed to a peek behind the frontmost notice and expanded on hover.
_Avoid_: composer banner, interaction card, application-wide toast, notification side panel

**Durable notification notice**:
The single semantic transcript record retained for a warning or error Agent notification.
_Avoid_: notification request card, notification resolution card, raw notification event

**Composer draft continuity**:
The guarantee that an arriving agent request adds a surface above the composer without changing the composer itself, so the user can finish and send the thought they were already writing.
_Avoid_: approval takeover, disabled composer, focus steal, placeholder swap

**Extension SDK surface**:
The intentional public API exposed to extension code for capability calls, UI mounting context, theme data, and contribution behavior.
_Avoid_: OpenWaggle internals, renderer internals

**Extension SDK package**:
The author-facing OpenWaggle publishable package that distributes extension mount context types, broker SDK helpers, public schemas, theme helpers, UI helpers, and agent-loop DTOs.
_Avoid_: renderer component library, Electron IPC package, OpenWaggle internals package

**Extension React package**:
The optional OpenWaggle publishable package that provides React component primitives for extension authors.
_Avoid_: core extension SDK package, required UI dependency

**Extension React primitive**:
A small theme-aligned React component exported by the Extension React package for extension settings, forms, status, or surface layout.
_Avoid_: OpenWaggle renderer component, full design-system replacement

**Extension UI style contract**:
The framework-neutral class, data-attribute, CSS-variable, and stylesheet contract shared by Extension SDK helpers and Extension React primitives.
_Avoid_: OpenWaggle app CSS import, Tailwind dependency

**Canonical package source**:
The single source location that both OpenWaggle itself and package consumers use for a publishable package's public API.
_Avoid_: copied package source, app-only source mirror

**Public boundary schema**:
A runtime validation schema for a public OpenWaggle package contract that consumers can use to validate values before sending them to OpenWaggle or Pi.
_Avoid_: internal service schema, app store schema

**Package runtime dependency**:
A dependency that is required when a published OpenWaggle package runs in a consumer project.
_Avoid_: hidden peer requirement, bundled app dependency

**Package peer dependency**:
A dependency that a consumer project must provide for an OpenWaggle publishable package integration to run correctly.
_Avoid_: bundled dependency

**Package engine baseline**:
The minimum Node.js version supported by OpenWaggle publishable packages.
_Avoid_: desktop app Node constraint

**Package namespace**:
The npm scope that owns OpenWaggle publishable package names.
_Avoid_: temporary publish scope, personal npm scope

**Package publish validation**:
The required checks that prove a publishable package can be built, packed, installed, imported, and safely published.
_Avoid_: app release validation

**Package provenance gate**:
A publish validation gate that proves the workflow is using the expected GitHub OIDC trusted-publishing identity before any package is published.
_Avoid_: ambiguous npm auth state

**Trusted package publish**:
The direct publication of an exact validated package tarball through the authorized GitHub OIDC workflow.
_Avoid_: staged package publish, token publish

**Package namespace bootstrap**:
The one-time creation of non-default npm package placeholders required before Trusted Publishing can be configured.
_Avoid_: initial public package release, local release fallback

**Package publish event**:
The Release Please-created release or exact recovery tag that authorizes a Trusted package publish.
_Avoid_: arbitrary manual publish run, branch-head publish

**Package manager smoke test**:
A package publish validation check that installs a packed package with a supported package manager and verifies imports, requires, and types.
_Avoid_: workspace-only import test

**Package API snapshot**:
A committed snapshot of a publishable package's public TypeScript declaration surface used to detect unintended API changes.
_Avoid_: informal API review only

**Package API snapshot check**:
The validation step that compares built package declarations against committed Package API snapshots.
_Avoid_: manual declaration diff

**Package changelog**:
A changelog scoped to one OpenWaggle publishable package and maintained by the package publishing workflow.
_Avoid_: root app changelog entry for package-only changes

**Package release commit**:
A release-eligible Conventional Commit that touches one OpenWaggle publishable package path.
_Avoid_: app release intent, scope-only package claim

**Package release PR**:
The coordinated Release Please pull request that records pending versions and changelogs for one or more independently versioned packages.
_Avoid_: ordinary feature PR, desktop release PR

**Package README**:
A concise, hand-maintained package-local consumer entry point with install commands, imports, quick examples, and links to canonical docs.
_Avoid_: full product docs

**Package release tag**:
A short package-name Git tag scoped to one OpenWaggle publishable package version, such as `extension-sdk-v0.1.0`.
_Avoid_: desktop app release tag

**Package GitHub release**:
A GitHub Release scoped to one OpenWaggle publishable package version and its package release tag.
_Avoid_: combined package release, desktop app GitHub release

**Community server**:
The OpenWaggle Discord server where users chat, get quick help, and receive **Release announcements**, and where maintainers and contributors agree in the open on what gets built and who builds it. An agreement counts only once it is written into the GitHub issue. A question or idea can start either here or in GitHub Discussions, for people without Discord, and maintainers link a conversation in one from the other when it helps. Bugs and feature requests belong in GitHub issues.
_Avoid_: support channel, Discord support

**Release announcement**:
The one Discord embed message that tells the OpenWaggle community about one published desktop app version or one published package version, carrying that version's changelog entry.
_Avoid_: release notification, Discord changelog, release ping

**Release announcement channel**:
A followable Discord announcement channel in the OpenWaggle community server that receives **Release announcements**: `#releases` for desktop app versions on every update channel, `#package-releases` for OpenWaggle publishable package versions.
_Avoid_: release feed, changelog channel

**Release pings**:
The opt-in Discord role mentioned only for a Stable desktop app version, in a separate short message after its **Release announcement** that is never published to following servers.
_Avoid_: @everyone release ping, prerelease ping

**Package documentation page**:
A website documentation page that comprehensively explains an OpenWaggle publishable package.
_Avoid_: package README as the only documentation

**Packages documentation section**:
The openwaggle.ai documentation section under `website/src/content/docs/packages/` that explains available OpenWaggle publishable packages and how to use them.
_Avoid_: hiding package docs inside unrelated extension docs

**Waggle core package**:
The runtime-agnostic OpenWaggle publishable package for Waggle mode policy that can be reused outside Pi.
_Avoid_: Pi adapter package, desktop app package

**Pi Waggle package**:
The Pi-specific OpenWaggle publishable package that includes Waggle core policy and exposes Waggle mode to Pi users through one installable package.
_Avoid_: core policy package, desktop app package

**Extension author documentation**:
User-facing documentation for humans building OpenWaggle extension packages.
_Avoid_: ADR-only extension docs

**Agent-facing installed documentation**:
Build-produced package-local docs for self-modifying agents inspecting an installed OpenWaggle.
_Avoid_: hand-maintained duplicate docs

**Installed docs index**:
A generated entry point that maps common agent questions to package-local OpenWaggle and Pi documentation paths.
_Avoid_: hidden docs tree

**Docs discovery capability**:
A typed OpenWaggle capability that resolves installed and discovered documentation topics to local documentation paths and lightweight provenance metadata.
_Avoid_: hardcoded docs path, hidden local docs

**Docs discovery topic**:
A first-party typed topic that identifies an OpenWaggle or Pi documentation entry.
_Avoid_: free-form docs query

**Extension package documentation**:
Package-local documentation shipped by an OpenWaggle extension package in a Pi-style `docs/` directory.
_Avoid_: first-party docs override

**Self-modifying agent context**:
OpenWaggle-provided context that lets an agent inspect and change OpenWaggle itself using installed product documentation and runtime contracts.
_Avoid_: hidden self-knowledge

**OpenWaggle shared extension module**:
An optional host-provided module an extension can import for SDK, theme, or UI convenience when using a federated module runtime.
_Avoid_: required framework dependency

**OpenWaggle publishable package**:
A public npm package maintained by OpenWaggle for extension authors, runtime integrations, or reusable Waggle policy.
_Avoid_: app artifact, development fixture, internal workspace-only package

**Package publishing workflow**:
The shared release path used to validate, package, and publish OpenWaggle publishable packages.
_Avoid_: ad hoc publish, one-off package release

**Release Please package workflow**:
The Package publishing workflow based on Release Please manifest mode, path-scoped Conventional Commits, package-specific changelogs, validated tarballs, and Trusted package publish.
_Avoid_: Changesets workflow

**App release workflow**:
The release path that publishes OpenWaggle desktop app artifacts and update metadata.
_Avoid_: npm package publishing workflow

**App changelog**:
The root `CHANGELOG.md`, one entry per desktop app release. Each **App release PR** writes its version's entry from the Conventional Commits merged since the previous release, and a Stable entry starts with the **Unreleased notes**.
_Avoid_: release notes file, package changelog

**App release PR**:
The pull request the App release workflow opens for one version. It changes exactly the root `package.json` version and the App changelog, and a maintainer merges it to publish.
_Avoid_: version PR, Package release PR

**Unreleased notes**:
Hand-written notes for users under `## [Unreleased]` in the App changelog, which the next Stable release moves into its entry.
_Avoid_: draft entry, release notes in the PR body

**Compatibility promise**:
The guarantee, starting at the first Stable release `1.0.0`, that a release within one major version does not break any **Covered surface**. Breaking a Covered surface requires the next major version.
_Avoid_: stability guarantee, API freeze (the promise covers more than APIs and does not freeze additions)

**Release blocker**:
A known bug that loses user data, prevents launch, or blocks updating. It blocks entering a release candidate, and a release blocker found during a release candidate requires a new one. A bug that only presents intact data incorrectly is not a release blocker.
_Avoid_: P0, critical bug, v1-required (v1-required work is planned scope, not a defect)

**Compatibility window**:
The period, at least three months, during which a newer client still connects to an older **Session Host** over the network, with features that Host lacks hidden. A release with a known security hole can be refused inside the window. It starts when an **Environment** can first be reached over the network.
_Avoid_: version match, protocol compatibility (the **Session protocol** revision is how it is checked, not what is promised)

**Covered surface**:
A user-relied-on part of OpenWaggle that the **Compatibility promise** protects: user data, the Hive and Access CLIs and their machine output, Session Control over the OpenWaggle MCP server, the Agent-definition schema, **Scheduled tasks** (their contract, `schedules:*` capabilities, `openwaggle schedules` CLI, agent tool actions, and **Background start**), and the supported platforms with their stated minimum OS versions. The extension host contract follows the extension SDK's own version, and Pi-owned resources follow Pi's compatibility; neither is a Covered surface of the app.
_Avoid_: public API (user data and platforms are covered too), stable surface

**Dual package output**:
A package distribution shape that publishes both ESM imports and CommonJS require entry points, plus TypeScript declarations.
_Avoid_: raw TypeScript exports, ESM-only package output

**Plain TypeScript package build**:
A package build that uses TypeScript project builds to emit ESM, CommonJS, and declarations without bundling dependencies.
_Avoid_: tsup build, Rollup build, Vite library build

**Package export boundary**:
The explicit `package.json` exports that define every supported public import path for an OpenWaggle publishable package.
_Avoid_: deep dist import, deep source import, undocumented subpath import

**Package side-effect metadata**:
The `package.json` tree-shaking hint that marks whether package imports can be removed safely when unused.
_Avoid_: implicit bundler behavior

**Package publish access**:
The `package.json` `publishConfig.access` declaration that marks a scoped OpenWaggle publishable package as public.
_Avoid_: implicit scoped package access

**Package tarball contents**:
The files intentionally included in a published npm tarball for an OpenWaggle publishable package.
_Avoid_: repository source tree, workspace package directory

**Package import boundary check**:
A repository standards check that rejects forbidden imports inside OpenWaggle publishable package source.
_Avoid_: review-only package boundary

**Independent package version**:
A package-specific semver version that advances only when that package's public contract changes.
_Avoid_: lockstep app version

**Dependent package bump**:
A package version change caused by updating its dependency on another OpenWaggle publishable package.
_Avoid_: unrelated lockstep release

**Published package dependency range**:
The semver range written into a packed or published OpenWaggle package manifest for another OpenWaggle publishable package.
_Avoid_: workspace dependency in npm tarball, exact lockstep dependency

**Initial public package version**:
The first npm-published semver version for an OpenWaggle publishable package.
_Avoid_: workspace placeholder version

**Extension capability broker**:
The main-process authorization boundary for extension calls into OpenWaggle capabilities.
_Avoid_: direct IPC, direct store access

**OpenWaggle state read capability**:
A fully typed public SDK capability that lets extension code read or subscribe to selected OpenWaggle state without importing internal stores.
_Avoid_: direct OpenWaggle store access

**OpenWaggle action capability**:
A fully typed public SDK capability that lets extension code request an OpenWaggle behavior change without writing internal stores.
_Avoid_: writable OpenWaggle store access

**Extension package state**:
Extension-owned reactive in-memory state shared across all contributions from the same OpenWaggle extension package.
_Avoid_: global app store

**Extension contribution instance state**:
Extension-owned state scoped to one mounted contribution instance.
_Avoid_: package state

**Agent-loop durable state**:
Pi session data that can reconstruct historical agent-loop contributions after remount, route change, or app restart.
_Avoid_: renderer-only history

**Pending interaction state**:
OpenWaggle-owned live state for an interaction request waiting for user feedback.
_Avoid_: extension-local pending prompt

### CI gates

**CI gate**:
The required checks that run on every pull-request update and on the push to `main` (Commit Policy, Typecheck & Lint, Unit, Integration & Component, Integration (2/2), Node Integration (1/2 and 2/2), MCP Conformance, the aggregating Package Release Gate, and the CLA Assistant check `license/cla`). Once they pass, a pull request merges directly — there is no merge queue and no Electron E2E (ADR 0033).
_Avoid_: Fast gate, Full gate, merge queue, post-merge CI

**Nightly canary**:
The non-gating scheduled workflow that builds and smokes the packaged app on macOS/Linux/Windows. It never blocks a merge.
_Avoid_: nightly gate, release gate

### Source control and diff

**Source control provider**:
An integrated remote hosting service OpenWaggle drives for change requests and remote refs, such as GitHub or GitLab.
_Avoid_: git remote (that is the plain URL), forge

**Change request**:
The provider-neutral concept that a GitHub pull request or a GitLab merge request instantiates.
_Avoid_: PR (as the neutral term), MR (as the neutral term)

**Source control host**:
One hostname recognised as an instance of a **Source control provider**, whether public, enterprise, or self-hosted. Its provider comes from the user's own choice, then an approved project declaration, then detection; none of it is Session state.
_Avoid_: enterprise account (an account signs in to a host), forge instance, server

**Provider account**:
One identity OpenWaggle can act as on a **Source control host**; a host may hold several, and the one able to see a repository is remembered privately for that repository across all its checkouts and Sessions.
_Avoid_: enterprise account, CLI user, token

**Provider credential**:
The secret OpenWaggle presents to a **Source control host** to act as one **Provider account**. It comes from a token saved in Settings, a token in the **Session Host**'s environment, or the provider CLI's stored sign-in, tried in that order.
_Avoid_: login, API key (that names a model provider's key)

The Session Summary's Workspace section uses provider-specific language and exposes separate change, Workspace kind, branch, Git-action, and Change request rows while delegating mutations to the existing guarded Git workflows.

**Change request composer**:
The compact Workspace-section popover that prepares a GitHub pull request or GitLab merge request, showing source and target refs, editable title and description, optional commit-and-push of local changes, draft and standard creation actions, and an open-in-browser escape hatch. It prepares an editable unique source branch when the working path is on the default ref and otherwise reuses the existing feature ref. Empty generated fields may be completed from the session changes before creation. Native creation is available only through an installed, authenticated provider CLI; otherwise the composer explains the prerequisite and retains its browser fallback.
_Avoid_: full review dialog, immediate unreviewable change-request creation

**Change request inspector**:
The Session-bound right-sidebar view for an existing GitHub pull request or GitLab merge request. It shows the request's lifecycle detail, conversation, checks and actions, and only the current-branch request or additional requests recorded as Outputs by that Session. It shares its detail view with the **Change requests page**, drawn narrow, and sends code reading to the Changes panel. Browser opening remains explicit. A merge is confirmed and then revalidated against the Session working path, repository/request identity, provider availability, merge state, and exact head commit before the merge is sent to the provider.
_Avoid_: browser-only request row, repository-wide request feed

**Change requests page**:
The **Sidebar page**, labelled "Pull requests", that lists the change requests that involve the person on every connected **Source control host**, whether or not their repository is a project or a Session works on them, and shows one in the wide detail view with its code review. Where a provider cannot list across a host, it lists the repositories of the person's projects. Its own name never changes with the provider; everything inside it uses the host's word for a request. A request there can start a Session on its branch.
_Avoid_: PR dashboard, request feed, Merge requests page

**Linked change request**:
A change request the Host records as belonging to a Session's work: the request of the Session's branch, one the Session created through the composer, the agent's tools or a shell command, or one the person linked by hand. A Session may hold several and a request may be linked to several Sessions. The link is a pointer and grants no access. It is what puts the request on the Session's sidebar row, in its Session Summary and in its **Change request inspector**, and what a **Change request watch** delivers through.
_Avoid_: attached PR, tracked PR, Session Output (an Output is how a link the Session created is recorded, not the link itself)

**Change request watch**:
The Host's standing follow of one change request on behalf of one Session. When checks fail, required checks pass, someone else comments or reviews, a conflict appears, or the request merges or closes, the Host delivers a message into the Session that says what changed and what to do about it. A person or the Session's agent starts it, for as long as checks run or until the request merges, and it ends by itself when the request merges or closes. It needs no skill or project instruction.
_Avoid_: babysit (the name of one project's skill), Heartbeat (that fires on a schedule with a saved prompt), monitor, subscription

**Change request open destination**:
The choice of where activating a Change request row in the Session Summary goes: the **Change request inspector** (default) or the provider's own web page, opened wherever web links open. It is set user-wide and may be overridden per project, never per Session. The other destination always stays one explicit action away on the same row.
_Avoid_: PR link target, web link target (that setting chooses which browser, not inspector versus web page)

**Stacked git action**:
A single composite git intent that runs an ordered set of steps — for example commit, then push, then open a change request — as one user action.
_Avoid_: batch commit, macro

**Local VCS status**:
The network-free part of a repository's git status — repo presence, current ref, default-ref and primary-remote flags, and working-tree changes — that the diff panel can read instantly.
_Avoid_: git status (unqualified)

**Remote VCS status**:
The network-derived part of a repository's git status — upstream presence, ahead/behind and ahead-of-default counts, and open change-request state — loaded asynchronously.
_Avoid_: git status (unqualified)

**Working-tree diff**:
The diff scope showing staged and unstaged changes in the current working tree.
_Avoid_: local diff, dirty diff

**Branch diff**:
The diff scope comparing the current branch against a chosen base ref.
_Avoid_: PR diff, full diff

**Branch-diff base ref**:
The ref the Branch diff compares against; chosen in the diff panel, changeable at any time, and view-only (it never alters the repository or a Session worktree).
_Avoid_: base ref (unqualified), worktree base ref

**Worktree base ref**:
The ref a worktree-backed Workspace resource is forked from when it is materialized; chosen before creation and frozen as Workspace birth provenance. It records where that Workspace came from and is **not** a claim about which branch is checked out now.
_Avoid_: base ref (unqualified), branch-diff base ref, start branch, current branch

**Turn diff**:
The diff scope showing working-tree changes observed between one Pi agent turn's Workspace snapshots. It is ordinary turn attribution when no other writer overlaps and is explicitly shared-concurrent observation when runs overlap in one Workspace.
_Avoid_: message diff, step diff

**Turn checkpoint**:
A persisted snapshot of a bound Workspace's file state captured per Pi agent turn, stored with session, run, Workspace, and overlap attribution and queryable by turn range to produce Turn diffs.
_Avoid_: Pi session snapshot (that is conversation state), autosave

**Session worktree**:
A managed git worktree backing one Workspace resource. One or more sessions may bind to it, and its path and branch derive from the stable Workspace identity rather than any member session. A branch changed underneath it — by an agent or terminal — is not inferred as new birth provenance. OpenWaggle keeps it locked in Git while it exists, so only OpenWaggle removes it.
_Avoid_: branch (ambiguous here), session branch, checkout

**Workspace resource**:
The stable OpenWaggle identity for one execution working tree: the project's primary local checkout, a managed Session worktree, or a Chat folder, together with its path, lifecycle, session memberships and, when it belongs to a project, its repository and git birth provenance.
_Avoid_: session, project, process cwd, conversation branch

**Workspace binding**:
The durable membership that makes one Workspace resource the Working path for a session until that session explicitly changes placement or releases it.
_Avoid_: copied path, worktree owner, session folder

**Spawn workspace selection**:
The explicit `share-parent`, `new-worktree`, or `local` choice that binds a spawned child to the parent's exact Workspace resource, a newly created managed Workspace, or the project's primary checkout Workspace.
_Avoid_: environment inheritance, copied checkout, worktree mode flag

**Launch workspace selection**:
The `current`, `new-worktree`, `local`, or explicit authorized Workspace choice that binds a launched independent root without implying Spawn lineage.
_Avoid_: share-parent, root isolation mode, implicit new worktree

**Working path**:
The filesystem path of the Workspace resource currently bound to a session. Distinct from the project path, which identifies the repository and still keys repository-level data such as branch lists, worktree lists, and remotes.
_Avoid_: project path (that is the repository), cwd, workdir

**Workspace kind**:
The `local` or `worktree` kind of the Workspace resource currently bound to a session; it describes placement, not exclusive ownership.
`workspace.kind` in CLI output and the Session identity, and SQL aliases named `workspace_kind`, are the Workspace resource's own kind (`local`, `managed-worktree`, `chat-folder`), not the Workspace kind.
_Avoid_: sandbox, isolation level, Session environment mode, environment (an **Environment** is what a client connects to)

**Work-locally fallback**:
The first-send transition that changes a session from `worktree` to `local` while continuing its already-submitted turn exactly once in the opened checkout.
_Avoid_: retry locally, local copy, second send

**Worktree launch progress**:
The app-owned, reconnectable projection of first-send worktree orchestration before Pi starts. It reports only operations OpenWaggle is actually performing and collapses into a Worktree launch trace when the task starts streaming.
_Avoid_: agent phase, simulated progress, fixed-duration setup animation

**Worktree launch trace**:
The durable, compact transcript activity left after successful worktree creation. It reads `Worktree created` and can disclose the actual retained worktree output without keeping the full launch panel in the conversation.
_Avoid_: vanished setup event, permanent progress panel, assistant message

**Failed worktree launch**:
A recoverable Worktree launch progress state that retains exactly one submitted turn and exposes its actual failure details until the user retries, continues locally, or cancels and restores the draft.
_Avoid_: generic send error, duplicate draft, automatic local fallback

**Automatic worktree removal**:
An opt-in, app-wide rule, off by default, that removes a managed **Session worktree** in any project once every Session bound to it has been archived for a number of days the user chooses. It never removes a worktree with uncommitted changes or unpushed commits. It keeps the branch, and it does delete files git ignores, such as `.env` and `node_modules`.
_Avoid_: remove on archive, auto-prune, last-used cleanup

**Reclaimable space**:
The disk space that removing a worktree would actually free. Files that are also hard-linked from somewhere else, such as a shared package store, are not counted, so it is an estimate and is shown as "about".
_Avoid_: worktree size, disk usage (both suggest the apparent size)

### Appearance and design tokens

**Design token contract**:
The single versioned set of semantic presentation roles — colour, typography, spacing, radius, shadow, and focus — published by the extension SDK and consumed by both the OpenWaggle app and extensions, so host and extension UI cannot drift apart and a user-authored Appearance overrides one standard-shaped surface.
_Avoid_: theme (that is an instance), CSS variables (that is the transport), design system (broader than the token set)

**Appearance**:
A named instance of the Design token contract that a user can select, such as dark or light.
_Avoid_: theme (ambiguous with the extension theme object), skin

**Colour scheme**:
The light-or-dark polarity flag carried inside an Appearance, used by consumers that only need to know the polarity rather than individual role values.
_Avoid_: appearance (that is the full instance), mode (ambiguous with Workspace kind)

**Semantic role**:
One named entry in the Design token contract, such as `surfaceRaised` or `textMuted`, defined by the meaning of its use rather than by a literal value.
_Avoid_: variable, colour name, palette entry

**Derived token**:
An OpenWaggle-internal presentation value computed from Semantic roles for a specific surface, such as the diff panel's add/remove colours, kept out of the public contract while still re-theming automatically.
_Avoid_: private token (it is still a CSS variable), one-off colour

**Type scale**:
The Design token contract's text steps are Tailwind's standard `text-*` scale (xs through 2xl), exposed as themeable variables so utilities consume them and an Appearance can override them. The app uses the standard steps and adds no bespoke sizes.
_Avoid_: arbitrary text size, bespoke text role, text-[Npx]

**Spacing scale**:
The Design token contract's spacing is Tailwind's standard spacing unit, exposed as a themeable variable; every spacing and sizing utility derives from it on the numeric grid. There is no second spacing vocabulary.
_Avoid_: arbitrary spacing value, bespoke spacing role, p-[Npx]

**Radius scale**:
The Design token contract's radius steps are Tailwind's standard `rounded-*` scale, exposed as themeable variables. The app uses the standard steps and adds no bespoke radii.
_Avoid_: arbitrary radius, rounded-[Npx], panel radius

**Changed-file navigator**:
The diff panel's list of files in the active diff scope, used to jump to a file's section and to submit a review.
_Avoid_: worktree sidebar (worktree means a git worktree here), file tree (it is scoped to changed files, not the repository), sidebar (that is the app-level surface)

**Session context row**:
The pre-launch row stating which project, Workspace kind, and ref the first send will use. Its **Project picker**, **Workspace kind**, and **Run target picker** remain separate controls. Deliberately one fixed-height row, so changing mode never shifts the composer. After first send it collapses out of the composer; the transcript's worktree-launch trace records worktree creation when applicable.
_Avoid_: branch toolbar, composer context strip, Composer extension surface (that is for extension controls)

**Project picker**:
The selection-only chooser for the project a draft session belongs to. It offers known recent projects and the operating-system folder chooser, and remains distinct from **Workspace kind** and **Run target**.
_Avoid_: environment picker, run target picker, repository picker

**Run target**:
The ref the next send will run on. In `local` mode that is the checked-out branch; in `worktree` mode it is the **Worktree base ref** the new worktree branches from. One name for one question, because showing the same branch string in two controls left it ambiguous which governed the send.
_Avoid_: current branch (only true in local mode), base branch (only true in worktree mode), run context

**Run target picker**:
The selection-only ref chooser in the **Session context row**. Selecting an existing ref resolves against the **Workspace kind**: it checks the ref out in `local` mode and records it as the **Worktree base ref** in `worktree` mode.
_Avoid_: branch picker (it picks a run target, not a branch to manage), branch manager, Options popover (removed)

**Syntax theme**:
The token-colour scheme applied to code text inside a diff (keyword, string, comment, and so on), supplied by the diff renderer and selectable by the user. It is deliberately **not** part of the Design token contract: its taxonomy is language grammar scopes, not semantic presentation roles.
_Avoid_: Appearance (that governs chrome, not code tokens), colour scheme, palette

**Syntax language**:
The standard language identity used to choose a grammar for Syntax-eligible content.
_Avoid_: language service, compiler mode, file type selector

**Syntax theme preview**:
The live patch rendered inside the Syntax theme picker, using the real renderer and the real Diff chrome, so the choice is made by looking rather than by reading a description.
_Avoid_: sample, thumbnail (it is a working diff, not an image), swatch

**Diff chrome**:
Everything the diff renderer draws around the code text — gutters, line numbers, add/remove backgrounds, word-level emphasis, hover, selection, separators. Unlike the Syntax theme, the diff chrome is driven by OpenWaggle Semantic roles (as Derived tokens), so it always matches the active Appearance.
_Avoid_: diff theme (ambiguous with Syntax theme), diff style (that is unified-vs-split)

**Hunk**:
A contiguous block of changed lines within a file diff, introduced by an `@@` header. The unit the renderer groups changes into; used in code and docs but not in button labels.
_Avoid_: chunk, block, section

**Diff view**:
The layout the diff is drawn in — unified (one column) or split (side-by-side). A user-selectable Diff view setting.
_Avoid_: diff mode (ambiguous with Workspace kind), stacked (reads as a third mode rather than a synonym for unified)

**Review comment**:
A piece of feedback a user anchors to a line or line range in the Changed-file navigator's diff, addressed to the agent rather than to a remote change request. Carries the anchored diff snippet so the agent sees the code being discussed.
_Avoid_: inline comment (that is the UI affordance), change-request comment (that targets a PR/MR)

**Review**:
The set of pending Review comments plus an optional Review summary, accumulated in the diff panel and submitted to the agent as one message. Pending until submitted; discarding clears it without sending.
_Avoid_: batch, PR review (no remote change request is involved)

**Review summary**:
An optional overall instruction attached to a Review at submit time, framing the individual Review comments for the agent.
_Avoid_: description, cover letter, global comment

### Sidebar quick access

**Pinned session**:
A session the user has explicitly marked for quick access, so it appears in the Pinned section regardless of recency. A durable expression of user intent, not a view preference: it survives archiving the session and is keyed by the session's own identity, so it can later follow the session across devices.
_Avoid_: favorite, starred, bookmark (a **Favorite project** is a different thing), pinned project (projects cannot be pinned)

**Favorite project**:
A project the user has starred so the new session modal lists it before every other project. It changes only that modal's order: the sidebar's Projects section ignores it, and it never puts the project in the **Pinned section**.
_Avoid_: pinned project, starred project, favourite (the UI spells it the American way)

**Project use**:
How many sessions the user started in a project in the last 30 days, counting archived sessions and leaving out Workers. The new session modal lists the projects that are not **Favorite projects** by it, most used first, breaking ties by the most recent of those sessions and then by name. The open project takes no special place in that order.
_Avoid_: recent projects (that is the list of known projects, not an order), project activity, frecency

**Project icon**:
The image OpenWaggle shows for a project in place of the folder icon. It is found automatically: first an icon the project itself ships (a declared favicon or manifest icon, then the usual framework and monorepo locations), then, for a project whose remote is on GitHub, the public avatar of the repository's owner. The owner avatar is fetched without credentials, kept for a while, and can be turned off in Settings; a project with neither shows its **Project monogram**.
_Avoid_: favicon (one of its sources, not the icon itself), project logo, repository avatar

**Project monogram**:
The two capital letters drawn as a project's **Project icon** when no image is found, taken from the project's displayed name: its first two capital letters; else the first letters of its first two words; else its first two letters. Digits count as letters and other symbols are skipped. It sits on a soft tint of a colour fixed by the project's path, so the same project always looks the same.
_Avoid_: initials, avatar, letter icon

**Pinned section**:
The **Sidebar section** that lists every Pinned session, below the **Pages section** and above Projects and Chats. It shows up to five rows and scrolls inside itself, and is not drawn while nothing is pinned. Its purpose is a predictable location: a Pinned session is always found here rather than wherever recency has moved it.
_Avoid_: pinned band, favourites bar, quick access bar

**Manual order**:
The user-authored sequence of Pinned sessions, produced by dragging rows within the Pinned section and persisted per pin. The default Pinned sort, and the only one whose sequence a user owns; the alternatives derive their sequence from session data instead.
_Avoid_: custom order (ambiguous with the Pinned sort choice), pin order (that is chronological, not user-authored)

**Pinned sort**:
The rule ordering the Pinned section — Manual, or one derived from session data (Recent, Oldest, Name). A view preference, distinct from Manual order, which the derived rules never overwrite.
_Avoid_: sort mode (ambiguous with the project list's own session sort), filter (nothing is hidden)

**Pinned shortcut**:
The keyboard shortcut opening a Pinned session by its **position** in the Pinned section, first row through ninth. Positional by definition, so it re-derives whenever the Pinned sort reorders the list, and rows past the ninth have none.
_Avoid_: pin number (implies a number stored on the pin), session shortcut (any session can be opened; only Pinned sessions get a positional one)

**Sidebar section**:
A named region of the sidebar that lists things of one kind under its own heading, such as Projects or Chats.
_Avoid_: pane, zone, group (a project's Sessions are a project group), panel (that is the right-hand surface)

**Section order**:
Which of Projects and Chats comes first in the sidebar, which the user chooses from the menu on either heading. Every other **Sidebar section** keeps its place. A view preference: it rearranges the sidebar and never hides a Session.
_Avoid_: sidebar layout, sidebar sort (a sort orders the rows inside one section), section reordering (only these two swap)

**Detailed rows**:
The choice, made per **Sidebar section** from an icon on the heading of Pinned, Projects or Chats, to give that section's Session rows a second line carrying state, phase, branch and what a Queen's Workers need. Off at first, so a row is one line. A view preference: it changes how much a row says and never which rows are listed.
_Avoid_: row density, compact mode (the one-line row is the default, not a mode), expanded row (nothing expands on click)

**Sidebar page**:
A place the user returns to, such as Scheduled tasks or Usage & Cost, as opposed to a preference set once in Settings. A page holds things the user sees or manages: tasks, notes, spend, presets. A tab that only configures behaviour, such as Notifications, is not one. It has a labelled row in the **Pages section** and opens in the main area beside the sidebar, which stays. Its row shows the name, and a figure only when the figure moves while the user works, such as today's spend; a count of what the page holds is not shown. It is not part of Settings and lists no Sessions.
_Avoid_: shortcut (that is a key binding), settings link, settings tab, nav item

**Pages section**:
The **Sidebar section** that holds the **Sidebar pages**, always above Projects and Chats. It shows five pages and keeps the rest behind a More row. When the window is too short for Projects to keep its minimum height, it moves its last rows into More one at a time, before any list loses a row, and they return as the window grows. The user chooses the order, and with it which five show, by dragging a row or from the "Arrange pages…" list; no page is ever hidden.
_Avoid_: pinned pages (a Pinned session is something else), favourites, quick links

### Archived items

**Archived items**:
The **Sidebar page** that lists every archived session and archived branch in one searchable list, so a session archived by mistake is found again by what the user remembers about it: words from its title or transcript, its project, or roughly when it was archived. The sidebar's own lists never show archived sessions.
_Avoid_: trash, recycle bin, archive library, Settings > Archived items (it left Settings in ADR 0093)

**Archive time**:
When a session or branch was archived; archiving an already archived item keeps it. It is its own fact, separate from the session's `updated_at`, and it drives the Today / Yesterday / This week grouping and the Archived date filter in **Archived items**.
_Avoid_: archived date taken from last activity, updated time

**Archive facet**:
One filter dimension of **Archived items** (Project, Archived date, Type) whose option counts reflect the search text and every other active facet, but not the facet's own selection, so each count says how many results choosing that option would show.
_Avoid_: tag, category, chip

### Right panel navigation

**Right panel**:
The single container beside the chat that shows one **Right panel surface** at a time. The **Right panel toggle** shows or hides it and restores the surface it last showed. Each Session remembers its own open state, shown surface, and maximized state; the **Panel rail** layout and the panel width belong to the user and are shared by every Session and surface. Below a narrow-window threshold it opens as a sheet over the chat.
_Avoid_: right sidebar, inspector, side panel (an extension contributes a side panel; the container is the Right panel)

**Right panel surface**:
One thing the **Right panel** can show: a built-in surface such as Changes, Project Actions, Scheduled, Browser, Files, Session Tree, Resources, or Hive, an extension-contributed side panel, or Terminal tabs the user moved to the right-side location. User-facing copy calls it a panel. An extension side panel is unmounted while another surface is shown and restores itself from its **Extension contribution instance state**. The Session Hub is not a Right panel surface: it has its own header toggle and appears only while the **Right panel** is closed.
_Avoid_: tab, view, tool

**Right panel toggle**:
The single header control that shows or hides the **Right panel**. Showing restores the Session's last surface; a Session with none uses the surface the user showed most recently anywhere, and a user who has never shown one gets **All panels**.
_Avoid_: panel launcher, sidebar button

**Panel rail**:
The vertical strip of icons on the **Right panel**'s edge: the fixed **All panels** entry first, then the surfaces the user keeps on the rail in the user's order. Choosing an icon shows that surface, and choosing the shown surface's icon again closes the **Right panel**; pressing and holding one picks it up to reorder. By default the rail stays visible while the **Right panel** is closed; the user can choose to hide it with the panel. A surface opened from elsewhere, such as a file link or a change request, highlights the rail entry it belongs to. The rail appears only beside a Session's chat; a built-in entry that cannot work yet stays in place, disabled with its reason.
_Avoid_: activity bar, toolbar, dock

**Hive panel**:
The built-in **Right panel surface** that lists every Session of the current **Hive** from its **Queen Session** down, at any depth, and is the home of Worker Sessions that are not Pinned.
_Avoid_: Hive sidebar, orchestration dashboard, Worker tree

**Panel rail icon**:
The glyph that represents a **Right panel surface** on the **Panel rail** and in **All panels**. An extension side panel may name a bundled Lucide icon or point to a single-colour SVG inside its package; OpenWaggle draws either one in the rail's own colours, as it draws built-in icons, and falls back to a letter tile when the icon is missing or invalid.
_Avoid_: logo, brand icon, extension image

**All panels**:
The **Right panel** page, opened from the first **Panel rail** entry, that lists every available **Right panel surface** with its shortcut, including surfaces kept off the rail, surfaces the rail has no room for, and extension surfaces that cannot run yet, labelled with what they need. It is where users discover and learn every surface.
_Avoid_: launcher, new tab page, home, grid

### Transcript window

**Transcript window** is the slice of a session's rows the chat builds on open: the newest 40. **Load earlier** expands it by 100 rows. The window is not a scroll position and is never persisted; it resets to the newest rows whenever the open session changes. See `docs/adr/0022-transcript-opens-from-its-newest-end.md`.

### Turn presentation

**Turn settle**:
The edge at which a turn stops being active — completed or interrupted — and its transcript presentation collapses.
_Avoid_: run completion, turn end (reads as lifecycle only, not presentation)

**Turn fold**:
The single quiet transcript row that stands in for a settled turn's work — expandable back to the full turn. A turn that produced no work gets no fold row. It never stands in for an Authorization history entry, a pending interaction, an error, the Worktree launch trace, or a compaction row; those stay visible. A Waggle invocation folds per agent turn, each fold carrying its agent colour, with the Turn divider pill remaining the turn header above it.
_Avoid_: run summary, "Completed in" (replaced phrasing), phase breakdown (deleted with the run summary), interrupted-run notice (replaced by the fold's You-stopped label), collapse row, turn divider

**Prompt rail**:
The column of markers in the transcript's left gutter, one per message the user wrote on the displayed path, that shows which turns are in view and takes the reader to a prompt. It lists prompts the Host still holds as well as loaded ones, and is shown only for four prompts or more and where the gutter has room (ADR 0075).
_Avoid_: minimap (markers are evenly spaced, not placed by scroll position), timeline, message index, user message navigation

**Changed files card**:
The card under a settled turn's terminal message listing that Turn diff's changed files with per-file and total insertions and deletions; it auto-expands for the most recently settled turn when small and otherwise stays collapsed, and opens the Turn diff from its rows.
_Avoid_: diff button (the hover affordance it replaces), diff card

**Turn diff view**:
The diff panel opened at Turn diff scope, optionally focused on one changed file — the only surface for a turn's aggregated file diffs. Its transcript entry point is the Changed files card.
_Avoid_: transcript diff

**Edit row diff**:
The diff of one file that an expanded, successful edit tool row shows in place of its raw arguments. It covers only that edit; rows stay collapsed until the reader expands them.
_Avoid_: diff card (that name is avoided for the Changed files card), inline tool diff

### Sidebar row vocabulary

**Session row state**:
The single thing a session row reports: its **Session status** plus `interrupted`, which is not a status because it is recorded per conversation branch and can accompany any status. Ranked, so a row that needs a person outranks one that is merely busy, and a row shows one state rather than several.
_Avoid_: status (that is the narrower Pi-derived value), failed (the vocabulary is `error`, matching the code)

**Attention tier**:
The group of **Session row states** that need a person: needs input, interrupted, error. Rendered loudly, with a leading border as well as colour so the tier is never carried by colour alone. The in-flight tier recedes and the quiet tier stays quiet.
_Avoid_: urgent, priority, alert (none of these are set by the user or by severity)

**Provenance icon**:
A muted icon on a row's second line saying what *kind* of session it is: its git branch, whether it owns a **Session worktree**, how many **SessionBranches** it has, whether a terminal is alive. A separate family from status icons, sharing no glyph with them, because at the size the second line renders a user reads silhouette rather than detail.
_Avoid_: status icon (that family answers a different question), badge (implies a count or a state)

**Roll-up pip**:
A counted marker on a project heading reporting a **Session row state** among the rows the sidebar lists in that project, every state but idle. Done is muted, so it never reads as attention. Exists so a collapsed project still answers "is there anything in here for me", including a finished Session the **Notification badge** counts. A **Worker Session** left to the **Hive panel** never counts.
_Avoid_: badge, dot (a dot carries no count, and a count is what makes the colour legible), state chip (the State strip's cross-sidebar count button above Settings)

**Sidebar view preference**:
Sidebar state the user authored and expects to survive a relaunch: the session sort order, which projects are collapsed, the **Section order**, the height of Chats, the order of the **Sidebar pages**, which of Pages, Projects and Chats are folded, and each section's **Detailed rows** choice. Distinct from **Sidebar search**, which is discarded on quit.
_Avoid_: sidebar settings (it is not in Settings), layout state (window geometry is a different thing)

**Sidebar filter**:
A narrowing of the sidebar that hides sessions in place. The sidebar has none since ADR 0093: the text field became **Sidebar search**. Kept as the name of what search is not. A filter is never persisted, because one that subtracts sessions should not outlive the intent behind it.
_Avoid_: search (that is **Sidebar search**, which lists results instead of narrowing in place), sidebar view preference (that persists; this does not)

**Sidebar search**:
The search opened from the sidebar's Search row or from a State chip in the State strip above Settings. While the user types or a chip is active, one ranked list of the matching Sessions takes the place of the **Sidebar sections**: best match first, then most recent, each row naming its project or saying it is a Chat. Text search matches a Session's title and its project's name across loaded and remote Sessions; a State chip filters only the rows the sidebar lists so chip counts match the list and exclude hidden Workers. Neither is persisted.
_Avoid_: filter, text filter (a **Sidebar filter** narrows in place), command palette (that runs commands)

### Chats

**Chat**:
A Session that belongs to no project and works in a **Chat folder**.
_Avoid_: scratch session, scratch thread, projectless session, global session, chat (for the conversation of a Session in a project)

**Chat folder**:
The folder OpenWaggle creates for one **Chat** to work in.
_Avoid_: scratch folder, scratch directory (that is a Session's temporary one), session folder, sandbox

**Chat instructions**:
Text the user writes once in Settings that every **Chat** receives after its opening instructions.
_Avoid_: custom instructions, system prompt, memory, persona

### Web search

**Web search**:
The agent's built-in ability to search the web and read web pages.
_Avoid_: web access, browsing (that is the **Browser preview**), internet tool

### Session pop-out

**Session pop-out**:
A small window, kept above other apps, that shows the chat of one Session while that Session is out of the main window.
_Avoid_: picture-in-picture (that is the **Browser preview**'s separate window), mini-player (the **Browser preview** floating inside the main window), Session window (a **Transcript window** and a **Session discovery window** are not windows on screen), thread window, detached session

### Memory

**Memory**:
The feature that lets the agent carry **Notes** from one Session to the next.
_Avoid_: long-term memory, knowledge base, recall, Comb (that is the built-in **Memory provider**)

**Note**:
A short lasting fact the agent saved about the user or one project, such as "answers in Spanish".
_Avoid_: memory, memory item, fact, entry, record, Chat instructions (the user writes those)

**Personal notes**:
The **Notes** about the user, kept apart from every project's.
_Avoid_: global notes, user memory, profile, Chat notes

**Project notes**:
The **Notes** about one project, kept in OpenWaggle's own data and never committed.
_Avoid_: project memory, repository notes, team notes, AGENTS.md (the instructions a team writes and reviews)

**Memory provider**:
The storage that keeps **Notes**, either **Comb** or one the user installed.
_Avoid_: memory plugin, memory backend, memory server, memory engine, provider (bare; that is a model provider)

**Comb**:
The built-in **Memory provider**, a folder of Markdown files in the Open Knowledge Format.
_Avoid_: Memory (the feature), notes folder, vault (that is Obsidian's), memory store

### Waggle

**Waggle**:
OpenWaggle's multi-model collaboration capability, available in **Sequential Waggle** and **Parallel Waggle** modes.
_Avoid_: multi-run, multi-agent chat, swarm

**Sequential Waggle**:
A **Waggle** mode in which two agents take turns inside one Session and one working directory, reading each other's replies until both agree (when stop early on agreement is on), the person stops it, or the max turns is reached.
_Avoid_: classic Waggle, single-session multi-run

**Pair**:
A saved **Sequential Waggle** setup: two agents (name, model, color, instructions), max turns, and whether to stop early on agreement. Built-in pairs are read-only and can be duplicated.
_Avoid_: Waggle preset (code name only), team, duo

**Parallel Waggle**:
A **Waggle** mode in which two or more peer root Sessions are launched together from one prompt to work independently side by side, each optionally in its own **Session worktree**, so the person can compare results, **Keep** one, or **Fuse** them. The window, `openwaggle waggle`, the `openwaggle_waggle` MCP tool and an agent's `hive` tool start and read the same group, whoever starts it: an agent that starts one is not its **Queen**, and nothing wakes it when the group settles.
_Avoid_: parallel run, multi-run, comparison Hive

**Lineup**:
A saved, named set of models for **Parallel Waggle**, each with a thinking level and a number of **Attempts**. Choosing one in the composer only fills its models in; changing them there affects that message only. A Parallel Waggle in the composer always starts empty. A **Default lineup** is chosen elsewhere and does not pre-fill the composer.
_Avoid_: Parallel preset, model group, fleet

**Default lineup**:
The one **Lineup** a person marks as their default for **Parallel Waggle**, used when a Parallel Waggle is started without naming models and pre-selected in **Ask other models**. A project may carry its own default, which wins inside that project. The composer still starts empty.
_Avoid_: preferred lineup, auto lineup, default models

**Ask other models**:
The action on one of the person's messages in an existing Session that starts a **Parallel Waggle** from it: the Session joins as an **Attempt** and each added model answers that same message from the project as it was just before it. `openwaggle waggle run --from-session` starts one from a terminal, an MCP client or an agent.
_Avoid_: Compare, rerun with other models, branch with models

**Attempt**:
One peer root Session working on the task inside a **Parallel Waggle**.
_Avoid_: lane, sub-run, candidate Worker, branch

**Fusion**:
A Session inside a **Parallel Waggle** that combines selected finished **Attempts** into one **Fused result**, either synthesizing answers or building merged code in a fresh **Session worktree**.
_Avoid_: merge run, summary turn, combined Worker

**Fusion model**:
The model (and thinking level) chosen to run a **Fusion** over selected **Attempts**.
_Avoid_: arbiter, synthesizer, judge agent

**Keep**:
The action on a **Parallel Waggle** that promotes one **Attempt** or **Fusion** to an ordinary standalone Session by archiving every other active member of the group.
_Avoid_: accept winner, merge group, promote Worker

## Relationships

- An **Environment** is served by exactly one **Session Host**, and a client may be connected to several **Environments** at once.
- A Session belongs to exactly one **Environment**: its files, terminals and credentials are that computer's. It never moves to another Environment without an explicit action.
- A client lists projects once across its connected **Environments**. Project folders with the same **Repository identity** are shown as one project whose Sessions each name their Environment; a folder without one is never merged with another.
- Project settings, actions and setup belong to the **Environment** that holds the folder, so the same project can differ between Environments.
- A Hive lives in one **Environment**: a Worker always runs in its parent's Environment.
- **OpenWaggle Portal** holds only what it needs to introduce clients to Environments: the **OpenWaggle account**, its Environments (identity, public key, **Environment name**, online state) and its signed-in devices (public key, label). Nothing about a person's projects, Sessions or activity reaches it unsealed, and it keeps no connection history.
- Until every **Route** carries a **Sealed connection**, Tailscale, SSH and HTTPS routes rely on their own encryption, and a plain HTTP address is the one unencrypted case: off until the person allows it for that network, and labelled "Not encrypted" wherever the connection is shown. A credential is tied to the client's own key on every route, and a route is never downgraded from HTTPS to HTTP.
- **OpenWaggle Portal** is a closed service that only the OpenWaggle project runs; it has no self-hosted form. The app's side of it, including the sealing of traffic, is in the open app. Someone who cannot use a third party's service reaches their **Environments** by a direct, Tailscale or SSH route, none of which involve Portal.
- What **OpenWaggle Portal** records to improve the service (versions, platform, route used, success or failure, timings, relay load) is kept as totals with no account attached, under the same rule as **Usage statistics**, and is never joined to them or to an account. The one per-account figure is the relay data total that limits need.
- A client becomes a **Paired client** of an **Environment** either by redeeming a **Pairing link** or, when both are signed in to the same **OpenWaggle account**, through **Client approval**. **OpenWaggle Portal** alone admits no client.
- Installing a server from the **MCP catalog** writes an ordinary entry to OpenWaggle's MCP file for the chosen scope (`~/.openwaggle/mcp.json` or `.openwaggle/mcp.json`); it then behaves like any other configured server.
- Plaintext secret-like values in server definitions are permitted everywhere; a vault secret reference is an opt-in upgrade, never a prerequisite to connect.
- Adding a project to OpenWaggle is the only trust decision for that project's Pi resources, including its MCP configuration; servers carry no separate trust or grant records.
- MCP servers are read from `~/.pi/agent/mcp.json` then `~/.openwaggle/mcp.json` globally, and from `.mcp.json` then `.pi/mcp.json` then `.openwaggle/mcp.json` in a project; for the same server name a project entry beats a global one and a later file beats an earlier one, and an entry without `command` or `url` only overrides `enabled`, `exposure`, and `toolExposure`.
- A change to an existing MCP server is saved to the file that defines it; a new server is saved to OpenWaggle's file for its scope (`~/.openwaggle/mcp.json` or `.openwaggle/mcp.json`) unless the user picks another, and a per-project switch on a global server goes to the project's existing override entry for that server if it has one (for example in `.pi/mcp.json`), otherwise to a new override entry in `.openwaggle/mcp.json`.
- Wherever OpenWaggle and Pi both offer a location or a default, OpenWaggle's comes first and Pi's second.
- An MCP server connection belongs to exactly one Session and lasts across that Session's Runs; it is never shared with another Session, Worker, or fork, it connects lazily so only servers with `direct` exposure can delay a message, and it closes after 5 idle minutes, when its Session is archived or deleted, when the least recently used Session must give up its warm connections, or when the Session Host stops.
- Pi sessions whose working directory is inside an OpenWaggle project appear in that project's sidebar without importing, load their transcript when first opened, and continue in the same Pi session file, so the `pi` CLI and OpenWaggle share one history.
- The **Codex parity baseline** decides defaults and observable semantics wherever Codex has a defined behavior; OpenWaggle-specific behavior may be additive but cannot silently change that default.
- A departure from the **Codex parity baseline** requires an explicit documented incompatibility or an explicit user decision, plus a parity-focused acceptance test.
- Full Codex parity means observable lifecycle, interaction, control, safety, workspace, CLI, and activity behavior; it does not make Codex App Server's evolving wire schema or storage representation OpenWaggle's domain model.
- **Session Control** owns versioned platform-neutral commands, results, events, and capability negotiation; GUI, CLI, MCP, internal Hive tool, Local Session transport, and any **Codex protocol adapter** translate at its boundaries.
- A **Codex protocol adapter** may claim compatibility only for a declared protocol revision and method subset covered by bidirectional conformance tests; unsupported methods fail explicitly rather than approximating behavior.
- A **Hive** has exactly one **Queen Session** and one or more **Worker Sessions** connected by **Spawn lineage**.
- **Queen Session** and **Worker Session** are user-facing and agent-facing roles, while parent and child remain the precise structural relationship between two Sessions in **Spawn lineage**.
- A **Worker Session** that spawns another Session remains a Worker of the same **Hive** while also becoming that new Worker's parent.
- “Spawn a Hive of N Workers” makes an ordinary root Session the **Queen Session** of N direct Workers, adds N direct Workers when addressed to an existing Queen, and adds N Workers beneath an existing Worker without changing that Worker's role.
- “Create a separate Hive” explicitly requests a new independent root Session rather than extending the current **Hive**.
- Creating a separate **Hive** records its initiating Session in audit provenance but creates no parent relationship or **Derived child-management grant**; later control depends on the initiator's existing cross-session capabilities.
- The **CI gate** passes before a pull request merges directly; there is no separate landing gate or merge queue (ADR 0033).
- An **OpenWaggle extension package** declares zero or more **OpenWaggle desktop contributions** across one or more **Extension contribution surfaces**.
- A **Development extension fixture** may be copied into a project for manual QA, but it is not an installed or bundled product extension.
- An installed OpenWaggle app exposes **Extension authoring roots** for user-authored and agent-authored OpenWaggle extension packages.
- A **Development extension fixture** must not be published as an npm package or shipped as production app content.
- An **OpenWaggle desktop contribution** has exactly one **Extension contribution surface**.
- An **Agent-loop contribution** is driven by Pi-native agent-loop events and rendered inside OpenWaggle-owned contribution containers.
- A **Display-only agent-loop contribution** observes Pi agent-loop events without returning feedback.
- An **Interactive agent-loop contribution** returns user feedback to the pending Pi interaction through the **Extension capability broker**.
- An **Interactive agent-loop contribution** renders a **Pi interaction primitive** through an **Extension interaction schema**.
- A **Custom desktop interaction** preserves Pi custom-interaction semantics without executing Pi TUI components in Electron.
- An **Agent-loop fallback renderer** must exist for standard **Pi interaction primitives**.
- A **Custom desktop interaction** uses an **Agent-loop fallback renderer** only to report unsupported or unavailable UI when no matching contribution can render it.
- An **Agent-loop event DTO** preserves **Agent-loop binding identity** while hiding Pi package internals from renderer extension code.
- An **Extension interaction schema** belongs to the public **Extension SDK surface**.
- An **Agent-loop contribution** declares an **Agent-loop binding identity** so Pi TUI and OpenWaggle desktop renderers stay aligned to the same runtime event.
- Multiple **Agent-loop contributions** may share one **Agent-loop binding identity** across different **Extension contribution surfaces**.
- The **Transcript agent-loop surface** is the durable fallback record for agent-loop feedback even when auxiliary surfaces such as dialogs, side panels, or status widgets are also used.
- A **Blocking agent-loop interaction** must be surfaced prominently while preserving a durable record in the **Transcript agent-loop surface**.
- A **Blocking agent-loop interaction** is added above the composer without altering it, so a draft, caret position, placeholder, enabled state, and the Enter key all survive its arrival untouched.
- A user may answer a **Blocking agent-loop interaction** before or after sending a queued message, in either order, and neither choice removes the other.
- Cancelling a run denies its pending **Authorization request** rather than carrying it over, so a later run has to ask again.
- A session has at most one active run and one ordered **Follow-up queue**.
- A **Run start** creates a new run, while a **Steering message** remains inside the targeted active run.
- A **Message submission** performs a **Run start** when the session is idle with no pending Follow-up messages, otherwise it appends a **Follow-up message**.
- A **Message submission** never resumes a paused **Follow-up queue** implicitly.
- A **Message submission** reports whether it produced a **Run start** or **Follow-up message**, together with the resulting run or follow-up identity and queue revision.
- An explicit **Follow-up** admitted after its intended active run has already settled starts as the next run when the queue is running and empty; admission never leaves new work stranded in an idle runnable queue.
- A **Steering promotion** removes only the selected **Follow-up message**, and only after the active run accepts the **Steering message**.
- A **Steering message** inherits the active run's execution profile and carries only compatible conversational content.
- A queued Waggle invocation remains a **Follow-up message** or becomes input to a **Run replacement**; it cannot become a **Steering message**.
- A **Run interruption** never starts a replacement run.
- Normal run completion makes the next **Follow-up message** eligible for a **Run start**.
- A **Run interruption** or terminal run failure causes a **Follow-up queue pause** instead of starting another run.
- A paused **Follow-up queue** requires **Follow-up queue resumption** before automatic delivery continues.
- **Session Control** is the authority for each **Follow-up queue**, and the GUI, CLI, MCP server, and internal agents observe and mutate that same queue.
- In every window the **Follow-up queue** shows last above the composer, with nothing between them: an Authorization request, a question, a branch summary, and an extension's request or status show above the queue.
- A restored **Follow-up queue** retains its pending messages after reload, restart, or crash but begins in **Follow-up queue pause**.
- A **Steering message**, **Steering promotion**, **Run replacement**, and **Run interruption** require an **Expected run identity** that still matches the active run.
- A targeted Follow-up queue mutation addresses a stable **Follow-up identity** rather than a queue position.
- Queue-wide state and ordering mutations require the current **Follow-up queue revision**.
- Repeated submissions with the same **Mutation idempotency key** produce at most one **Follow-up message**.
- Every **Follow-up message** owns a **Follow-up intent snapshot** containing its text, durable attachments, standard or Waggle intent, caller identity, timestamps, and idempotency metadata. It carries no thinking level and no **Run authorization override**: its run uses the **Session thinking level** and the Session's authorization when it starts.
- A **Run start** combines the selected **Follow-up intent snapshot** with the current **Target execution profile**.
- Automatic delivery revalidates the originating profile or derived grant before starting a queued **Follow-up message**.
- A cross-session caller cannot place model, tool, MCP, filesystem, network, approval, or credential overrides inside a **Follow-up intent snapshot**.
- Cross-session and CLI input enters the target agent loop as user-role input with **Message provenance** outside caller-controlled content.
- **Message provenance** is visible to the target model and transcript, with a source-session link only when the viewer may discover that session.
- Caller-authored text cannot alter or impersonate **Message provenance**.
- A **Session capability grant** for `sessions:message` permits **Message submission**, **Run start**, and creation of **Follow-up messages**.
- A **Session capability grant** for `sessions:report` permits writing a **Cross-session report** only to its authorized explicit Session or lineage targets and grants no transcript read, Run control, or Delegation review authority.
- A **Session capability grant** for `sessions:steer` permits **Steering messages** and **Steering promotion** without granting interruption.
- A **Session capability grant** for `sessions:interrupt` permits **Run interruption**, while **Run replacement** requires both `sessions:message` and `sessions:interrupt`.
- A **Session capability grant** for `sessions:queue` permits Follow-up queue inspection and mutation, but reading queued content also requires `sessions:read`.
- A **Session capability grant** for `sessions:organize` is limited to session metadata and worktree organization.
- A **Session capability grant** for `sessions:export` permits export delivery but grants no session, queue, or resource content access by itself.
- Transcript export requires `sessions:export` and `sessions:read`; queued content additionally requires `sessions:queue`, and included resources require their corresponding resource-read grants.
- Writing a **Session export** to a destination requires normal filesystem authorization, while streaming it to stdout still counts as export.
- A **Session capability grant** for `sessions:respond` permits responses to authorized non-approval agent-loop interactions, while `sessions:approve` separately permits delegated Authorization decisions.
- The agent or caller that raised an **Authorization request** cannot approve its own escalation unless its pre-existing **CLI client profile** or derived grant already carries `sessions:approve` for that exact scope.
- A **Session capability grant** for `sessions:authorization` permits setting or clearing a session's persistent **Authorization mode override** within the caller's authorized scope; `sessions:approve` alone never changes that override.
- Setting a session override to **YOLO (Full access)** is stronger than approving one request because it may automatically resolve the current **Authorization request** and subsequent Authorization requests, so `sessions:authorization` is never implied by `sessions:approve`, session ownership, or run ownership.
- A **Run authorization override** is selected when a command creates a run, applies only to that run and its spawned descendants, and requires no persistent session mutation.
- A request for a **Run authorization override** above the caller's **Authorization ceiling** fails explicitly rather than silently downgrading or changing the session's persistent mode.
- The **Hive CLI** and the **Hive tool** accept a **Run authorization override**, a Session's model and a **Session thinking level** only on commands that start a run on an idle Session: `launch`, `spawn`, and a `start` or adaptive `message` that starts one (`create` accepts a model and a thinking level but no override, since it starts no run). A `message` that would be queued, and every `follow-up`, `steer`, and `replace`, refuses them with `run_authorization_override_requires_idle_session`, `model_requires_idle_session` or `thinking_level_requires_idle_session`. A model on `start` or `message` becomes the Session's model under the same **Provider restriction** as a model picked in the Session (`model_provider_restricted`), and only from the project's model list (`model_not_found`), so any caller that may start a run in a Session may change its model, and a Worker whose run failed on its provider can start again on another model with its transcript and Delegation.
- The **Hive CLI** uses the canonical Session Control action names and never collapses Message submission, Steering message, Run replacement, and Run interruption into an ambiguous send operation.
- `hive launch` atomically returns an independent root session and its initial run identities, while `hive spawn` returns the child session, initial run, and Delegation Contract identities; later contract operations are the **Hive CLI**'s Delegation subcommands.
- The **Hive CLI** exposes every Delegation operation the **Hive tool** has, under the same names (`delegations-list`, `delegations-read`, `delegation-submit`, `delegation-accept`, `delegation-request-revision`, `delegation-reopen`, `delegation-cancel`, `delegation-claim`, `delegation-dependency`, `delegation-amend`, `delegations-conflicts`, `delegation-verify`, …), with parent, child, project, state, dependency, and conflict filters where applicable.
- `hive message` exposes adaptive **Message submission**, while `start`, `follow-up`, `steer`, `promote`, `replace`, and `interrupt` preserve their stricter preconditions.
- **Hive CLI machine output** uses explicit JSON for single responses and JSONL for streams, keeps stdout data-only, sends progress and diagnostics to stderr, and reports stable structured error kinds and exit codes.
- The **Hive CLI** does not change output semantics merely because a stream is or is not attached to a TTY.
- A messaging command accepts exactly one **Hive CLI message input** through short text, explicit stdin, a UTF-8 input file, or a typed JSON request, with explicit attachment paths where applicable.
- Missing or conflicting **Hive CLI message input** fails immediately and never opens an implicit interactive prompt.
- Every mutating **Hive CLI** command accepts a **Mutation idempotency key**, and Session Control scopes its stored outcome to the caller, operation, and target.
- When a caller omits the key, the **Hive CLI** generates one, reuses it for retries within that invocation, and reports it in machine output; retrying from another invocation requires explicit reuse.
- The **Local Session transport** verifies the connecting process's OS peer user identity through Unix-domain-socket peer credentials or Windows named-pipe security; a hardware or machine identifier is not an authorization principal.
- A same-user **Hive CLI** request uses the zero-setup **Local-user identity** unless the caller explicitly selects an optional named **CLI client profile** with `--profile <name>` or `OPENWAGGLE_PROFILE`.
- Repository-controlled configuration cannot select a **CLI client profile**, preventing a project from choosing privileged credentials when a caller enters its workspace.
- A named **CLI client profile** is revocable, non-escalating, capability- and target-scoped, authenticated by local peer identity plus a protected profile credential, and recorded in the operation audit trail.
- The **Local-user identity** permits **YOLO (Full access)** under the user's normal OpenWaggle settings, while a named external **CLI client profile** defaults to an **Ask for Approval** Authorization ceiling.
- A user may explicitly raise a named profile's **Authorization ceiling** to **YOLO (Full access)** for a bounded project, session, or ancestry scope; choosing inherit or requesting YOLO outside that scope remains clamped to **Ask for Approval**.
- Creating a named **CLI client profile** generates a random 256-bit bearer credential, stores only its cryptographic verifier in Session Host persistence, and installs the client secret into the platform credential store or an explicitly selected owner-only credential file.
- Profile secrets never appear in command arguments, repository settings, durable logs, or ordinary command output, and credential rotation does not change the profile's capability policy or audit identity.
- Optional profile creation, scope editing, credential rotation, and emergency revocation live in a collapsed `Restricted CLI profiles` card inside the existing Settings → General → Agent access section.
- Normal **Local-user identity** CLI use never requires opening or completing that profile-management surface.
- The headless **Access CLI** mirrors that surface through `openwaggle access profiles list|create|update|rotate|revoke` for the **Local-user identity** and callers explicitly granted `access:profiles`.
- `access profiles create` and `rotate` require an explicit `--credential-store` or `--credential-file <path>` destination and return only profile identity and destination metadata, never the bearer secret, in normal or machine output.
- Credential-file installation is collision-safe, owner-only, and atomic; it refuses an existing destination unless the caller supplies explicit authorized replacement intent.
- A named caller with `access:profiles` may create or edit only policies that are subsets of its **Profile-management envelope** and cannot change its own capabilities, targets, or Authorization ceiling.
- A named profile may rotate or revoke its own credential, but only the **Local-user identity** may grant, expand, or redelegate `access:profiles`.
- **CLI client profile revocation** immediately rejects and disconnects that profile and cascades through every active run, descendant grant, and pending Follow-up whose authority chain originates from it.
- Cascading revocation interrupts affected runs, attempts cancellation of supported in-flight tools, and pauses affected Follow-up delivery with structured `profile_revoked` state, but cannot promise to undo an external effect already started.
- Revocation preserves sessions, transcripts, lineage, queued intent, and audit history for inspection or explicitly authorized resumption under another profile.
- Optional **CLI client profiles** enforce declared, auditable non-escalation for cooperative callers and callers whose surrounding OS or tool sandbox keeps other profile credentials inaccessible.
- The **Same-user hostile-process boundary** excludes a hostile danger-full-access process from that guarantee; containing it requires an external trust boundary such as a separate OS account, sandbox, container, or repeated user-presence authentication.
- OpenWaggle never describes a profile credential as protection from a process that can already read or impersonate the user's unrestricted local environment.
- The initial **Hive CLI** is distributed through a **Bundled CLI shim**, keeping its protocol and native runtime aligned with the installed desktop application.
- Installing or removing a **Bundled CLI shim** is an explicit user action and never edits shell startup files silently.
- Session Host clients support the current and previous protocol revisions and negotiate before issuing commands or subscribing.
- An incompatible installed client may perform **Session Host handoff** only after the current host is idle; active work returns an upgrade-pending state and continues under its existing owner.
- Two Session Hosts never own the same persistence store during an upgrade.
- **Session Host loss** marks every previously active run interrupted-by-host-loss, denies its pending authorization requests, and restores its Follow-up queue paused.
- A run interrupted by **Session Host loss** is never replayed automatically; retry requires an explicit authorized mutation from its last durable transcript point.
- Rebuildable semantic preparation and explicitly resumable export work may recover independently because they do not replay agent tool effects.
- Because OpenWaggle is alpha, the **Session Host cutover migration** is a full schema and canonical-data cutover rather than a phased dual-read migration.
- The cutover preserves stable Session, Pi-session, node, branch, and checkpoint identities and all canonical conversation content while rebuilding the complete target relational schema, Workspace resources and bindings, synthetic historical turn attribution, empty legacy Follow-up queues, root lineage, lexical projections, semantic embeddings, vector index, and required relational indexes before the Session Host accepts clients.
- Existing local sessions bind to one local Workspace resource per recorded project path; sessions with the same recorded worktree path bind to one shared managed Workspace resource; an unmaterialized legacy worktree plan becomes its own pending Workspace resource.
- A recorded worktree that is missing on disk remains a missing Workspace resource requiring attention and is never rebound to the local checkout silently.
- The cutover is built side by side, validates foreign keys, uniqueness, row counts, transcript high-water marks, binding cardinality, and search-index consistency, then atomically replaces the active database while retaining one pre-cutover recovery copy.
- A failed **Session Host cutover migration** never opens the partially built target database or mutates the previous database; startup stops with an actionable recovery report.
- The **Session Host cutover migration** runs once per data store and records its completed schema, embedding-model, and vector-index revisions in the migration ledger; ordinary launches never repeat it.
- A failure or user cancellation before atomic installation does not mark the cutover complete and may retry against the unchanged previous database.
- After cutover, only new or changed Session discovery text is embedded incrementally; a future model or index replacement requires its own explicit one-time revision migration rather than silently rebuilding on every launch.
- The selected embedding model and vector runtime ship with OpenWaggle so the full cutover is deterministic and works offline, accepting the installer-size and one-time migration-duration cost.
- Once cutover succeeds, application code contains no legacy database read, write, task, queue, or Workspace fallback path.
- Development may use an internal non-user-facing gate and isolated data roots while the feature is incomplete, but the **Session Host cutover change** removes that gate and all legacy orchestration paths before merge.
- The **Session Host cutover change** is one integration pull request and one alpha release; schema, host, Pi Hive tool, GUI, CLI, MCP adapter, Agent definitions and import, migration, user documentation, performance gates, deterministic CI, Electron QA, and live-provider release evidence are not split into independently shipped features.
- Reviewable commits and internal implementation slices are permitted inside the pull request, but no partial slice may merge or migrate user data independently.
- Merge readiness requires every Codex-parity acceptance test and the complete Definition of Done; follow-up issues cannot substitute for an agreed capability in the cutover scope.
- A successful cutover retains one **Pre-cutover recovery copy** until the user explicitly removes it; normal Session Host reads and writes never consult that copy.
- `openwaggle recovery status` reports the active database, recovery copy, schema compatibility, timestamps, and sizes without opening either as a second live authority.
- `openwaggle recovery restore-pre-cutover` requires the Session Host to be stopped, an exclusive database lock, and explicit confirmation; machine use requires an equally explicit non-interactive confirmation flag.
- Before restoration, recovery preserves the current Session Host database as a separate timestamped artifact and reports that sessions or mutations created after cutover will not appear in the restored database.
- Recovery never restores automatically after a host crash, run failure, migration-era app crash, or validation error, and an older runtime is never intentionally launched against the new incompatible schema.
- Recovery copy removal is an explicit user operation that reports the exact path and irreversibility before deletion.
- The **Session Host** starts on demand for the first GUI or CLI client and keeps accepted runs alive when the GUI closes.
- The **Session Host** remains alive while a client, run, automatic Follow-up delivery, semantic preparation, export operation, wait, or subscription is active.
- With no client and no active work, the **Session Host** exits after an app-global configurable idle grace period whose product default is five minutes; paused Follow-up queues alone do not keep it alive.
- A headless run with a pending agent-loop interaction remains active in the **Session Host**, and its request appears through subscriptions, GUI reconnection, Session watch, and Hive CLI request inspection.
- Closing the GUI never answers a pending interaction; an authorized caller responds explicitly through the GUI or **Hive CLI**.
- A pending agent-loop interaction has no automatic expiry by default and continues to keep its run and the **Session Host** active until it is answered or explicitly interrupted.
- A caller may set a bounded interaction deadline when it launches, starts, or spawns a run; expiry interrupts that run with an explicit interaction-timeout outcome and never synthesizes an answer.
- Electron, CLI, and MCP adapters use the **Local Session transport**, while an agent already running inside the **Session Host** invokes **Session Control** through an injected application port.
- The **Hive tool** is a new OpenWaggle-owned Pi-native extension capability to implement; it does not depend on Pi exposing Codex's collaboration tools or an existing subagent runtime.
- The Pi adapter registers the **Hive tool** through Pi's native extension tool surface and injects a capability-scoped Session Control port, preserving Pi tool-call and tool-result event semantics end to end.
- The externally served MCP `openwaggle_hive` tool is not the **Hive tool** and is not a second orchestration authority; it is an adapter over Session Control.
- The external MCP tool is named `openwaggle_hive` and its operations carry the **Hive CLI** subcommand names, so the agent's tool, the terminal, and MCP clients share one vocabulary; its canonical adapter reports **Session Control contract version** `2` in structured results.
- Contract-v2 `steer` requires an **Expected run identity** and means active-turn Steering message delivery; `replace` explicitly performs interruption followed by a new run.
- A legacy MCP `steer` request that cannot prove contract-v2 intent fails before mutation with `ambiguous_legacy_steer` and migration guidance; OpenWaggle never silently maps the old cancel-and-start meaning to true steering or vice versa.
- Existing MCP discovery, read, creation, and organization requests remain compatible where their semantics are unchanged; every incompatible mutation fails explicitly rather than being guessed from an older payload shape.
- The **Hive tool** carries the source session and run identity plus its **Session capability grant** into every Session Control operation.
- The Pi runtime injects no separate Delegations tool; the compact **Hive tool** exposes capability-filtered Delegation operations through the same Session Control port.
- `launch` accepts an initial objective and returns `sessionId` and `runId`, while `spawn` accepts a structured initial **Delegation specification** and returns `sessionId`, `runId`, and `delegationId` after atomic acceptance.
- A child receives a bounded current-contract summary and may use the **Hive tool** to update claims and state, wait on dependencies, submit evidence, or propose amendments.
- Delegation review operations are absent from the model-facing tool surface unless the caller's derived grant carries `delegations:review` for the exact target.
- **Session creation** returns an idle root identity, **Session launch** returns an independent root and its initial Run identities, and **Session spawn** returns a child and its initial Run identities.
- **Session launch** is atomic so a failed initial **Run start** cannot leave a successfully reported but unintended idle root Session.
- **Session launch** requires both `sessions:create` and `sessions:start`, validated together before mutation, rather than introducing a separate launch capability.
- **Session spawn** is atomic so a failed initial **Run start** cannot leave a successfully reported but unintended idle child session.
- Every **Session spawn** records **Spawn lineage** and returns a **Derived child-management grant** limited to the child and to operations allowed by the spawn authorization.
- Every **Session spawn** creates exactly one **Delegation Contract** whose objective is present at creation; its remaining fields may be completed progressively by authorized participants and the Session Host.
- A **Session creation** or **Session launch** without a parent assignment creates no **Delegation Contract**.
- **Spawn lineage** identifies the parent-child relationship, while the **Delegation Contract** describes the assigned outcome and is independent of the child session's runtime status.
- Objective, deliverables, acceptance criteria, and dependencies belong to one immutable **Delegation specification** revision.
- The spawning parent or another authorized reviewer may create a new **Delegation specification** with a recorded reason, while the child may only propose an amendment.
- Child-managed **Delegation scope claims** remain mutable across specification revisions.
- A new **Delegation specification** is delivered to an active child at its next safe agent-loop boundary, and a post-submission amendment moves the contract to `revision_requested`.
- A **Delegation state** is exactly one of `working`, `waiting`, `needs_attention`, `ready_for_review`, `revision_requested`, `accepted`, or `cancelled`.
- `working` means the child owns unresolved work, `waiting` means a declared external condition is pending, and `needs_attention` means an abnormal stop or failure left the assignment unresolved.
- `ready_for_review` means a result and evidence were submitted, `revision_requested` means an authorized reviewer requested another attempt, `accepted` means an authorized reviewer accepted a submitted outcome, and `cancelled` means the assignment ended without acceptance.
- Child Session idleness and Run activity never determine the **Delegation state** by themselves.
- A child may submit its **Delegation Contract** for review with a result and completion evidence, but it cannot accept its own assignment.
- Every **Delegation submission** has a stable identity and revision number, and its result, evidence, provenance, and review history are immutable.
- **Delegation evidence** is typed as `observed-command`, `workspace-diff`, `artifact`, `source-reference`, or `asserted-note`, and every item distinguishes Host-observed facts from child assertions.
- Acceptance criteria identify their supporting **Delegation evidence**, while large logs and artifacts remain in canonical storage and are included only through bounded authorized references.
- The Session Host validates evidence references and recorded facts without secretly rerunning commands; fresh checks run through a reviewer's ordinary authorized tools and are recorded through an explicit visible **Delegation verification** operation.
- Every **Delegation verification** identifies one exact immutable submission and its specification revision, records reviewer identity and bounded evidence, and never changes the Delegation state or accepts the submission implicitly.
- A Worker cannot verify its own submission through its contribution grant; verification requires the parent's derived review grant or another explicit `delegations:review` grant for that contract.
- Only the spawning parent through its derived grant, or another explicitly authorized user or client, may accept a submitted **Delegation Contract** or request revision.
- Acceptance identifies one exact **Delegation submission** rather than accepting every future revision of the contract.
- Acceptance identifies the exact **Delegation specification** revision evaluated with that submission.
- Reopening an accepted **Delegation Contract** requires a reason, preserves the prior submission and acceptance, and begins a new `revision_requested` cycle whose later evidence is appended in a new **Delegation submission**.
- `cancelled` is terminal; continuing cancelled work requires a new **Session spawn** and **Delegation Contract**.
- A write-capable child declares or updates its intended write **Delegation scope claims** before its first known mutation when possible; an unpredictable assignment may claim its entire Workspace.
- Read **Delegation scope claims** are informational, while overlapping write claims produce durable conflict evidence visible to the parent, affected children, GUI, CLI, and MCP clients.
- A **Delegation claim target** is a normalized exact `workspace-file`, recursive `workspace-tree`, or namespaced `named-resource`; arbitrary globs are not claim targets.
- Workspace-relative claim paths reject absolute paths, parent traversal, and unresolved aliases, and `workspace-tree` target `.` represents the entire Workspace.
- Several precise **Delegation scope claims** express disjoint targets instead of one complex pattern.
- A **Delegation conflict** is `live-overlap` when intersecting write claims target the same Workspace and `merge-overlap` when repository-relative claims intersect across distinct Workspaces of the same repository.
- Workspaces from unrelated repositories do not produce path-based **Delegation conflicts**, while a namespaced logical claim conflicts only within its declared project or repository scope.
- Live and merge overlaps are separately acknowledgeable and remain advisory regardless of severity.
- Conflict discovery is independently paginated and filterable by project, Working path, parent, Worker, Delegation, conflict kind, and `unacknowledged`, `acknowledged`, or `resolved` status without hydrating Session transcripts.
- A **Delegation scope claim** never blocks a write, reserves a resource, grants access, or widens Authorization.
- A known write outside every declared write **Delegation scope claim** is persisted as an **Undeclared write observation** without being prevented.
- Automatic **Undeclared write observations** require exact Worker, Run, path, claim-revision, and provenance attribution; an isolated managed-worktree Turn checkpoint satisfies that requirement.
- A shared or local Workspace diff is not attributed to one Worker when another Session could have produced it, so the Session Host does not create an **Undeclared write observation** from that ambiguous evidence alone.
- An authorized parent may acknowledge an overlap with a recorded reason, preserving the conflict history while marking the concurrency as intentional.
- A **Delegation dependency** targets another Delegation Contract and requires either `ready_for_review` or `accepted`; cycles are rejected.
- **Delegation dependencies** never delay **Session spawn** or create hidden Run scheduling, and a child may begin independent work before they are satisfied.
- A child that cannot progress until a **Delegation dependency** is satisfied may enter `waiting`, and the Session Host notifies subscribed participants when the required condition is reached.
- A dependent contract may submit evidence while a **Delegation dependency** is unsatisfied but cannot be accepted until every required dependency condition holds.
- `delegations:read` permits reading authorized contract state and history, `delegations:contribute` permits authorized participant updates and submissions, and `delegations:review` permits specification amendments and review decisions.
- **Session spawn** creates its **Delegation Contract** under `sessions:spawn` without requiring a redundant create capability.
- The child receives `delegations:contribute` only for its own contract, while the spawning parent's **Derived child-management grant** carries non-escalating `delegations:read` and `delegations:review` only for that contract.
- Delegation capabilities never disclose a linked transcript, queue body, Workspace resource, artifact, or other protected content without that resource's ordinary read capability.
- A named CLI client profile may receive any strict subset of Delegation capabilities within its existing target and Authorization ceiling envelope.
- The Session Host may validate machine-checkable completion evidence but never converts that validation into automatic acceptance.
- Run completion, interruption, failure, or Session idleness never implies that a **Delegation Contract** was accepted.
- A normally completed child run that did not explicitly submit its **Delegation Contract** causes the Session Host to submit the final result for review with `host-captured` provenance.
- An interrupted or failed child run never produces an implicit submission; its **Delegation Contract** remains unresolved and is surfaced as needing attention.
- Read-only and write-capable assignments use the same submission and acceptance boundary; an authorized parent may review and accept a read-only result immediately.
- A **Derived child-management grant** gives the parent no authority over unrelated sessions and gives the child no reciprocal authority over its parent or siblings.
- Recursive descendant spawning has no separate product depth limit under the **Codex parity baseline**; every parent independently remains subject to its **Parent concurrency limit**, authorization, and Session Host resource admission.
- Defaults apply only when neither the request, an Agent definition, nor a parent Session names a model: a Worker keeps its parent's model even when spawned into a project with a **Project default model**.
- A new Session's default comes from the personal **Project default model**, then the shared **Project default model**, then the app-wide **Default model**, then OpenWaggle's built-in model. Unlike source-control settings, a shared project value outranks the person's app-wide choice.
- A default that cannot run for this person (Pi does not report it available, or the project's **Provider restriction** refuses its provider) is skipped for the next one in that order, and the **In use** column of Settings → Connections → **Default model** says which default was skipped and why; being outside the person's **Enabled models** does not make a default unusable. Only when none can run does the **Provider restriction** fallback pick the first enabled model of an allowed provider.
- **Spawn profile inheritance** uses the parent's current model, thinking level, project, Workspace kind, tools, MCP, skills, sandbox, and approval mode when the spawn request supplies no authorized specialization.
- **Spawn profile inheritance** carries the parent run's **Authorization ceiling** into the derived child-management grant.
- Child-specific model, thinking, instructions, or agent-profile specialization may replace inherited defaults, while sandbox, approval, Authorization ceiling, filesystem, network, and credential settings may only stay equal or become more restrictive.
- **Spawn profile inheritance** applies only to a new child; messaging an existing session resolves that session's own **Target execution profile**.
- Internal **Launch profile seeding** copies the initiating Session's model, thinking level, tools, MCP, and skills when launch supplies no explicit values, while the new root's authorization resolves independently from the caller profile and **Authorization ceiling**.
- GUI launch uses the selected composer execution settings, while CLI launch resolves explicit flags before app-global defaults; neither path consults a project-level default model, and neither creates parent inheritance or a derived grant. Both hold their resolved model to the project's **Provider restriction** (ADR 0071).
- Multi-agent tools are enabled by default, but an OpenWaggle-hosted agent launches or spawns another Session only after a direct user request or an applicable project or skill instruction authorizes delegation; requests for depth, research, or thoroughness alone do not authorize additional agent work.
- Matching Codex, users may disable model multi-agent capability globally or for a project; disabling it removes Session-launch and Session-spawn operations from the OpenWaggle-hosted agent's **Hive tool** but does not disable GUI, CLI, or external MCP session discovery and management.
- OpenWaggle requires no named **Agent definition** for normal launch or spawn behavior and provides no mandatory implementer, explorer, reviewer, Queen, or Worker classes.
- The default launch or spawn behavior is represented by an absent **Agent role selection**, not by resolving a built-in or stored definition named `default`.
- Users may create project- and user-scoped **Agent definitions** with arbitrary stable names, and an authorized user or agent may select one independently for each launch or spawn.
- When no **Agent definition** is selected, the initiating agent describes the assignment through the **Delegation specification** and ordinary profile resolution supplies the execution defaults.
- **Agent definition discovery** is on demand and bounded; an explicitly supplied stable name resolves directly, while choosing among available specializations uses names, descriptions, and scopes without injecting every definition body into the Run.
- An **Agent definition** may narrow the exposed tools, skills, and MCP surface; select supported existing sandbox and approval modes; and supply model, reasoning, and Workspace defaults within the initiating caller's effective grants and **Authorization ceiling**.
- An **Agent definition** introduces no filesystem-path or network-domain policy language; those boundaries remain enforced by the selected existing runtime sandbox and approval mechanisms.
- Removing write-capable tools from an **Agent definition** is a tool restriction, not a read-only security guarantee; OpenWaggle describes an agent as read-only only when its effective runtime sandbox enforces that property.
- An **Agent definition** is not a Waggle preset: the former specializes one spawned agent, while the latter describes a one-shot collaborative workflow that may create several runs.
- Every custom **Agent definition** is authored as an **Agent definition document** with schema-versioned YAML frontmatter and a required non-empty Markdown body; JSON and TOML are not canonical authoring formats.
- Frontmatter contains machine configuration such as `name`, `description`, model, reasoning effort, tools, skills, MCP, an existing sandbox mode, an existing approval mode, and Workspace specialization, while the body supplies **Agent instructions**.
- **Agent instructions** and the per-invocation **Delegation specification** remain distinct prompt inputs: the former defines reusable agent behavior and the latter supplies the initial task and relevant handoff context.
- Runtime adapters map **Agent instructions** to the provider's appropriate agent-level system or developer instruction mechanism and never flatten them together with the Delegation task into one ambiguous prompt.
- An omitted Agent-definition `tools` field inherits the initiating caller's available tool surface, a non-empty list is an allowlist intersected with that surface, and an empty list exposes no tools.
- Agent definitions have no tool denylist; installing a new tool therefore cannot widen a definition that declares an explicit tool surface.
- Because Session Control uses one compact `hive` tool, optional Agent-definition `sessionCapabilities` narrows its operations through the existing **Session capability grant**: omission inherits permitted operations, a list intersects them, and an empty list permits none.
- Agent-definition `sessionCapabilities` is never an authority source and cannot add a Session Control operation the initiating caller lacks.
- Agent-definition discovery observes valid file changes without requiring an OpenWaggle or Session Host restart.
- Accepting a launch or spawn atomically captures a **Resolved Agent snapshot**; every existing Session keeps its snapshot when the source definition is edited, renamed, deleted, shadowed, or made invalid.
- A **Resolved Agent snapshot** records the selected definition's stable name, source scope, schema version, source digest, instructions, and effective specialization so Session behavior remains explainable without keeping a live source-file dependency.
- A Session cannot rebind or re-resolve its own **Agent role selection** during a turn or between later turns; using a changed definition requires creating another Session.
- A later launch or spawn uses the latest valid resolved definition; an invalid current definition emits a visible diagnostic and blocks only new uses of that definition.
- The **Agents page** lists project- and user-scoped definitions with scope, validity, and source provenance and provides Create, Edit, Duplicate, Import, and Delete actions.
- Agent-definition editing renders schema-driven frontmatter controls plus a Markdown instruction editor, validates through the same application service as the CLI, and writes the canonical Markdown document rather than a parallel database representation.
- Agent definition documents are ordinary files like skill documents; agents may create or modify them through normal filesystem tools when the effective sandbox and approval mode authorize the target path.
- GUI and CLI Agent-definition mutations pass through normal filesystem authorization and introduce no separate Agent-management capability.
- A Session that edits a definition and later spawns from it still cannot widen authority: the new **Resolved Agent snapshot** is intersected with the spawning Session's effective grants and **Authorization ceiling**.
- Agent definitions never appear as a management hierarchy in the Session sidebar; an optional **Agent role selection** appears only where a user or agent launches or spawns a Session.
- The **Session identity header** keeps the Session title primary and shows compact secondary metadata for its Queen or Worker role and selected **Resolved Agent snapshot** name; a non-lineage root with a selected definition shows only the Agent name.
- The **Hive activity surface** repeats the current Session's compact role and selected Agent name beside its lineage navigation so the information remains visible at the point of spawning and steering Workers.
- Session-sidebar rows retain only the approved `ChessQueen` or `Pickaxe` lineage glyph; their tooltip may include the selected Agent name and, for a Worker, its immediate parent, without adding another badge or changing the flat hierarchy.
- Every Run receives an **Agent Session identity context** containing its stable Session identity; Queen, Worker, or independent-root classification; immediate parent identity and title when present; selected **Resolved Agent snapshot** name and scope when present; current Workspace identity, mode, and Working path; and the Session Control operations currently available to that Run.
- The Session Host, not the model or Agent-definition Markdown, authors the **Agent Session identity context** from current authoritative state at Run start.
- The **Agent Session identity context** includes no sibling or child list, related transcript, queue body, or Hive-wide summary; the agent retrieves authorized related state on demand through the compact `hive` tool.
- A spawned Worker begins with fresh conversation context containing its **Agent instructions**, immutable **Delegation specification**, explicit handoff context and resource references, repository instructions and selected skills, and **Agent Session identity context**.
- Spawn never copies the Queen's transcript, hidden reasoning, Follow-up queue, or unrelated tool output into the Worker; shared Workspace files remain available through ordinary filesystem authorization.
- Any additional Session history requires an explicit authorized Session Control read; **Spawn lineage** alone gives a Worker no reciprocal transcript access to its parent or siblings.
- The frontmatter `name` is the stable Agent-definition identity; matching the filename is recommended for discoverability but the filename is not authority.
- Agent-definition YAML accepts only JSON-compatible data under a strict schema, rejects unknown fields, custom tags, aliases, includes, and environment interpolation, and applies explicit file and instruction size limits.
- The Markdown body is model instruction text rather than executable or trusted rendered HTML; links, code fences, and markup grant no capabilities.
- OpenWaggle publishes the **Agent definition schema** with the app, CLI, repository documentation, and user-facing website documentation, including field semantics, defaults, inheritance, reduction rules, examples, diagnostics, and migration notes for every schema version.
- An **Agent definition document** declares `schemaVersion` and may include the published `$schema` URL for editor completion; an unsupported version fails explicitly and is never interpreted as the current version.
- `openwaggle agents validate` performs syntax, schema, semantic, model/tool/MCP/skill resolution, permission-reduction, duplicate-name, and scope checks without starting a Session Host run.
- `openwaggle agents explain` reports the resolved definition, source and precedence, inherited/defaulted fields, effective reductions, and diagnostics without exposing credentials.
- `openwaggle agents import` uses a source-specific adapter for an explicitly named Codex, Claude, Cursor, Gemini CLI, GitHub Copilot, or OpenCode definition and produces an **Agent definition import plan** before any write.
- Import never passes foreign frontmatter directly to the OpenWaggle validator and never silently discards a field; every source field is classified as mapped, defaulted, dropped, incompatible, or requiring a user choice.
- Model, tool, MCP, and skill mappings resolve against Pi/OpenWaggle runtime catalogs rather than hard-coded vendor registries; unresolved or security-sensitive mappings block writing until explicitly resolved or explicitly accepted as a restrictive omission.
- The Settings import wizard and Hive CLI use the same conversion and validation application service; machine mode supports schema-versioned dry-run output and explicit non-interactive mapping inputs.
- A converted document is written only after the complete target validates, using a temporary sibling and atomic installation, and existing destinations are never overwritten without explicit intent.
- Successful conversion creates an **Imported Agent snapshot**; OpenWaggle never watches, executes, or automatically synchronizes the foreign source directory.
- `openwaggle agents import --refresh` re-reads the recorded source explicitly, runs the current source adapter, and presents the complete conversion diff before validation and installation.
- Refresh compares the current canonical document with its recorded import baseline; local edits require an explicit conflict resolution and are never overwritten by source changes silently.
- Missing, moved, or changed-type source files leave the canonical snapshot usable and produce refresh diagnostics rather than deleting or disabling it.
- Canonical custom definitions are discovered from `.openwaggle/agents/*.md`, then `.agents/agents/*.md`, then `~/.openwaggle/agents/*.md`; foreign tool directories are never loaded implicitly.
- Duplicate definition names in one scope are errors, and an invalid higher-priority definition shadows lower definitions with a visible diagnostic rather than falling through silently.
- Agent-definition restrictions such as tool and `sessionCapabilities` allowlists and sandbox or approval ceilings are intersected with the caller and cannot be overridden by explicit launch or spawn values.
- Agent-definition preferences resolve from an explicit authorized launch or spawn value, then the selected definition's model, reasoning, or Workspace default, then the configured subagent default, then parent inheritance.
- OpenWaggle deliberately differs from Codex custom-agent model precedence by allowing an explicit per-operation model or reasoning preference to override the definition default while retaining every definition restriction.
- Other omitted **Agent definition** settings inherit from the parent through **Spawn profile inheritance**, and every declared reduction or override is revalidated against the parent's live grants before the child starts.
- The **Parent concurrency limit** defaults to four but may be configured by the user to a higher or lower positive value.
- The effective **Parent concurrency limit** resolves from project `.openwaggle/settings.json`, then app-global SQLite settings, then the product default, with the first defined value winning.
- Settings UI and CLI configuration commands update those existing OpenWaggle stores; OpenWaggle does not introduce Codex TOML as its configuration format.
- A **Session spawn** that would exceed the **Parent concurrency limit** fails with a structured capacity result and is never silently queued.
- The **Host run ceiling** defaults to sixteen active Worker runs and may be configured by the user to a higher or lower positive value in app-global SQLite settings.
- The **Host run ceiling** counts active runs of agent-made sessions, and active runs of agents' work in the person's sessions, across every Hive owned by the Session Host; the person's runs in sessions the person made, the Host's wake of a Queen the person made, idle sessions, completed runs, waits, watches, indexing, and exports do not consume a slot.
- Only a run that an agent, a client profile, a **Scheduled task** firing an agent's work or the Host starts can be refused for capacity: in an agent-made session, or, except for the Host's wake, in a session the person made. A spawn, whoever asks for it, must satisfy its parent's allowance and the remaining **Host run ceiling** (`host_capacity_reached`); an agent's launch, and a message, Follow-up, queue delivery or Hive wake that starts such a run, must satisfy the ceiling (`host_run_ceiling_reached`) and, for a Worker, the **Parent concurrency limit** (`parent_concurrency_limit_reached`). Exhaustion is structured and retryable and never creates a hidden run queue.
- In a session the person made, the Host waking a Queen is always admitted (ADR 0030, amended 2026-11-10). So is any run the person starts (app, CLI, or another local-user client), even a Worker's, and any run the person's own queue action (resume, withdraw, reorder, edit) delivers, whoever wrote its Follow-up. Agents' work never stops the person working in another session, replying to a Queen, or starting a new session (ADR 0030, amended 2026-11-09).
- A Follow-up queue that an agent's Follow-up could not start in pauses with `parent-limit` at either limit. In any idle session, the person's first pending Follow-up in such a queue starts ahead of the agents' ones, which stay paused, unless an edit holds it or its authority changed (then it needs attention); after a failed, stopped or timed-out Run, the person's own retry starts when the limit holds back an agent's. So the person's Follow-up never waits behind agents' work and agents gain no slot from it. A Hive wake starts past agents' Follow-ups in such a queue. A failure, stop or profile revocation of a Run replaces such a pause with its own reason, as does Host loss while a Run was active or while the idle queue still holds the person's pending Follow-up, and a limit never relabels another pause (ADR 0030, amended 2026-11-10).
- The **Host run ceiling** is resource admission only: it introduces no Workspace lock, session-count limit, lineage-depth limit, or restriction on reading and organizing sessions.
- Settings and capacity responses show the effective parent allowance and remaining host slots so a raised **Parent concurrency limit** is not mistaken for immediately available host capacity.
- CI uses a deterministic controllable Pi provider to cover Session Host ownership, spawn lineage, shared and isolated Workspaces, steering, Follow-up delivery, waits, interruption, authorization, event resynchronization, exports, crashes, and all boundary adapters without network or paid-provider variability.
- The **Live orchestration smoke suite** is a release gate, not an ordinary CI job; it must spawn real child agents through an OpenWaggle-hosted parent and exercise GUI, Hive CLI, and external MCP observation and control against the same Session Host.
- Release evidence records provider/model identity, packaged app version, platform, session and run identities, workspace selections, commands, expected and observed state transitions, and final outcomes without recording credentials or sensitive transcript content.
- A release cannot claim Session Control or Codex parity when the **Live orchestration smoke suite** is skipped or fails on the release candidate.
- A spawned child is a normal durable session that remains searchable, readable, exportable, and directly openable subject to authorization.
- An ordinary message sent while viewing a Worker stays in that Worker Session and does not reopen or revise its completed **Delegation Contract**.
- A **Cross-session report** is the explicit exception: `upstream` resolves to the immediate parent, `queen` resolves to the Hive root, and downstream delivery requires a named or stable Worker target; multi-target or descendant broadcast must be explicit.
- Report target resolution is deterministic: `upstream` and `queen` resolve from recorded **Spawn lineage**, a stable Session identity resolves directly, and a human-readable Worker reference resolves only when it uniquely identifies an authorized target.
- An absent or ambiguous report target returns a structured result with authorized candidate identities so the agent can clarify; OpenWaggle never guesses a target or expands ambiguity into a broadcast.
- A **Cross-session report** may request a reply; the Session Host assigns its stable report and correlation identities, and a reply is another authorized report that names the report it answers and retains the correlation identity.
- A caller may use **Session wait** with a bounded timeout to await a correlated reply. Neither the wait nor a non-ancestor reply request starts a Run; from a non-cancelled Worker to its idle parent or Queen, `requestReply: true` implies `wake: true` (ADR 0030, amended 2026-12-21).
- Immediate consultation with any other idle target requires a separate explicit Run-creating or messaging operation and its corresponding Session capability; reporting never hides that cost or authority boundary.
- A report request validates every target and required route before mutation, then succeeds only after the report and one per-target delivery record are durably committed together; a failed request creates no partial report.
- Each accepted target delivery is independently `pending` until the Session Host atomically appends its unique report context item to a target Run and marks it `delivered`; uniqueness by report and target makes recovery retries idempotent.
- Report status proves durable acceptance and model-context delivery only. It never claims that an agent read, understood, agreed with, or acted on the content, and a correlated reply remains a separate report fact.
- **Session wait** may await per-target report delivery or a correlated reply, and multi-target results preserve the status of every explicit target.
- The Session Host records each **Cross-session report** with source Session and Run identity, target identities, author provenance, and delivery state, then supplies it to an active target at its next safe agent-loop boundary or to an idle target on its next Run.
- The host presents report content in a provenance-labelled peer-agent context envelope below system, developer, and user instructions; Queen or Worker lineage never changes its instruction priority.
- A receiving agent evaluates a report under its own immutable Agent snapshot, current instructions, capabilities, and Authorization ceiling; report text cannot itself mutate authority, Agent definitions, Delegation Contracts, queues, Sessions, or Runs.
- Reporting is an agent capability, not a GUI interaction mode: the user requests it in ordinary conversation, the current agent invokes the explicit Sessions report operation, and OpenWaggle projects the tool activity and delivered context through its existing transcript surfaces.
- OpenWaggle adds no report-specific composer mode, slash command, target picker, overflow action, card, or unread workflow; CLI and MCP clients retain the structured report operation needed for machine interaction. The one display (ADR 0059, amended 2026-12-21): a target Session lists its still-pending FYI reports read-only in a collapsible bottom tray of the **Hive panel** (with a one-click **Wake to read** button when idle), so the person sees pending reports without cluttering the composer.
- A report does not answer a Worker's request for help, because it changes no **Delegation Contract**; when its source is that Worker's parent, the report outcome says so and names how to answer (steer, Follow-up or message). The parent's agent or the person messaging the Worker answers it.
- A **Cross-session report** never steers, interrupts, replaces, or reopens a Run and never creates, submits, accepts, reopens, or requests revision of a **Delegation Contract**. Two wake exceptions apply to an idle parent or **Queen Session**: a plain report from an `accepted` or `ready_for_review` **Worker Session** wakes it once that Worker's Run ends (ADR 0030, amended 2026-12-04), and a report with `wake: true` or `requestReply: true` from any non-cancelled Worker wakes it immediately (ADR 0030, amended 2026-12-21).
- Spawn establishes only the narrow write-only lineage reporting routes required for a Worker to report to its immediate parent or Queen and for an authorized parent to report to its managed child; these routes grant no reciprocal Session read or management authority.
- Reports to any other sibling, descendant, unrelated Session, or multi-target set require `sessions:report` authorization for every explicit target; no natural-language mention silently broadens the route.
- The **Hive panel** lists the whole **Hive** under its root rather than one Session's parent and direct Workers, and links to each Session instead of duplicating its transcript; the **Hive activity surface** only summarizes it. Its default view is a tree: each Worker sits under the Session that spawned it, siblings in creation order, a parent showing `n Workers` and, while collapsed, a roll-up of descendants that need you and, muted, those waiting for an agent. Archived Workers are hidden from the tree (`n archived` on their parent) until **Show archived**, except one with live children. Its **By next actor** view groups the same rows by **Next actor**, each deeper row naming its parent as **Spawned by ⟨parent⟩**. Every Hive surface names a parent that way: the sidebar's Pinned Worker line and tooltip, and the Session Summary's Hive row.
- A **Worker Session** appears as a top-level item in the Session sidebar only as a **Pinned session**; the **Hive panel** always lists the full Hive, and a Queen's sidebar card may expand an inline drawer of only her currently actionable Workers (**Needs you** and **Running Workers**), linking to the Hive panel for the rest. Interacting with a Worker exempts it from Hive cleanup without adding it as a top-level sidebar row. While a Worker Session is open, its **Queen Session**'s sidebar row keeps a secondary highlight (the active background under a neutral/accent ring, without `aria-current`).
- The **Hive panel** groups live Workers by **Next actor** (ADR 0059, superseding the state groups of ADR 0051): **Needs you** (the person: `Waiting for your approval`, `Waiting for your answer`, `Stuck — no agent will pick it up`), **Waiting for ⟨parent⟩**, one group per parent (`Ready for review`, `Run failed, ⟨parent⟩ notified`, `Run cut off when the app closed, ⟨parent⟩ notified`, `Asked ⟨parent⟩ for help`, `Finished its turn`), **Working** (`Working`, `Revising`, `Connecting`, or no Delegation yet), and **Closed** (`Accepted`, `Cancelled`). A **Queen Session** with her own parked request is listed under **Needs you**. Every surface uses the same rule: the panel's groups and State cells, the tree's collapsed roll-up (`1 needs you`, then a muted `2 waiting`), the Session Summary's Hive row, the Queen's sidebar row (one-line/folded tooltip names `1 needs you` and `2 waiting for ⟨Queen⟩`; Compact and 3-Zone cards show a Worker count pill with `· ● n` when Workers need you and both counts in its accessible label), and the Panel rail (`Hive · needs you`). Only **Needs you** reaches the person outside the panel; parent agents still receive every orchestration update. **Done** names only a finished Run (a sidebar row's state, its project's **Roll-up pip** and a row's live Run state), never a Hive group.
- The **Next actor** of a Hive member is, in order: `user` when a Run parked an approval or question for the person; `none` for an accepted or cancelled Delegation; for `needs_attention`, `parent` when the parent will pick it up (an active Run, or Follow-ups its running queue will deliver) and `user` (**Stuck**) when it will not; `parent` for `ready_for_review` and `waiting`; `worker` for `revision_requested` and `working`. The Hive tool, CLI and MCP report it as `nextActor` beside the **Delegation state**, computed by the same rule.
- A `needs_attention` the Session Host set for a failed or interrupted Run clears when a new Run starts on the Worker from any source, back to `revision_requested` if the failure interrupted a revision and to `working` otherwise. One the Worker set to ask its parent for help clears when the parent's agent or the person delivers anything to it (a Follow-up, a message or a started Run, steering, a promotion or a replacement) or when the Worker sets itself back to `working`; a Scheduled task firing as the person, another Session's agent, a client profile and a report do not clear it (ADR 0059, amended 2026-12-14). The failure stays in the transcript, the Delegation history and the parent's orchestration updates.
- Archiving an Active Worker changes only its organization: the Session Hub's Hive row still counts it as active, while the **Hive panel** hides it from the tree (or, in **By next actor**, moves it to the collapsed `Archived · n` group, which never opens itself); **Show archived** or expanding the group shows the Worker's state, and its menu offers **Unarchive**.
- Completing a child does not archive or hide its durable session automatically.
- Child completion persists its full result in the child and produces an **Orchestration update** for the parent without creating a **Steering message** or **Follow-up message**.
- A parent **Run interruption**, replacement, completion, or session archival does not interrupt child runs automatically; child sessions and their active work remain independently controllable and durable.
- **Descendant interruption** is explicit and may target one child or all active descendants, matching Codex's separate individual-agent and stop-all controls.
- `interrupt-descendants` snapshots active recursive descendants deepest first, interrupts their exact Run identities, leaves the parent Run untouched, and reports each accepted Session/Run/state revision; native Pi uses the equivalent `interrupt_descendants` action.
- Every classic and Waggle Run persists a non-model **Run boundary** in Pi history. Projected nodes inherit the nearest ancestral Run identity, and `items --run <run-id>` retrieves that attributed slice through an indexed query without buffering the whole Session.
- **CLI client profile revocation** and **Session Host loss** remain security and recovery exceptions whose already-defined cascade rules take precedence.
- An active parent **Session wait** returns matching child results immediately; otherwise an active parent receives the **Orchestration update** at its next safe agent-loop boundary.
- An idle parent does not start a run for an **Orchestration update**; the **Hive activity surface** shows it and the next parent run receives any pending updates.
- Several child completions may be batched into one compact **Orchestration update** while their complete results remain readable from each child.
- A **Session wait** accepts one or more target identities, requested conditions, recent **Session event cursors**, and a bounded timeout, then returns compact current state and updated cursors for every target.
- A **Session wait** wakes when the first target reaches a requested condition and does not wake for every streaming event.
- A **Session wait** owns its event subscription and its **Session resynchronization**: an unavailable cursor or a slow-consumer drop makes it reload canonical state and keep waiting, so it never returns `resync_required` to its caller.
- The GUI consumes a **Session subscription**, while **Session watch** exposes the same authorized feed through the CLI.
- **Session discovery** searches title, initial objective, and current preview through **Session discovery text**, while **Transcript search** is broader: the default of an agent's `hive search`, which matches words and names each Session's best matching message, the most recent of equals, with a snippet of it.
- A Session without an explicit title receives a generated **Session title**: a root from its first message after showing a **Provisional title**, a Worker from its Delegation objective at Spawn. Only a root may receive **Title refinement**.
- Title generation is always asynchronous: it never delays a Run, a Spawn, or any other Session operation, and every generated Session shows a **Provisional title**, or the default title when its first message has no text, until its generated title lands.
- Changing a **Session title** by generation, **Title refinement**, **Title regeneration**, or rename never changes the Session's sidebar recency.
- An explicitly given or renamed **Session title** is never replaced by generation, and a fork inherits its source's title marked as a fork or copy.
- The default **Session discovery mode** is hybrid: exact lexical matches and semantic matches contribute candidates to one ranked result set.
- A lexical **Session discovery mode** remains available for exact and deterministic automation, while a semantic mode permits concept-only retrieval.
- Hybrid **Session discovery** falls back to lexical retrieval when its local semantic model or vector index is unavailable and reports that degradation to the caller.
- **Semantic discovery readiness** distinguishes model availability, projection progress, freshness, and failure so callers never interpret degraded hybrid results as complete semantic results.
- A semantic-only **Session discovery mode** never substitutes lexical results; when semantic retrieval is unavailable it returns **Semantic discovery readiness** and starts or identifies the relevant **Semantic discovery preparation**.
- A caller may wait for **Semantic discovery preparation** only with an explicit bounded timeout.
- Semantic **Session discovery** may match a query and **Session discovery text** written in different supported languages.
- Packaged semantic discovery uses the pinned Q8 `Xenova/multilingual-e5-small` revision offline, verifies every bundled file by SHA-256, and never downloads a model at runtime.
- Lexical **Session discovery** reflects committed discovery-text changes immediately, while a **Semantic discovery snapshot** is published asynchronously after completed-message boundaries.
- **Semantic discovery preparation** wakes on committed source changes, retains a recovery poll, publishes readiness through **Session watch**, and carries one stable preparation-operation identity through ready or failed publication.
- Hybrid **Session discovery** combines current lexical results with the latest **Semantic discovery snapshot** and reports its coverage, pending count, and freshness.
- A semantic caller may require a fresh **Semantic discovery snapshot** only with an explicit bounded wait.
- Every **Session discovery** result carries **Session discovery evidence** without exposing model-specific ranking values as a stable API contract.
- Raw lexical, vector-distance, and fusion scores are available only through explicit diagnostics.
- **Session discovery** evaluates the complete authorized corpus but returns pages from a bounded **Session discovery window**.
- Exact semantic candidate search remains the default while the reproducible 50,000-session benchmark stays within the accepted latency budget; approximate search requires measured evidence at the supported-machine or observed-corpus crossover.
- Exhaustive traversal belongs to session listing and indexed metadata filtering, not hybrid or semantic discovery.
- The first discovery page fixes one short-lived **Session discovery window**, and its **Session discovery cursor** preserves that ranking while the underlying session corpus changes.
- A **Session discovery cursor** is bound to its caller, query, authorization scope, and lexical and semantic index revisions; it cannot be transferred to another caller.
- Authorization is re-evaluated for every discovery page, and an expired or host-lost **Session discovery cursor** fails explicitly instead of silently starting a different traversal.
- A **Session read** never resumes, loads into the agent runtime, or subscribes to its target and never returns unbounded history in one response.
- Complete authorized history remains readable through cursor-paginated **Transcript read snapshots**; CLI whole-history output streams those pages without accumulating the transcript in memory.
- The existing code concept `SessionWorkspace` is renamed to **Session conversation view**, including its shared type, repository method, IPC contract, renderer state, and tests, before filesystem **Workspace resource** APIs are introduced.
- “Workspace” is reserved for an execution working tree and its bindings; conversation-tree selection and transcript projection never use that term in public or internal APIs.
- A **Transcript read snapshot** defaults to the active branch fixed when the read begins, while a caller may select another branch explicitly.
- Whole-tree transcript reading is explicit and emits each shared node once with its parent and branch identities instead of duplicating common branch history.
- One **Run start** creates one **Transcript turn**, and every **Transcript item** produced before that run's terminal outcome belongs to that turn.
- A **Steering message** adds items to its existing **Transcript turn**, while delivery of a **Follow-up message** starts a new run and therefore a new turn.
- Legacy transcript items whose exact historical run boundary cannot be recovered use explicitly synthetic turn identities.
- **Transcript turn** pages default to newest-first traversal, while callers may request oldest-first traversal for replay or complete reading.
- **Transcript items** within one turn are always ordered chronologically, and a bounded recent-turn slice is returned chronologically after selection from the newest end.
- A none **Transcript item view** returns turn structure and counts, summary returns bounded previews and activity metadata, and full returns complete durable item content within page limits.
- Oversized attachment bodies and binary data remain referenced in every **Transcript item view** until explicitly read through their authorized resource operation.
- **Transcript search** may locate relevant turns before a caller reads surrounding pages or traverses the complete **Transcript read snapshot**.
- The default **Transcript search scope** includes visible user and assistant text, orchestration updates, tool names and outcomes, and attachment filenames.
- Tool arguments and results, extracted attachment bodies, and visible reasoning enter a **Transcript search scope** only when explicitly requested and authorized.
- Hidden reasoning and inaccessible resource content never enter a **Transcript search scope**.
- Lexical **Transcript search** is incrementally available by default, while semantic or hybrid transcript retrieval requires an explicit **Semantic transcript projection** for one session or a bounded session set.
- **Semantic transcript projection** preparation uses observable readiness, progress, failure, and explicit bounded waiting without blocking lexical transcript search.
- The **Semantic transcript storage policy** caps the rebuildable cache at 5,000 recent searchable nodes per Session, 50,000 node records, 64 MiB of vectors, and 10,000 queued nodes; inactive scopes expire after seven days.
- Active semantic prepare, bounded wait, and search operations hold durable expiring leases, so least-recently-used cleanup never evicts their scope and host loss cannot leave a permanent lease.
- A scope outside the **Semantic transcript storage policy** reports terminal `partial` readiness with searchable, eligible, and prepared counts. `requireFresh` waits only for admitted work, hybrid retrieval degrades explicitly to complete lexical search, and complete Transcript reads remain unaffected.
- Every semantic transcript match identifies the exact turn and item range from which bounded context can be read.
- Canonical **Session export** is lossless schema-versioned JSONL streamed from the authorized read snapshot rather than copied from Pi's runtime session file.
- Markdown **Session export** is a human-readable derived rendering and does not promise lossless round-tripping.
- A **Session export bundle** adds a manifest and only those authorized resources the caller explicitly requests, recording integrity metadata for each included artifact.
- A **Session export** may snapshot an active session without interrupting it, includes only durable items through a fixed high-water mark, and identifies an incomplete active turn explicitly.
- A caller may request bounded waiting for an idle export snapshot, but export never waits indefinitely or includes uncommitted streaming tokens.
- A **Session export** includes Follow-up queue state, revision, counts, and item identities by default but excludes pending message bodies.
- Queued message bodies enter a **Session export** only through explicit inclusion with `sessions:queue` and `sessions:read`, and the export manifest records whether they were included or omitted.
- Canonical JSONL **Session export** preserves every selected authorized record unless the caller explicitly selects an **Export redaction profile**.
- An **Export redaction profile** records each omission or replacement and never makes inaccessible content readable.
- **Session export** defaults to the active branch captured in its read snapshot, while one other branch or the whole session tree requires explicit scope selection.
- Whole-tree **Session export** emits shared nodes once with parent and branch membership, and every export manifest declares its branch scope.
- A file or bundle **Session export** refuses to replace an existing destination unless overwrite intent is explicit.
- A file or bundle **Session export** becomes visible at its final destination only after its temporary artifact is complete, validated, and atomically installed.
- A destination **Session export** runs as a **Session export operation** with identity, progress, status, bounded wait or watch, and cancellation, and continues if its initiating client disconnects.
- A stdout **Session export** remains a foreground stream owned by its client connection and is not a durable **Session export operation**.
- Each session has at most one semantic representation of its **Session discovery text**; default discovery never embeds every transcript message.
- **Session discovery** returns bounded cursor-paginated summaries and never loads, resumes, or subscribes to a matching session.
- Session-list and **Session discovery** cursors remain deterministic when sessions share the same update time or search rank.
- Matching Codex, the **Hive CLI** defaults list, search, and interactive selection to **Session catalog scope** `working-path`; `--project` includes every Workspace in the resolved repository project, and `--all` selects the complete authorized catalog.
- An explicit stable Session identity addresses that Session directly regardless of the caller's default **Session catalog scope**, while normal authorization and discoverability checks still apply.
- A **Session link** addresses its Session wherever a stable Session identity does, with the same authorization and discoverability checks.
- Opening a **Session link** only shows its Session: an archived Session opens with its archived notice and stays archived, an unknown one is reported as not found, and opening never starts a Run or changes the Session (ADR 0056).
- The internal **Hive tool** requires an explicit **Session catalog scope** for discovery beyond the current session's Working path, preventing model-generated searches from broadening silently while still permitting authorized all-session retrieval.
- The **Local Session transport** uses an authenticated Unix-domain socket or Windows named pipe with request-response commands, subscriptions, version negotiation, canonical snapshots, and bounded **Session event cursors**.
- The Electron main process projects **Session Host** events to renderer IPC so CLI and agent actions update every open window live.
- A Session snapshot includes a state revision and **Session event cursor**; subscribing after that cursor replays any events still in the bounded host window before continuing with live ordered events.
- A cursor from another host instance, an expired cursor, or a slow consumer whose bounded delivery buffer overflows receives structured `resync_required` and performs **Session resynchronization**.
- Durable Session state, transcript items, and completed-operation records are authoritative; event notifications and their replay window are transient projections and are not an export or audit log.
- Client event consumption never applies backpressure to an agent run, Follow-up delivery, or another client; a lagging client is disconnected and resynchronizes instead.
- A **Blocking agent-loop interaction** announces itself politely and is reachable without the user losing their place in the composer, and the shortcut that reaches it belongs to the **Shortcut registry**.
- No **Authorization decision** is bound to a single keystroke, because a mistyped key must not be able to grant a capability.
- An extension renders its own contributions freely in the **Transcript agent-loop surface** and owns a **Custom desktop interaction** end to end.
- An **Authorization request** and the standard user-input requests are presented by OpenWaggle's own prompt, which an extension cannot replace, although it may still contribute a dialog, a transcript card, or a status widget alongside that prompt.
- A status widget belongs to the run rather than to any single pending interaction.
- An **Authorization request** is distinct from informational notifications and user-input requests because it can produce a reusable scoped grant.
- An **Authorization request** identifies its action, requester, exact target, and effect in user-facing language.
- A session **Authorization mode** overrides its project's mode, which overrides the global default.
- A session or project without an **Authorization mode override** inherits the next level's default, and clearing an override restores that inheritance.
- Before a session exists, the composer may hold a **Draft authorization override**. First send creates the session, persists that explicit choice as its **Authorization mode override**, and only then launches the task.
- A draft without a **Draft authorization override** continues to inherit the project or global default; first send does not copy that effective default into the session.
- The **Effective authorization mode** is resolved when an **Authorization request** occurs rather than when the session is created, so changing a project or global default applies to existing sessions that hold no override.
- The **Effective authorization mode** is the less permissive of the live global/project/session mode chain and the active run's **Authorization ceiling**.
- The zero-setup **Local-user identity** follows the user's normal Authorization settings, while a named external **CLI client profile** defaults to an **Ask for Approval** Authorization ceiling so an inherited global or project **YOLO (Full Access)** preference cannot elevate that restricted profile implicitly.
- A **Run authorization override** takes precedence over the global/project/session mode chain for that run but remains clamped by its **Authorization ceiling**.
- A CLI `--yolo` option is shorthand for a YOLO **Run authorization override**, not for changing a persistent **Authorization mode override**.
- Reducing the scoped **Authorization ceiling** of an active run takes effect at its next authorization boundary and on every later descendant spawn; it does not terminate an already executing tool call or undo a completed action.
- An unresolved **Authorization request** is re-evaluated against a reduced ceiling, and every subsequent protected action uses the newly constrained **Effective authorization mode**.
- **YOLO (Full Access)** resolves **Authorization requests** automatically but leaves unrelated user-input requests pending for the user.
- A **Request purpose** is declared where the request is raised, never inferred from its wording.
- A request whose **Request purpose** is disclosure or external navigation is never answered automatically in any **Authorization mode**, because its consequence is the user's to accept.
- **YOLO (Full Access)** is the global default **Authorization mode** for new projects and sessions without an override.
- **Ask for Approval** presents only **Authorization requests** that are not already covered by a **Scoped authorization grant**.
- A **Scoped authorization grant** applies only when its project, requester, capability, and resource or destination all match.
- An **Authorization request** produces exactly one **Authorization decision**.
- A surfaced **Authorization request** has exactly one **Authorization history entry**, which changes from pending to the final **Authorization decision** instead of creating separate request and resolution cards.
- Changing a session to **YOLO (Full Access)** resolves its pending **Authorization request** automatically; changing to **Ask for Approval** governs subsequent requests without revoking completed authorization decisions.
- **YOLO (Full Access)** does not create authorization prompts, authorization transcript entries, approval counters, or a separate authorization log; authorized work remains visible through its normal activity or result presentation.
- The composer trigger presents the effective **Authorization mode** compactly as `YOLO` or `Ask for approval`; its open menu exposes exactly the canonical **YOLO (Full Access)** and **Ask for Approval** choices. Inheritance stays internal, and the menu checks the effective choice without adding a user-facing default option. This control remains composer-resident before and after first send and is never duplicated in the **Session Summary**.
- An active **Agent notification** is presented in a **Notification stack** clear of the composer, never as an authorization prompt or transcript card.
- A **Notification stack** fronts the most severe active notice and stacks additional notices behind it.
- The composer area is reserved for requests that hold the run, so the surface a user acts on is always the one nearest the prompt input.
- An informational or warning **Agent notification** leaves the **Notification stack** on its own; an error one stays until the user dismisses it.
- Time towards leaving the **Notification stack** accrues only while the application window is focused, so a notice cannot expire unwatched.
- An informational **Agent notification** is ephemeral and does not create transcript history.
- A warning or error **Agent notification** creates exactly one **Durable notification notice**.
- An **Extension contribution surface** is rendered inside an **Extension contribution container**.
- A visual **OpenWaggle desktop contribution** has exactly one **Extension contribution runtime**.
- A visual **OpenWaggle desktop contribution** has exactly one **Extension execution placement**.
- A **Federated module runtime** receives an **Extension SDK surface** instead of importing OpenWaggle internals.
- A **Federated module runtime** may use **OpenWaggle shared extension modules**, but the required contract is the **Extension mount context**.
- A **Federated module runtime** starts by calling the extension module with an **Extension mount context**.
- An **OpenWaggle shared extension module** may be distributed through an **OpenWaggle publishable package**.
- The **Extension SDK package** is the **OpenWaggle publishable package** for the **Extension SDK surface**.
- The **Extension SDK package** must not expose OpenWaggle renderer components, Electron IPC internals, writable stores, main-process services, Pi SDK package types, or development fixtures.
- The **Extension SDK package** is browser-safe and must not import Electron, Node built-ins, main-process services, renderer stores, or Pi SDK packages.
- The **Extension SDK package** owns the **Canonical package source** for author-facing extension SDK APIs, and OpenWaggle app code should consume that package source through the workspace.
- The **Extension SDK package** exports **Public boundary schemas** alongside TypeScript types for public manifests, contributions, broker payloads, docs discovery, and agent-loop interactions.
- The **Extension SDK package** exposes helper APIs around **Public boundary schemas** for common author workflows such as defining and validating extension manifests.
- A **Public boundary schema** must not expose internal lifecycle stores, application services, or renderer implementation state.
- Exporting **Public boundary schemas** makes `effect` a **Package runtime dependency** of the Extension SDK package.
- Effect Schema is the primary **Public boundary schema** format for the first Extension SDK package release; generated JSON Schema may be added later as a secondary artifact.
- The **Extension SDK package** stays free of React.
- The **Extension React package** depends on the **Extension SDK package** and carries React plus React DOM as explicit peer dependencies.
- `react` and `react-dom` at `^19.0.0` are the initial **Package peer dependency** ranges for the Extension React package.
- The first Extension React package release includes Extension React primitives for buttons, inputs, textareas, checkboxes, selects, badges, panels, stacks, fields, and alerts.
- Extension React primitives use the **Extension UI style contract** instead of importing OpenWaggle app CSS.
- The first public publishing scope includes the Extension SDK package, Extension React package, Waggle core package, and Pi Waggle package.
- The **Pi Waggle package** depends on the **Waggle core package** so Pi users can install one package for Waggle mode.
- The **Pi Waggle package** declares explicit Pi package **Package peer dependency** ranges instead of wildcard peers.
- The **Pi Waggle package** may re-export commonly used stable **Waggle core package** types and helpers, but it is not a full mirror of every core API.
- The **Waggle core package** can be used without the **Pi Waggle package** when another tool wants Waggle mode without Pi-specific integration.
- The **Waggle core package** is runtime-neutral and must not import Pi SDK packages, Electron, Node built-ins, OpenWaggle renderer stores, or app services.
- An **OpenWaggle publishable package** is distinct from the OpenWaggle desktop app artifact and from a **Development extension fixture**.
- A **Pinned session** is one session; it appears in the **Pinned section** and not in its project group, so no session is listed twice.
- A **Pinned session** keeps its pin when archived; the row leaves the **Pinned section** while archived and returns on unarchive.
- **Archived items** offers Undo only for restore, because restore is reversible by archiving again; Undo archives again exactly the items that restore brought back, with the **Archive time** each had. Deleting from **Archived items** stays permanent, is always confirmed first, once per bulk action, and never deletes a selected session that is no longer archived.
- Opening an item from **Archived items** shows the session with the archived notice and its Restore action; opening alone never restores it, so it stays out of the sidebar until the user restores it.
- The **Pinned section** is ordered by exactly one **Pinned sort**; only **Manual order** is user-authored, and the derived sorts never overwrite it.
- A **Pinned shortcut** belongs to a **position** in the **Pinned section**, never to a particular **Pinned session**.
- Projects are not pinnable: quick access is expressed only through **Pinned sessions**.
- Multiple **OpenWaggle publishable packages** can share one **Package publishing workflow** while remaining separate packages.
- An **OpenWaggle publishable package** has an **Independent package version** even when it uses the shared **Package publishing workflow**.
- The **Release Please package workflow** is the selected **Package publishing workflow** for OpenWaggle publishable packages.
- The **Release Please package workflow** is separate from the **App release workflow** even though both live in the same repository.
- An **OpenWaggle publishable package** ships **Dual package output**.
- **Dual package output** is produced by a **Plain TypeScript package build** unless a future package has a documented reason to bundle.
- An **OpenWaggle publishable package** exposes public imports only through its **Package export boundary**.
- Changing a **Package export boundary** is a public package contract change.
- An **OpenWaggle publishable package** declares **Package side-effect metadata** explicitly.
- An **OpenWaggle publishable package** declares **Package publish access** as `public`.
- **Package tarball contents** include built outputs and package docs, not TypeScript source files, tests, fixtures, local scripts, configs, or caches.
- **Package import boundary checks** enforce browser-safe, runtime-neutral, and adapter-layer package boundaries during `bun run check`.
- The **Release Please package workflow** requires **Package publish validation**, not full desktop app release validation, unless app code changed.
- A **Package release commit** affects only the OpenWaggle publishable package paths it touches directly.
- The **Package release PR** is the explicit human gate before automated package publication.
- The **Release Please package workflow** uses **Trusted package publish** after the Package release PR is merged.
- A **Trusted package publish** runs only from a **Package publish event**; recovery dispatch must name one exact Package release tag.
- A **Package namespace bootstrap** creates setup-only placeholders and is not a real package release or a local release fallback.
- **Package publish validation** includes a **Package provenance gate** before package publication.
- **Package publish validation** includes **Package manager smoke tests** for npm, pnpm, Yarn, and Bun where practical.
- **Package publish validation** includes **Package API snapshots** for public package exports.
- **Package API snapshot checks** should use API Extractor-style declaration reports if practical, otherwise a deterministic repository-owned declaration snapshot script.
- An **OpenWaggle publishable package** has its own **Package changelog** and **Package release tag**.
- An **OpenWaggle publishable package** has its own **Package GitHub release**.
- A published desktop app version gets exactly one **Release announcement** in `#releases`; each **Package GitHub release** gets exactly one in `#package-releases`.
- An **OpenWaggle publishable package** has a **Package README** and a comprehensive **Package documentation page** on openwaggle.ai.
- **Package API snapshots** are internal validation artifacts and are not explained in user-facing **Package documentation pages** or **Package READMEs**.
- Package documentation pages live in the **Packages documentation section**.
- The initial **Packages documentation section** contains overview, Extension SDK, Extension React, Waggle core, and Pi Waggle pages.
- An **OpenWaggle publishable package** may require a **Dependent package bump** when one of its OpenWaggle package dependencies changes.
- A **Published package dependency range** uses a caret semver range for the released dependency version.
- The **Pi Waggle package** receives a **Dependent package bump** whenever the **Waggle core package** changes.
- The **Extension React package** receives a **Dependent package bump** whenever the **Extension SDK package** changes.
- Each **OpenWaggle publishable package** uses semver for its public contract.
- The initial **Package engine baseline** is Node.js `>=22.19.0` for every OpenWaggle publishable package.
- The **Initial public package version** for the Extension SDK package, Extension React package, Waggle core package, and Pi Waggle package is `0.1.0`.
- The first public package release requires the `@openwaggle` **Package namespace** to be owned and configured; OpenWaggle publishable packages do not use a temporary scope.
- The **Extension capability broker** authorizes calls made through the **Extension SDK surface**.
- **Extension author documentation** is the source of truth for the public **Extension SDK surface**.
- **Agent-facing installed documentation** is derived from user-facing OpenWaggle documentation at build or packaging time and exposed through a Pi-style package-local `docs/` directory.
- **Agent-facing installed documentation** includes the full OpenWaggle documentation set and installed Pi documentation so self-modifying agents can inspect product and runtime contracts locally.
- **Agent-facing installed documentation** starts at an **Installed docs index** with stable paths and topic aliases.
- A **Docs discovery capability** returns local paths, titles, anchors, keywords, aliases, and source metadata inside **Agent-facing installed documentation** for known documentation topics.
- A **Docs discovery capability** resolves closed first-party **Docs discovery topics** instead of arbitrary strings.
- A **Docs discovery capability** exposes discovered **Extension package documentation** through a structured extension namespace without allowing extensions to override first-party **Docs discovery topics**.
- **Extension package documentation** is discoverable whether the extension is on or off, with lifecycle, scope, package path, and content hash reported as provenance metadata. There is no Trust step (ADR 0100); the SDK's `trust` field remains for compatibility and reads `trusted` whenever the lifecycle store can be read.
- A **Docs discovery capability** is available to extension code through the **Extension SDK surface** and to OpenWaggle's **Self-modifying agent context**.
- An **OpenWaggle state read capability** exposes selected OpenWaggle state through the **Extension SDK surface**.
- An **OpenWaggle action capability** exposes selected OpenWaggle behavior changes through the **Extension SDK surface**.
- **Extension package state** can be shared by multiple **OpenWaggle desktop contributions** from the same package.
- Persistent extension data is written through typed storage capabilities, not by making **Extension package state** persistent by default.
- **Extension contribution instance state** belongs to exactly one mounted contribution instance.
- **Agent-loop durable state** is the source of truth for rendering historical **Agent-loop contributions**.
- **Pending interaction state** belongs to OpenWaggle while Pi is waiting for user feedback.
- **Extension package state** and **Extension contribution instance state** may enhance live rendering, but they are not **Agent-loop durable state**.
- OpenWaggle owns each **Extension contribution container**; the extension owns only the content mounted inside it.
- The **Composer extension surface** is constrained to compact actions and launchers instead of arbitrary composer input injection.
- The **Composer add menu** opens the existing attachment chooser, **File mention menu**, or filtered **Slash command menu**; it does not define parallel draft nodes, payload metadata, or persistence.
- `Reference project file` in the **Composer add menu** is equivalent to opening the `@` **File mention menu**, while `Use a skill` and `Start Waggle` are filtered views of the `/` **Slash command menu**.
- A **Transcript quote** cites only an agent's replies and reasoning, never tool output or the user's own messages, and reaches the model only when the draft carrying it is sent.
- The **Composer extension surface** remains separate from the **Composer add menu** so pending extension interactions and extension-owned launchers are not hidden inside prompt insertion actions.
- The **Design token contract** has exactly one definition, published by the extension SDK; the app consumes it rather than maintaining a parallel token set, so extension UI cannot visually drift from host UI.
- An **Appearance** supplies a value for every **Semantic role** in the **Design token contract** and carries one **Colour scheme**.
- The **Design token contract** adopts Tailwind's standard scales as its vocabulary and exposes them as themeable variables: utilities are the only consumption path and variables are the only override path, so deviation is structurally impossible.
- A **Derived token** is computed from **Semantic roles**, so it re-themes with an **Appearance** without appearing in the public contract.
- Every session has exactly one active **Workspace binding**, while one **Workspace resource** may have multiple session members.
- A project's primary checkout is represented by one local **Workspace resource**; each OpenWaggle-managed git worktree is represented by its own worktree-backed Workspace resource.
- A session's git reads and writes target its bound Workspace's **Working path**; **Workspace kind** reports whether that Workspace is local or worktree-backed. Repository-level data remains project-keyed because linked worktrees share refs.
- Under the **Codex parity baseline**, a **Session spawn** defaults to **Spawn workspace selection** `share-parent`, preserving the exact parent Working path and uncommitted state; `new-worktree` explicitly creates a distinct Workspace resource, and `local` explicitly binds the child to the primary checkout Workspace.
- **Session launch** defaults **Launch workspace selection** to `current`: an internal agent resolves its initiating Session's exact Workspace, the CLI resolves its current Working path, and the GUI resolves its selected Workspace or project context.
- An authorized launch may explicitly select `new-worktree`, `local`, or a specific existing Workspace resource; choosing an independent root changes lineage and authority, not filesystem placement by itself.
- A shared **Workspace resource** adds no workspace-specific run limit or writer lock beyond the configured parent and host capacity controls; parent and child runs may operate concurrently as Codex subagents do.
- A **Turn diff** captured during overlapping runs in one Workspace is marked as shared-concurrent Workspace observation rather than exclusive authorship, while isolated Workspaces retain ordinary attribution semantics.
- A managed **Session worktree** remains alive while any **Workspace binding** references it; archiving or moving one member releases only that binding, and cleanup becomes eligible only after the final binding is removed.
- Worktree path and temporary branch identity derive from the **Workspace resource** identity, so membership changes never rename, recreate, or strand the checkout.
- A **Work-locally fallback** preserves the session and submitted user turn, records `local` **Workspace kind**, and starts that turn in the opened checkout without duplicating it.
- Cancelling first-send worktree creation removes the optimistic transcript turn and restores the exact pre-send composer draft, including its attachments and skill or Waggle invocation.
- **Worktree launch progress** advances through `Preparing workspace`, `Checking out files`, `Worktree created`, and `Starting a task`; completed, active, and pending stages use the corresponding semantic design-token roles.
- **Worktree launch progress** includes only stages that correspond to real operations. A percentage is shown only when the underlying operation reports measurable progress, and `More details` exposes real operation output and diagnostics rather than fabricated activity.
- When worktree creation completes, **Worktree launch progress** collapses its bordered steps to `Worktree created` while `Starting a task` remains active. When Pi agent activity begins, the active setup component becomes a durable **Worktree launch trace** rather than disappearing.
- A **Worktree launch trace** is app-owned transcript activity, not an assistant message or **Agent phase**. It remains after reload and exposes the real retained setup output through a compact disclosure.
- Optional setup activity produces an additional durable trace only when OpenWaggle actually performed that setup; absent operations leave no synthetic history.
- A project owns zero or more **Project actions**, one default **Preparation profile**, and optional additional named profiles.
- A **Project action** saved through an earlier import remains a native definition owned by its project; its origin does not require an ongoing importer or vendor-specific execution context.
- A **Preparation profile** groups optional **Workspace setup** and **Workspace cleanup**; their storage choices remain independent.
- A new managed **Session worktree** uses the selected **Preparation profile**; sessions sharing that **Workspace resource** share its preparation.
- A **Session worktree** retains its **Preparation snapshot** until the user explicitly adopts a profile update; later profile edits are shown as available updates.
- **Workspace automation enablement** applies to the execution definition that will run, including a retained **Preparation snapshot**; an upstream edit does not by itself change that snapshot.
- **Project configuration storage** defaults to private local storage for the selected project's **Project actions**, **Workspace setup**, and **Workspace cleanup**; those definitions do not apply to unrelated projects.
- **Project actions**, **Workspace setup**, **Workspace cleanup**, their **Preparation snapshots** and their runs belong to exactly one project. No surface shows, offers or runs another project's definitions.
- For this ownership a Git repository's main checkout and every worktree of it are one project; a subfolder opened as its own project, and a folder outside Git, are each their own project.
- **Workspace setup** is not a **Project action**. The Project Actions panel shows the open session's **Workspace setup** in its own section above its **Project actions**, naming the command it runs, and offers to configure it when the project has none.
- A project's shared **Workspace setup** and **Workspace cleanup** are the ones in its main checkout's files, uncommitted changes included. Every worktree of the project is offered those, never a copy carried by its own branch.
- The same holds for which **Project actions** exist: every workspace of a project lists the main checkout's definitions. A **Project task reference** still runs the script as it is in the session's workspace, so a branch's script changes take effect, and a script missing there makes the action unavailable.
- A workspace whose **Preparation snapshot** holds no **Workspace setup** says so and offers no Run setup; when its project now has one, it offers to adopt it explicitly. Setup never starts in an existing workspace without the user choosing it.
- Storing a definition in the project's files is an explicit sharing choice and does not change which project owns it.
- Each **Project action**, **Workspace setup**, and **Workspace cleanup** independently chooses its **Project configuration storage**.
- **Project actions**, **Workspace setup**, and **Workspace cleanup** rely on OpenWaggle to handle the execution platform; users do not configure operating-system variants.
- An incompatible command can receive a **Command repair proposal** through the user-invoked Fix with agent flow; the configured definition changes only after the user reviews and saves the proposal.
- A **Local definition override** takes precedence over its shared definition within the same project without modifying that definition in project files.
- An overridden definition appears once as the effective definition, labelled Locally overridden; removing the override restores the shared version.
- Shared **Workspace setup** and **Workspace cleanup** require explicit **Workspace automation enablement** before automatic execution; discovering their definitions does not enable them.
- **Workspace automation enablement** covers the reviewed execution definition; changes to its command or execution settings require renewed review, while cosmetic changes do not.
- Saving a shared **Workspace setup** or **Workspace cleanup** records **Workspace automation enablement** for the saving user's exact execution definition; other users still review it before it runs for them.
- Pending automation review visibly explains why workspace preparation or removal is paused and exposes the changed definition for review.
- Automation review opens automatically when a changed definition blocks workspace preparation or removal; dismissing it does not enable that definition.
- Each **Project action** name is unique within its project, ignoring letter case; a **Local definition override** is the same effective action, not a second name.
- A **Project action** owns zero or more **Project action bindings**; a project resolves them as one ordered stack.
- A **Project action run** executes one **Project action** in a specific **Workspace resource**.
- A **Project action** defaults to one active **Project action run** per **Workspace resource**; finite tasks may explicitly allow concurrent runs, each with its own status and output.
- Launching an active **Project action** with concurrency disabled opens its existing run; Restart explicitly replaces it after termination, and a launch after completion starts a new run.
- A **Long-running action** has at most one active **Project action run** per **Workspace resource**; launching it again opens that run's output, with explicit Stop and Restart controls.
- **Long-running actions** start on an explicit user or agent request and are separate from **Workspace setup**.
- Users and agents operate on the same **Project action runs** within their **Workspace resource**; agent discovery, launch, inspection, and stopping obey existing authorization rules.
- Active **Long-running actions** stop when their **Workspace resource** loses its final **Workspace binding**, before **Workspace cleanup** or worktree removal; changing the visible session does not stop them.
- **Long-running actions** survive quitting the desktop app while their workspace remains in use; reopening reconnects automatically to the existing **Project action runs**, their status, retained output, and controls.
- Reconnecting to a **Project action run** observes the existing execution and does not launch the command again.
- A stopped or interrupted **Project action run** preserves its available output and offers explicit Restart; reopening the app does not automatically relaunch its command.
- A development-server **Project action run** supplies an **Action preview target** through output detection or a manual URL override; automatic opening respects the action's preference and waits for readiness.
- A **Project action binding** may intentionally override another active binding, while a **Shortcut registry** entry remains conflict-free.
- A **Project action candidate** becomes a **Project action** only after the user explicitly saves it; discovery never grants command-execution authority.
- A project has at most one **Project action draft**, whether it composes a new Project action or changes an existing one; leaving its editor keeps the draft, and only saving or explicitly discarding it ends the draft.
- A **Project action candidate** comes from task definitions in the selected project's files and retains its source, task name, runner, and working directory.
- **Project action candidates** include root and workspace-package tasks, grouped by package; their working directories resolve within the **Workspace resource** where they run.
- Saving a **Project action candidate** creates a **Project task reference** that follows the named task's definition in the current workspace; a missing task makes the action unavailable.
- A **Project action** may instead hold a custom command maintained independently of discovered task definitions.
- Automatic **Workspace setup** belongs to a newly created **Session worktree** generation; recovering an already prepared worktree does not repeat setup.
- **Workspace setup** must finish successfully before the first agent turn starts in a new **Session worktree**; a failure pauses that turn until the user retries setup or explicitly chooses to continue anyway.
- Successful **Workspace setup** establishes the **Prepared workspace environment** for subsequent agent commands and **Project action runs** in the same workspace; failed setup does not apply partial environment changes.
- The **Prepared workspace environment** remains local to its **Workspace resource** and does not affect other workspaces or already-running processes.
- **Workspace setup** is configured independently of **Project actions**; both can invoke the project's existing scripts.
- An existing local checkout offers explicit **Workspace setup**; opening it or starting its first agent turn does not run setup automatically.
- Configured **Workspace cleanup** runs before removal of a managed **Session worktree**, only after its final **Workspace binding** has been released.
- Failed **Workspace cleanup** retains the worktree until cleanup succeeds or the user explicitly chooses to delete it anyway.
- Archiving a Session never removes its **Session worktree** by itself, because archiving is reversible and removal deletes ignored files. Only an explicit removal or **Automatic worktree removal** after the chosen number of days does.
- Settings > Worktrees covers every managed **Session worktree** across all projects. Git worktrees created outside OpenWaggle appear only for the opened project and are never removed automatically.
- A managed **Session worktree** that no Session is bound to can only be removed by hand. **Automatic worktree removal** skips it, because it has no archive date to count from.
- Settings > Worktrees can archive every Session bound to a managed **Session worktree** and then remove it, in one confirmed action that names each Session. Removal blockers (an active Run, an open terminal, a running Action) still apply.
- Each **Automatic worktree removal** run is recorded on Settings > Worktrees with what it removed. A run that removed something also shows one toast the next time the app opens. A worktree past the chosen number of days that the rule kept, because of uncommitted changes or unpushed commits, is listed with the reason it was kept.
- A launch that uses **Work-locally fallback** or is cancelled leaves no `Worktree created` trace, because no successful worktree creation occurred.
- A **Chat** is a Session, so its agent has the same access to the computer as in a project; the **Chat folder** is where it works, not a boundary on what it can reach.
- Each **Chat** has its own **Chat folder**. Archiving the Chat keeps the folder; deleting the Chat moves the folder to the operating system's Trash.
- The sidebar lists **Chats** in their own section, apart from the project list. A Session in a project is never called a chat.
- A **Chat folder** is a **Workspace resource** that belongs to no project, so a **Chat** has no **Workspace kind** and uses app-wide settings only.
- A **Chat** can be moved to a project. From then on it is a Session in that project and no longer a Chat; the conversation is the same one.
- A moved **Chat** keeps its **Chat folder**: nothing is copied into the project, and deleting the Session still moves that folder to the Trash.
- A file attached in a **Chat** is also copied into its **Chat folder**, whatever its type, so the agent can work on the copy; attaching never changes the original.
- The agent in a **Chat** is a general assistant, not a coding agent: OpenWaggle writes its opening instructions, where a Session in a project keeps Pi's.
- Those instructions tell the agent to ask before it deletes or overwrites anything outside the **Chat folder**; that is an instruction the model can ignore, not a boundary.
- **Chat instructions** apply to every **Chat** and to no Session in a project; a **Chat** moved to a project stops receiving them.
- **Web search** is on in every **Chat** and every Session in a project unless the user turns it off in Settings.
- A search sends the question text to a search service outside the computer, and the conversation names that service.
- When a search service reaches its limit, **Web search** tries the next service in the user's order; with none left, the agent searches in the **Browser preview** and says so.
- A **Chat** can be a **Queen Session**: its Worker Sessions belong to no project and work in the same **Chat folder**.
- A **Chat** can be the target of a **Heartbeat**, as a Session in a project can; the **Heartbeat** stays with the conversation when the **Chat** is moved to a project.
- Moving a **Chat** to a project moves that one Session: its Worker Sessions stay where they are, and Worker Sessions started afterwards work in the project.
- A **Failed worktree launch** keeps the submitted user message visible and presents `Retry`, `Work locally`, `Cancel`, and `More details`. Retry and Work locally continue the retained turn exactly once; Cancel removes it and restores its exact pre-send draft.
- A **Failed worktree launch** does not also restore the retained message into the composer, because representing the same intent as both a transcript turn and a draft invites a duplicate send.
- The **Session context row** states which project, Workspace kind, and ref the next send uses: its **Project picker** chooses the project, its Workspace kind control owns the **Workspace kind**, and its **Run target picker** owns the **Run target**, which resolves to the checked-out branch or the **Worktree base ref** depending on the mode. It is distinct from the **Branch-diff base ref** chosen in the diff panel.
- Before first send, **Workspace kind** and **Run target** are separate editable controls. Submitting freezes the launch plan and collapses the setup row out of the composer. A worktree launch leaves its compact trace in the transcript instead of keeping a second toolbar beside every later prompt.
- The frozen **Worktree base ref** remains birth provenance. If Git changes the checked-out branch later, the read-only branch value follows the working tree without rewriting that provenance or turning the composer into branch administration.
- **Work-locally fallback** is the only **Workspace kind** change offered during worktree birth because it atomically redirects the retained launch; it is not an unlocked **Workspace kind** control.
- The **Run target picker** only searches and selects existing refs; branch creation, copy-name, origin policy, change-request checkout, and branch administration live outside that focused choice (ADR 0017).
- The **Changed-file navigator** lists files within the active diff scope, so its contents change with **Working-tree diff**, **Branch diff**, or **Turn diff** selection.
- The **Diff chrome** is a set of **Derived tokens**, so it always matches the active **Appearance**; the **Syntax theme** is independent and selectable on its own.
- A **Workspace file surface** belongs to exactly one **Working path** and presents one active file.
- A **Focused file edit** belongs to the active file and is unavailable in a **Large-file source view**.
- An **External editor handoff** targets the same exact **Working path** as the **Workspace file surface**.
- **Progressive syntax rendering** applies a **Syntax theme** to **Syntax-eligible content** through its **Syntax language**.
- A recovered **Focused file edit** never replaces a changed file without an explicit choice.
- A **Review comment** anchors to a diff line and carries its **Hunk** snippet; a **Review** gathers pending Review comments plus an optional **Review summary** and submits them to the agent as one message, never touching the composer.
- A **Review** targets the agent, whereas a **Change request** targets a remote (GitHub/GitLab); they share no state.
- A **Provider restriction** never changes **Enabled models**: restricting a scope only removes models from what that scope's composer offers, and opening a restricted project never edits the person's app-wide list.
- A scope whose **Provider restriction** leaves no **Enabled model** available offers no model rather than silence: Settings warns while that combination is configured, and the composer's empty picker says the project's provider restrictions allow no enabled model. Nothing is re-enabled on the person's behalf.
- **Provider scopes** are one list keyed by canonical absolute path: a Session's nearest containing scope decides each provider, so a folder entry covers every project beneath it and a deeper entry overrides a shallower one for the providers it names.
- A Session worktree is never a **Provider scope**. A Session resolves its scopes from its own project path, so a worktree under a managed worktree root keeps its project's scopes.
- A **Provider scope** at the home directory, above it, or inside a managed root is refused, because it would silently restate a broader scope instead of naming one.
- A **Provider scope** recorded under a path the project path alias mechanism maps to a canonical one keeps matching through that alias, and a project reached through an alias still finds its scopes. A scope whose folder no longer exists simply matches nothing.
- A **Provider restriction** refuses a model the caller named (including a Heartbeat's or a Waggle agent's own model), and never a model OpenWaggle derived: a stored default, a per-project default, and a spawned child's inherited model all resolve again inside the child's own scopes, so inheriting across a scope boundary keeps a multi-agent spawn working instead of failing it.
- A **Title model** the scope disallows falls back to Automatic rather than failing, because Automatic already follows the Session's own provider and a title is cosmetic. When the Session's own model is the refused one, Automatic would follow it, so an allowed explicit **Title model** writes the title, or none is written.
- An existing Session's model counts as named: once its project refuses that provider, the Session's next Run, manual compaction or summarizing tree navigation fails with the provider and a prompt to pick another model, and switching the Session to a refused provider's model is refused for every caller. A Run already in flight finishes on its model, and a fork, whose model is derived, is still allowed.
- Narrowing a scope never refuses a launch through a stored default: the default is derived, so it resolves again inside the scope, and the composer moves its own selection inside the scope when the project opens or the catalog loads.
- A Session shows in one place at a time: the main window or its **Session pop-out**, never both. Returning it to the main window closes the **Session pop-out**.
- At most one **Session pop-out** exists. Popping out a second Session closes the first one's pop-out, and the main window does not open that first Session.
- A popped-out Session keeps its sidebar row, which reads **Popped out**; a click on that row returns the Session.
- **Memory** holds **Notes**, not a record of conversations. What happened in an earlier Session stays in that Session, and the agent finds it by searching past Sessions.
- A **Note** belongs to exactly one of **Personal notes** or one project's **Project notes**, and records the Session it came from and the **Environment** that created it.
- Exactly one **Memory provider** is active at a time; an installed one replaces **Comb** instead of running beside it.
- OpenWaggle decides when **Notes** load, who may save, how many tokens the always-loaded ones take and what leaves the computer; a **Memory provider** only stores them.
- **Memory** depends on no **Agent harness**. Each one needs an adapter that puts text at the start of a Session, adds a message to a running one and offers the note tools.
- A **Chat** reads and saves **Personal notes**. A Session in a project reads **Personal notes** when the user allows them there, and reads and saves that project's **Project notes** only when the project keeps them.
- A **Worker Session**, a Waggle Run and any Run a **Scheduled task** started, a **Heartbeat**'s included, read what their Session reads and save no **Notes**. The rule applies to each Run, so the user's next message in a Chat that a **Heartbeat** woke can save.
- Only a person answers a **Note**'s approval, in the desktop app (or a **Paired client** once pairing ships). No agent tool, CLI, MCP client or **Authorization mode** can. A program the user runs that reads the app's local credential, an agent's shell included, can pose as the desktop app, so the guarantee is against those paths, not against every process.
- A Run under an **Agent definition** with `memory: false` gets no **Notes** at all: none in its opening, no note tools and no updates.
- **Notes** belong to one **Environment**; **Project notes** belong to the Environment that holds the project folder.
- Deleting a Session keeps the **Notes** it produced unless the user also deletes them, and the agent can no longer find that Session by searching.
- **Notes** rank below what the user says in the conversation. **Chat instructions** are written by the user in Settings; **Notes** are saved by the agent and the user can edit them.
- A **Parallel Waggle** links two or more active peer root Sessions (**Attempts**) and zero or more **Fusions** under one Host-owned group, orthogonal to **Hive** (**Attempts** may each spawn their own **Worker Sessions**).
- Once **Keep** (or archiving/detaching) leaves a **Parallel Waggle** with a single active member, that survivor is an ordinary standalone Session.
- Where **Attempts** run (separate **Session worktrees** or a shared folder) and whether a **Fusion** starts automatically are page-wide **Parallel Waggle** defaults on the Waggle Mode page, not part of a **Lineup**; the composer can change them for one message.
- A **Fusion** Session is an ordinary root Session from the moment it starts; **Keep** is optional cleanup.

## Example dialogue

> **Dev:** "Should this extension add a route or a side panel?"
> **Domain expert:** "That is the **Extension contribution surface** decision; both can still use the same **Federated module runtime**."

> **Dev:** "Can we ship the GitHub Issues Overview fixture as a built-in extension?"
> **Domain expert:** "No — it is a **Development extension fixture**. Installed apps should expose **Extension authoring roots** for users and agents to create their own packages."

> **Dev:** "Should this extension register its own OpenWaggle tool loop?"
> **Domain expert:** "No — it registers Pi-native tools and can add **Agent-loop contributions** so OpenWaggle renders progress, results, approvals, or feedback in desktop surfaces."

> **Dev:** "Should this transcript card bind to the extension contribution id?"
> **Domain expert:** "No — the **Agent-loop binding identity** is the Pi tool name or custom message type; the contribution id only identifies the OpenWaggle renderer entry."

> **Dev:** "Can the same Pi tool show a card in the transcript and details in a side panel?"
> **Domain expert:** "Yes — those are separate **Agent-loop contributions** sharing one **Agent-loop binding identity**, with the **Transcript agent-loop surface** preserving the durable record."

> **Dev:** "Can I import OpenWaggle renderer components from the extension SDK package?"
> **Domain expert:** "No — the **Extension SDK package** exposes author contracts and helpers, not app internals or renderer components."

> **Dev:** "Can the Extension SDK package import Electron, Node built-ins, renderer stores, or Pi packages?"
> **Domain expert:** "No — the **Extension SDK package** is browser-safe and communicates through the brokered **Extension SDK surface**."

> **Dev:** "Where do React UI primitives for extensions live?"
> **Domain expert:** "In the optional **Extension React package**, not in the core **Extension SDK package**."

> **Dev:** "Is Extension React the full OpenWaggle design system?"
> **Domain expert:** "No — it starts with **Extension React primitives** for common extension forms and surfaces."

> **Dev:** "Should Extension React import OpenWaggle Tailwind or renderer CSS?"
> **Domain expert:** "No — Extension React primitives use the **Extension UI style contract**."

> **Dev:** "Should the app keep its own copy of extension SDK helpers under shared source?"
> **Domain expert:** "No — the **Extension SDK package** is the **Canonical package source**, and the app consumes it through the workspace."

> **Dev:** "Should extension authors get runtime schemas or only TypeScript types?"
> **Domain expert:** "They should get **Public boundary schemas** for values they send to or receive from OpenWaggle."

> **Dev:** "Should the Extension SDK hide Effect Schema behind helpers?"
> **Domain expert:** "No — expose **Public boundary schemas** directly and also provide helper APIs for the common path."

> **Dev:** "Is `effect` only an app dependency?"
> **Domain expert:** "No — exported **Public boundary schemas** make it a **Package runtime dependency** for the Extension SDK package."

> **Dev:** "Should the Extension SDK replace Effect Schema exports with JSON Schema for `0.1.0`?"
> **Domain expert:** "No — Effect Schema remains the primary **Public boundary schema** format; JSON Schema can be generated later as a secondary artifact."

> **Dev:** "If I use Pi, should I install both Waggle packages?"
> **Domain expert:** "No — install the **Pi Waggle package**; it includes the **Waggle core package** as its policy dependency."

> **Dev:** "Can the Pi Waggle package use wildcard Pi peer dependencies?"
> **Domain expert:** "No — the **Pi Waggle package** declares explicit Pi package **Package peer dependency** ranges for the Pi API line it was built against."

> **Dev:** "Should Pi users import every core helper through the Pi package?"
> **Domain expert:** "No — the **Pi Waggle package** can re-export common stable core types, but advanced core APIs should come from the **Waggle core package**."

> **Dev:** "Can another runtime use Waggle mode without Pi?"
> **Domain expert:** "Yes — use the **Waggle core package** without the **Pi Waggle package**."

> **Dev:** "Can Waggle core import Pi, Electron, Node built-ins, renderer stores, or app services?"
> **Domain expert:** "No — the **Waggle core package** is runtime-neutral reusable policy; Pi integration belongs in the **Pi Waggle package**."

> **Dev:** "Can a renderer approve a tool call by mutating Pi state directly?"
> **Domain expert:** "No — an **Interactive agent-loop contribution** returns a typed response to the pending Pi interaction through the **Extension capability broker**."

> **Dev:** "Can an extension invent a modal payload that only OpenWaggle understands?"
> **Domain expert:** "Not for common cases — it should use a **Pi interaction primitive** with an **Extension interaction schema**, and only use typed custom when the primitive set is not enough."

> **Dev:** "Should OpenWaggle run a Pi TUI custom component inside Electron?"
> **Domain expert:** "No — it should render a **Custom desktop interaction** and return the typed result to Pi."

> **Dev:** "What happens if the extension renderer for a confirmation fails?"
> **Domain expert:** "The **Agent-loop fallback renderer** handles the standard **Pi interaction primitive** so the tool does not hang."

> **Dev:** "Should every user prompt render in the same place?"
> **Domain expert:** "No — a **Blocking agent-loop interaction** should be prominent, while the **Transcript agent-loop surface** keeps the audit trail."

> **Dev:** "Can the historical transcript depend on the side panel still being mounted?"
> **Domain expert:** "No — **Agent-loop durable state** reconstructs history; live extension state only enhances active surfaces."

> **Dev:** "Can an extension renderer import Pi SDK types directly?"
> **Domain expert:** "No — it consumes **Agent-loop event DTOs** that preserve Pi semantics through public OpenWaggle schemas."

> **Dev:** "Should `@openwaggle/extension-sdk`, `@openwaggle/waggle-core`, and `@openwaggle/pi-waggle` be one package?"
> **Domain expert:** "No — they are separate **OpenWaggle publishable packages**, but they should use the same **Package publishing workflow**."

> **Dev:** "Should package publishing use Changesets?"
> **Domain expert:** "No — use the **Release Please package workflow** to match the existing ts-match publishing model."

> **Dev:** "Should npm package versions follow the desktop app version?"
> **Domain expert:** "No — **OpenWaggle publishable packages** use the **Release Please package workflow**, while desktop artifacts use the separate **App release workflow**."

> **Dev:** "Can a publishable package export raw TypeScript source?"
> **Domain expert:** "No — an **OpenWaggle publishable package** ships **Dual package output** with built JavaScript and TypeScript declarations."

> **Dev:** "Should package builds use tsup, Rollup, or Vite library mode?"
> **Domain expert:** "No — use a **Plain TypeScript package build** like `ts-match` unless a specific package has a documented bundling need."

> **Dev:** "Can consumers deep-import files from `src/`, `dist/`, or `dist-cjs/`?"
> **Domain expert:** "No — consumers use only the **Package export boundary** documented in `package.json` exports."

> **Dev:** "Can package side effects be left implicit?"
> **Domain expert:** "No — each package declares **Package side-effect metadata**; only the Extension React stylesheet is side-effectful."

> **Dev:** "Can scoped package public access be left to npm defaults?"
> **Domain expert:** "No — each package declares **Package publish access** with `publishConfig.access: public`."

> **Dev:** "Can package tarballs include `src/**/*.ts`?"
> **Domain expert:** "No — **Package tarball contents** include built outputs and package docs, not source files or local development artifacts."

> **Dev:** "Are package import boundaries enforced only by code review?"
> **Domain expert:** "No — **Package import boundary checks** fail `bun run check` when a publishable package imports forbidden host/runtime internals."

> **Dev:** "Can packed package manifests keep `workspace:*` dependencies?"
> **Domain expert:** "No — packed manifests use a **Published package dependency range** such as `^0.1.0`."

> **Dev:** "Should every package publish run Electron E2E?"
> **Domain expert:** "No — package publish uses **Package publish validation**; app release validation is separate unless the change touches app behavior."

> **Dev:** "Is passing workspace imports enough to publish?"
> **Domain expert:** "No — use **Package manager smoke tests** against packed tarballs."

> **Dev:** "Can API compatibility be checked only by export smoke tests?"
> **Domain expert:** "No — include **Package API snapshots** so unintended public declaration changes fail validation."

> **Dev:** "Must Package API snapshots use one specific third-party tool?"
> **Domain expert:** "Prefer API Extractor-style reports when practical, but a deterministic repo-owned **Package API snapshot check** is acceptable if API Extractor adds friction."

> **Dev:** "Should user-facing package docs explain API snapshot tooling?"
> **Domain expert:** "No — **Package API snapshots** are internal validation artifacts; user-facing docs explain package purpose, installation, documented exports, and examples."

> **Dev:** "Should package-only changes go into the desktop app changelog?"
> **Domain expert:** "No — each **OpenWaggle publishable package** has its own **Package changelog** and **Package release tag**."

> **Dev:** "Should package release tags include the npm scope?"
> **Domain expert:** "No — use short **Package release tags** such as `extension-sdk-v0.1.0`, not scoped tags with `@openwaggle/`."

> **Dev:** "Should multiple package releases share one GitHub Release?"
> **Domain expert:** "No — each released package gets its own **Package GitHub release**, even if one Release Please PR released multiple packages."

> **Dev:** "Do public package engines follow the Electron app's Node 24 requirement?"
> **Domain expert:** "No — every publishable package uses the shared Node.js `>=22.19.0` **Package engine baseline**."

> **Dev:** "Is the package README enough documentation?"
> **Domain expert:** "No — each publishable package also needs a comprehensive **Package documentation page** on openwaggle.ai."

> **Dev:** "Should package READMEs be generated from openwaggle.ai docs?"
> **Domain expert:** "No — keep a concise hand-maintained **Package README**, and keep comprehensive guidance in the **Package documentation page**."

> **Dev:** "Where do users learn which OpenWaggle packages exist?"
> **Domain expert:** "In the **Packages documentation section** on openwaggle.ai."

> **Dev:** "Should package install/API/versioning docs live inside extension authoring guides?"
> **Domain expert:** "No — keep package install and API usage docs in the **Packages documentation section** and link from extension authoring guides where needed."

> **Dev:** "Should every package release whenever the app releases?"
> **Domain expert:** "No — each publishable package has an **Independent package version**, and the shared workflow publishes only packages whose public contract changed."

> **Dev:** "If Waggle core changes, does Pi Waggle publish too?"
> **Domain expert:** "Yes — the **Pi Waggle package** gets a **Dependent package bump** because it depends on the changed **Waggle core package**."

> **Dev:** "If the Extension SDK changes, does Extension React publish too?"
> **Domain expert:** "Yes — the **Extension React package** gets a **Dependent package bump** because it depends on the changed **Extension SDK package**."

> **Dev:** "Should the packages start at the desktop app version?"
> **Domain expert:** "No — their **Initial public package version** is `0.1.0`, separate from the app release train."

> **Dev:** "Can we publish first under a temporary npm scope if `@openwaggle` is blocked?"
> **Domain expert:** "No — the first public release waits until the `@openwaggle` **Package namespace** is owned and configured."

> **Dev:** "Should CI publish packages directly once validation passes?"
> **Domain expert:** "Only after the **Package release PR** is merged — then use **Trusted package publish** with the exact validated tarball."

> **Dev:** "Can a maintainer manually dispatch a workflow to publish any package version?"
> **Domain expert:** "No — recovery requires an exact **Package release tag**, and ordinary publication comes from the Release Please-created **Package publish event**."

> **Dev:** "Why does bootstrap publish a placeholder locally?"
> **Domain expert:** "npm requires an existing package record before trust can be configured; the **Package namespace bootstrap** is setup-only, while every real version uses **Trusted package publish**."

> **Dev:** "Can the publish workflow discover npm auth problems only when publishing?"
> **Domain expert:** "No — use a **Package provenance gate** before publication so missing OIDC or trusted-publisher setup fails early."

> **Dev:** "Should we maintain separate human and agent docs in the repo?"
> **Domain expert:** "No — user-facing docs are the source of truth, and **Agent-facing installed documentation** is generated from them into a Pi-style package-local docs directory for installed builds."

> **Dev:** "How should an agent find the extension API docs in a packaged app?"
> **Domain expert:** "Start from the **Installed docs index**; it maps common topics to stable package-local paths."

> **Dev:** "Should an agent hardcode the packaged docs path?"
> **Domain expert:** "No — use the **Docs discovery capability** to resolve documentation topics to local paths."

> **Dev:** "Should discovering a project's install command run it during first send?"
> **Domain expert:** "No. Discovery does not configure **Workspace setup**; the user must explicitly choose the preparation commands."

> **Dev:** "Do I need to retype a test script already declared by my project?"
> **Domain expert:** "No. OpenWaggle discovers supported project task definitions so you can select and save the command as a local Project action."

> **Dev:** "Both the root and website package declare test. Which one does the picker offer?"
> **Domain expert:** "Both, grouped by package; the selected task runs from its package directory in the current workspace."

> **Dev:** "The project changed its test script after I saved it as an action. Does my action keep the old command?"
> **Domain expert:** "No. Its Project task reference invokes the current task definition; if that task disappears, the action becomes unavailable."

> **Dev:** "Should recovering an already prepared Session worktree run setup again?"
> **Domain expert:** "No. Automatic **Workspace setup** belongs to worktree creation, so recovery only restores that worktree."

> **Dev:** "Can the agent start testing while Workspace setup is still installing dependencies?"
> **Domain expert:** "No. Setup must succeed first; after a failure, the user can retry it or explicitly continue anyway."

> **Dev:** "Does opening my existing local checkout run Workspace setup?"
> **Domain expert:** "No. Use Run setup explicitly; automatic setup applies when OpenWaggle creates a new managed worktree."

> **Dev:** "Two sessions share a worktree. Does archiving one run Workspace cleanup?"
> **Domain expert:** "No. Cleanup runs before actual worktree removal, after the last session releases it."

> **Dev:** "Cleanup could not remove the temporary database. Is the worktree deleted anyway?"
> **Domain expert:** "No. Keep it available for Retry cleanup; only an explicit Delete anyway bypasses that failure."

> **Dev:** "I click Start dev server twice in the same workspace. Do I get two servers?"
> **Domain expert:** "No. A second launch opens the active Project action run's output; Restart explicitly replaces that run."

> **Dev:** "I start Test, then an agent launches that same action in this workspace. Are two test suites running?"
> **Domain expert:** "By default, both see the same active Project action run. A finite task can explicitly allow concurrent runs, but Test and Build do not overlap with themselves just because they are finite."

> **Dev:** "Does switching to another session stop my development server?"
> **Domain expert:** "No. It stops automatically when the last session releases its workspace, before cleanup or removal."

> **Dev:** "I quit and reopen OpenWaggle while my development server is running. Does it launch another server?"
> **Domain expert:** "No. The existing action keeps running; OpenWaggle reconnects automatically to its status, output, and controls."

> **Dev:** "The computer restarted and the server process is gone. Will opening OpenWaggle relaunch it?"
> **Domain expert:** "No. Show the stopped or interrupted run and its available output, then let the user choose Restart."

> **Dev:** "Can one project prepare frontend-only worktrees and full-stack worktrees differently?"
> **Domain expert:** "Yes. Choose a Preparation profile when creating each worktree; a project with only its default profile needs no extra selection."

> **Dev:** "I edited the Full stack profile. Does an existing worktree immediately use its new cleanup command?"
> **Domain expert:** "No. It retains its Preparation snapshot and shows the profile update as available; applying that update is an explicit choice."

> **Dev:** "I saved a local action for project A. Will it appear in project B or create shared repository configuration?"
> **Domain expert:** "Neither. Local definitions belong to the selected project; storing them in project files for sharing is an explicit choice."

> **Dev:** "Does sharing Test also share my debugging action, setup, and cleanup?"
> **Domain expert:** "No. Each definition has its own storage choice."

> **Dev:** "Can I change a shared Test command just for my machine?"
> **Domain expert:** "Yes. A Local definition override supplies your personal version without changing the repository; restoring the shared version removes that override."

> **Dev:** "A teammate added shared Workspace setup. Does creating my next worktree run it immediately?"
> **Domain expert:** "No. Review and enable it for this project first; that choice is remembered locally."

> **Dev:** "A pull changes the enabled setup command. Why has preparation stopped?"
> **Domain expert:** "The changed definition needs review. OpenWaggle shows the pending state and opens the review automatically when it blocks preparation."

> **Dev:** "Is docs discovery only for extensions?"
> **Domain expert:** "No — it also belongs in the **Self-modifying agent context** so agents can inspect installed OpenWaggle contracts."

> **Dev:** "Can an extension package ship docs?"
> **Domain expert:** "Yes — use **Extension package documentation** in a Pi-style package-local `docs/` directory, exposed through an extension namespace with provenance metadata."

> **Dev:** "Are the docs of a turned-off extension hidden from docs discovery?"
> **Domain expert:** "No — local docs are discoverable; whether the extension is on is metadata, not a visibility gate."

> **Dev:** "Does a **Chat** stop the agent from touching files outside its **Chat folder**?"
> **Domain expert:** "No — a **Chat** is a Session with no project, not a sandbox. The **Chat folder** is where its files land, and the access mode applies exactly as it does in a project."

> **Dev:** "The user told the agent in a project that they prefer short answers. Does that go in **Personal notes**?"
> **Domain expert:** "No. Where the Session runs decides where a **Note** goes, so it is one of that project's **Project notes**, and only if the project keeps them. The user can move it to **Personal notes** from the Memory page."

> **Dev:** "Should **Memory** keep a summary of each conversation so the agent remembers what we did last week?"
> **Domain expert:** "No. **Memory** holds **Notes** only. Last week's work is in last week's Sessions, and the agent finds it by searching them."

> **Dev:** "Should a **Parallel Waggle** create a **Queen Session** with one **Worker Session** per model?"
> **Domain expert:** "No. A **Hive** is agent-orchestrated delegation. A **Parallel Waggle** is a group of peer root Sessions (**Attempts**) owned by the person, so each **Attempt** can even spawn its own **Workers**, and **Keep** leaves the winner as an ordinary Session."

## Flagged ambiguities

- "quota" was used by providers for all three of a **Provider rate limit**, a **Provider usage limit** and **Provider credits** (OpenAI's `insufficient_quota`), and Gemini's `RESOURCE_EXHAUSTED` covers a per-minute quota and a daily cap alike. Resolved: OpenWaggle names the three apart and never says quota; when a provider's wording does not say which, money words decide **Provider credits**, allowance wording or a limit Pi will not retry decides **Provider usage limit**, and any other 429 is a **Provider rate limit**.
- `openwaggle agents` keeps only Agent-definition authoring (`validate`, `import`, `explain`, and the file edits `create`, `update`, `duplicate`, `delete`, `refresh`), which works on definition files rather than coordinating a **Hive**; discovering definitions is the **Hive CLI**'s `agent-definitions-list` and `agent-definitions-search`, so each action has one command.
- "sessions" named the agent's coordination tool, its CLI and its MCP tool, which hid that their main job is coordinating Workers and collided with Pi sessions. Resolved: the **Hive tool**, **Hive CLI** and `openwaggle_hive` MCP tool use `hive`, a full beta migration with no old name kept (ADR 0053); a Session stays a Session, and `hive` names the coordination surface over Session Control.
- "sub-agent" was proposed for the Sessions an agent creates, as Codex and T3 Code say. Resolved: they are **Worker Sessions** everywhere, transcript included (ADR 0054).
- "Needs attention" (and the bare "You") grouped Workers the parent agent had to look at, such as a failed Run or a revision in progress, as if the person had to act, while a Worker waiting on the person's approval was not listed there. Resolved: the Hive groups by **Next actor**; **Needs you** is the only user-facing name for what the person must unblock, and `needs_attention` stays a **Delegation state** on the wire (ADR 0059).
- "grouped Worker spawns" (Codex's "Created 3 agents") would make the transcript a second Worker list. Resolved: the **Hive panel** stays the only place Workers are listed (ADR 0054).
- "notification" was used for both an announcement the agent sends and a request that holds the run. Resolved: an **Agent notification** can never be answered and lives in the **Notification stack**; an **Authorization request** or user-input request holds the run and docks to the composer.
- "composer-adjacent notifications" was chosen from a design prototype and later reversed on purpose. Resolved: notifications float clear of the composer so that everything docked to the composer is something the user must answer.
- "notification" was then also wanted for the operating-system notices that tell the person a Session needs them or is ready to read. Resolved: those are **Desktop notifications**; write **Desktop notification** or **Agent notification** whenever one is meant, and use the bare word only as a UI label, such as the Notifications settings section.
- "title" was used both for a stable label and for a summary that tracks the conversation. Resolved: a **Session title** is a stable recognition label; it changes after its start only by rename, **Title regeneration**, or one bounded **Title refinement**. Titling deliberately follows T3Code rather than the **Codex parity baseline** (ADR 0043).

- "environment" named the local-or-worktree placement of a Session ("Session environment mode", the Session Summary's Environment section) and was then wanted for the thing a client connects to when OpenWaggle runs on several computers. Resolved: an **Environment** is the latter, as in T3 Code. The placement sense is **Workspace kind**, and the Session Summary section is named Workspace. The operating-system senses (**Terminal shell environment**, **Prepared workspace environment**, environment variables) keep their qualifier and are unaffected.

- The hosted service behind the **OpenWaggle account** needed a name. "Connect" (T3 Code's name for its equivalent), "Remote" (Git remotes), "Link" (**Session link**, **Pairing link**), "Relay" (the relay is only the fallback path) and the bee names were considered. Resolved: **OpenWaggle Portal**, always written as a name. "OpenWaggle Cloud" is kept for hosted Environments, where agents would run on machines the project provides; Portal never runs agents. It lives under `openwaggle.ai` on an origin of its own. "OpenWaggle" is not a registered trademark yet, and the Portal name is checked and registered with it.

- "MCP extension" can imply that MCP lifecycle belongs to a Pi or OpenWaggle extension package. Resolved: use **OpenWaggle MCP integration** for the product and **MCP runtime** for the per-session client lifecycle. Since Pi 1.0 the **MCP runtime** is Pi's built-in MCP extension, loaded by OpenWaggle rather than by the Pi CLI.
- "MCP enabled" can mean MCP as a whole or one server. Resolved: there is no MCP-wide switch; a server is on or off through `enabled` in the file that defines or overrides it, and a Session can turn MCP off for itself as Session state.
- "trusted MCP server" implied a per-server approval layered on top of Pi. Resolved: there is no server trust; adding a project to OpenWaggle is the trust decision for everything the project configures, matching Pi's single project trust.
- "everything Pi supports" could include every package Earendil ships. Resolved: **Pi portability** covers the Pi coding agent and what its users carry; Pi Durable is a developer library with nothing for a user to carry, so OpenWaggle's relationship to it is a later attach-and-steer client, not a v1 runtime.
- "Code Mode" can imply arbitrary code or a provider feature. Resolved: use **Codemode** for Pi's sandboxed multi-call script tool; the earlier OpenWaggle **MCP orchestration** (`mcp_run`) and **MCP gateway** are retired in favour of **Codemode** and **Tool search**.
- "MCP App" can imply an OpenWaggle extension. Resolved: standard Apps run in an **MCP App host** and never receive the Extension SDK merely by rendering.
- "desktop session permissions" can imply ambient authority from an open window. Resolved: cross-session work uses **Session Control** with an explicit **Session capability grant**; the target keeps its own execution profile.
- "steer" previously meant cancelling the active run and starting a later run with the selected message. Resolved: a **Steering message** stays inside the targeted active run, while a **Run replacement** is an explicit separate operation.
- "queue" can mean Pi's internal steering and follow-up arrays or OpenWaggle's pending next turns. Resolved: the **Follow-up queue** is the session-owned product concept; Pi queues are adapter mechanisms.
- "GUI queue" can imply renderer-owned transient state. Resolved: every interface uses the same durable **Follow-up queue** through **Session Control**.
- "CLI session control" can imply a second runtime or direct database writes. Resolved: the CLI is a client of the single **Session Host** through the **Local Session transport**.

- "lane" was used to mean both placement and execution model. Resolved: use **Extension contribution surface** for placement and **Extension contribution runtime** for loading/execution.
- "trusted-react" was used as a general visual-extension model. Resolved: use **Federated module runtime** as the general model; framework choices such as React, Vue, Preact, or plain DOM are implementation choices inside the contribution.
- "custom tool UI" can imply a separate OpenWaggle tool runtime. Resolved: tools remain Pi-native; OpenWaggle extensions add **Agent-loop contributions** for desktop rendering and feedback.
- "tool renderer id" can mean either a UI contribution id or the runtime event it renders. Resolved: use **Agent-loop binding identity** for the Pi-native event and contribution id for the package-local UI entry.
- "interactive tool UI" can imply renderer-owned state mutation. Resolved: **Interactive agent-loop contributions** collect feedback, but responses return to Pi through the brokered interaction path.
- "custom interaction" can imply Pi TUI component execution. Resolved: OpenWaggle renders **Custom desktop interactions** instead of running Pi TUI components in Electron.
- "fallback" can imply best-effort logging only. Resolved: standard Pi interactions need functional **Agent-loop fallback renderers**; custom interactions without renderers fail explicitly instead of hanging.
- "shared extension state" can imply durable transcript state. Resolved: **Agent-loop durable state** comes from Pi session data; extension-owned state is reconstructable UI enhancement unless explicitly persisted through storage capabilities.
- "raw Pi event" can imply renderer imports from Pi packages. Resolved: renderer extension code consumes **Agent-loop event DTOs** with Pi-native identifiers preserved.
- "extension SDK package" can imply all OpenWaggle extension implementation code. Resolved: the **Extension SDK package** exposes author-facing contracts and helpers only.
- "extension UI" can imply either framework-neutral style helpers or React components. Resolved: React components belong in the optional **Extension React package**.
- "extract package" can imply copying app source into publish output. Resolved: a publishable package owns **Canonical package source**.
- "Waggle package" can imply either runtime-agnostic policy or Pi integration. Resolved: **Waggle core package** is reusable policy; **Pi Waggle package** is the Pi-specific one-package install path.
- "package publishing workflow" can imply Changesets because it supports independent versions. Resolved: use the **Release Please package workflow** to match ts-match.
- "OpenWaggle release" can mean npm packages or desktop app artifacts. Resolved: **Release Please package workflow** handles npm packages; **App release workflow** handles desktop artifacts.
- "fully automated package release" can imply that every merge publishes immediately. Resolved: merging the **Package release PR** is the explicit gate, after which **Trusted package publish** is unattended.
- "local bootstrap publish" can imply a supported release fallback. Resolved: **Package namespace bootstrap** creates setup-only placeholders; real versions publish only through **Trusted package publish**.
- "package build" can imply publishing repository TypeScript files. Resolved: publish **Dual package output** instead.
- "publish the packages together" can imply bundling separate package APIs into one artifact or forcing lockstep versions. Resolved: publish separate **OpenWaggle publishable packages** with **Independent package versions** through one **Package publishing workflow**.
- "agent docs" can imply a second hand-maintained documentation tree. Resolved: **Agent-facing installed documentation** is generated from the user-facing docs and installed runtime docs.
- "installed docs" can imply a copied folder with no entry point. Resolved: installed docs must include an **Installed docs index** with predictable topic routing.
- "docs path" can imply a fixed filesystem location. Resolved: agents should use the **Docs discovery capability** instead of hardcoding packaged paths.
- "disabled extension docs" can imply hidden local docs. Resolved: **Extension package documentation** is discoverable with provenance metadata whether the extension is on or off.
- "branch" is ambiguous between conversation forks and git. Resolved: a **SessionBranch** is a conversation-tree fork of the Pi message tree; a **Session worktree** is a managed git checkout backing one shareable **Workspace resource**. Sessions bind to a Workspace explicitly, and the Workspace—not a session or conversation branch—owns worktree lifecycle and branch identity.
- "turn diff" could imply either a git commit range or exclusive authorship. Resolved: a **Turn diff** is computed from persisted per-turn **Turn checkpoints** over the bound Workspace. It works for uncommitted edits, but an overlapping shared-Workspace interval is marked as observation rather than exclusive attribution.
- "worktree sidebar" was used for the diff panel's file list, which collides with **Session worktree** (a git worktree). Resolved: that list is the **Changed-file navigator**; it is scoped to the active diff and has no relationship to git worktrees.
- "theme" is ambiguous between the contract, a selectable instance, and the object handed to extensions. Resolved: the **Design token contract** is the versioned role set, an **Appearance** is a selectable instance of it, and the extension theme object is one projection of an Appearance across the SDK boundary.
- "mode" is ambiguous between appearance polarity and git isolation. Resolved: **Colour scheme** is light-or-dark polarity; **Workspace kind** is `local` versus `worktree` git isolation.
- "pin" was used for both projects and sessions (issue #97 was written as project pinning). Resolved: only sessions are pinnable. A **Pinned session** is reachable by one **Pinned shortcut**, whereas a pinned project never could be — it has no single thing to open.
- "pinned order" conflated two ideas. Resolved: **Manual order** is the sequence the user drags and owns; **Pinned sort** is the rule currently ordering the section. Switching **Pinned sort** away from Manual and back must return the user's **Manual order** unchanged.
- "green CI" was used to mean both the three enforced merge checks and the whole pipeline including Electron E2E. Resolved: there is one **CI gate** (ADR 0033 removed the merge queue and the Electron E2E suite); it runs on PRs and on the push to `main`, and passing it merges a PR directly.
- "usage" alone is ambiguous between the anonymous telemetry feature and token/cost aggregates. Resolved: the telemetry feature is **Usage statistics** (see ADRs 0044–0046); the token and cost aggregates surface is the **Usage & Cost view**. Copy never shortens either to bare "usage".
- "chat" was used for the message box of any Session, in the **Add selection to chat** and **Add image to chat** labels. Resolved: a **Chat** is a Session that belongs to no project, and a Session in a project is a session; those two labels keep their wording as UI labels only.
- "picture-in-picture" was the model for moving a Session's chat into a small window above other apps, as Arc and Zen do with video, but it already names the **Browser preview**'s separate window. Resolved: the Session's window is a **Session pop-out**, with **Pop out** and **Return to app** as its labels; picture-in-picture stays the **Browser preview**'s.
- "memory" names three different things. Resolved: **Memory** is the feature that keeps **Notes**. The repository's `MEMORY.md` and `.agents/memory/` are contributor documentation for agents working on OpenWaggle and have nothing to do with it. **Chat instructions** keep "memory" as a word to avoid, because the user writes them and the agent never saves them.
- "parallel run" / "multi-run" collided with **Run** (a single agent turn inside a Session) and split multi-model work from **Waggle**, while "lane" introduced unnecessary jargon. Resolved: **Waggle** covers both **Sequential Waggle** (taking turns in one Session) and **Parallel Waggle** (peer root Sessions working side by side); each parallel member is an **Attempt**, a combined result is a **Fusion** run by a **Fusion model**, and picking a winner is **Keep**.

### Terminals

**Session terminal**:
A terminal bound to one session. Its shell starts in that session's Working path — the Session worktree in worktree mode, the opened checkout in local mode, and the project path for a draft that has not sent yet. There is no terminal that is not a Session terminal.
_Avoid_: project terminal, global terminal, workspace terminal

**Terminal pane**:
One viewport inside the terminal panel showing exactly one Session terminal. Panes compose by splitting a tab's area, so several Session terminals of the same session can be visible at once.
_Avoid_: terminal window, tab (a tab organizes panes; a pane shows one terminal)

**Terminal panel location**:
The bottom drawer or right-side panel that currently owns a Terminal tab's viewport layout. Moving a tab changes only its renderer location; it preserves the Session terminal id, PTY, Working path, output stream, and lifecycle owner. The two locations can be open together but never mount the same PTY twice. Terminals have no **Panel rail** entry: the terminal toggle command and its header control are the only way to show or hide them, wherever their tabs currently live.
_Avoid_: terminal migration (runtime ownership does not change), duplicate terminal panel

**Terminal tab**:
The strip entry that owns one or more Terminal panes of the active session's terminals. Switching session swaps the whole strip to that session's tabs; the panel never mixes terminals from two sessions.
_Avoid_: session (the tab is UI organization, not the domain object), terminal (the terminal is the shell process, not its strip entry)

**Terminal scrollback persistence**:
The durable, capped per-terminal record of what a Session terminal displayed, kept by OpenWaggle so a terminal that was hidden, reloaded, or left running restores its visual state when viewed again. It is terminal state, not session conversation.
_Avoid_: session history, transcript (those are conversation records), log (it is restored state, not an audit log)

**Terminal shell environment**:
A Session terminal's user-owned shell launch context, including the default shell, startup files, exported environment, locale, authentication sockets, display session, and terminal capabilities.
_Avoid_: terminal configuration (ambiguous with Appearance and shortcut settings), safe child environment (the policy for non-interactive app subprocesses)

**Terminal parity floor**:
The complete terminal behaviour in T3 Code's latest stable Electron desktop plus terminal changes merged to its main branch at OpenWaggle's final pre-merge audit, across macOS, Windows, and Linux.
_Avoid_: parity subset, parity checklist (a hand-picked subset is not parity)

**Terminal transport adapter**:
The implementation behind OpenWaggle's Terminal service port that owns PTY placement and output delivery. The shipped adapter runs in the Session Host and streams output to the desktop app over its machine connection (ADR 0079); a future remote OpenWaggle product may supply another adapter without changing Session terminal semantics.
_Avoid_: terminal backend (ambiguous with the PTY), remote terminal mode (not yet a product decision)

**Terminal subscriber cursor**:
The per-subscriber applied output position and acknowledgement required by any future remote or multi-subscriber Terminal transport adapter. Each subscriber has independent item and byte budgets and resumes from its own last applied sequence, so a slow subscriber cannot stall a Session terminal or another subscriber.
_Avoid_: global remote ACK, shared client offset

**Terminal startup input**:
Keystrokes received after a Terminal pane is focused but before its shell is ready for interactive input, preserved as one acknowledged-and-retained ordered batch across viewport moves, renderer reloads, and shell restarts, then delivered exactly once after readiness.
_Avoid_: pending input (an implementation detail), discarded startup keys

**Terminal readiness integration**:
A shell-specific, nonce-bearing prompt-end signal that lets OpenWaggle release Terminal startup input only after the interactive prompt is ready. Unknown shells keep input visibly queued until the user chooses **Send now**.
_Avoid_: first-output readiness, prompt-text matching, quiet-time readiness

**Terminal performance budget**:
The release-blocking latency, responsiveness, memory, and idle-work limits for Session terminals, measured independently from time spent in user shell startup files or commands.
_Avoid_: benchmark target, performance aspiration (the budget is a shipping gate)

**Draft terminal migration**:
The atomic ownership transition that moves a draft project's terminal group into its newly created Session without restarting its PTYs or losing layout and scrollback. Inherited panes remain in their original checkout until the user explicitly restarts them in the Session worktree.
_Avoid_: process migration (the running process does not change cwd), silent terminal restart

**Terminal close protection**:
The process-aware close rule that immediately closes a dead or confidently idle Terminal, but requires one destructive confirmation when an affected Terminal has active or uncertain work.
_Avoid_: blanket close confirmation, optimistic UI close

**Terminal restoration**:
Reconstructing a Terminal pane from capped persisted output. A renderer reload attached to the same live PTY is seamless; a cold app restart labels replay as **Previous terminal session**, neutralizes historical input and TUI modes, and then starts a clean shell.
_Avoid_: terminal resurrection (a process does not survive app exit), unmarked cold replay

**Browser preview**:
An HTTP(S)-only native Electron view owned by a Session and controlled by OpenWaggle chrome. The same retained view can be presented in the right-side panel or a floating mini-player over that Session's chat; presentation never changes its owner, page, or agent run. It has bounded tabs, navigation controls, denied permission/download/popup authority, and an explicit handoff to the system browser. Hiding its Session detaches the view without ending its page or background agent run. The user's Web link destination decides whether recognized terminal and localhost links open here or in the system browser.
_Avoid_: webview, embedded browser permission, terminal port viewer

**Browser preview owner**:
The Session identity whose Browser preview tabs, current tab, profile choices, artifacts, and agent actions form one authority boundary. Electron main binds that identity to a trusted renderer before it creates a native view; a renderer-provided owner key alone proves nothing.
_Avoid_: panel owner (the panel may be unmounted), renderer owner (the renderer is an authenticated host, not the domain owner)

**Current Browser preview**:
The one tab selected for a Browser preview owner. User selection, opening a tab, or an explicit agent target updates it; an operation without a `tabId` resolves to it.
_Avoid_: active browser (ambiguous with the system browser), visible tab (the Session may be hidden)

**Browser profile**:
The immutable Electron storage identity selected for one Browser preview tab's native-view lifetime. Default and named profiles persist; Incognito is in memory. Changing profiles replaces the native view rather than mutating its partition.
_Avoid_: browser account (one profile may contain several site accounts), imported browser (import copies compatible cookies into a profile)

**Browser preview open generation**:
A main-issued, monotonic request generation paired with a unique request id. A background open succeeds only after the authenticated renderer acknowledges that exact request and Electron main observes the matching native view; cancellation or supersession invalidates late work.
_Avoid_: open event (delivery is not completion), tab generation (the generation belongs to one materialization request)

**Collaborative Browser preview control**:
The serialized, bounded CDP path shared by user controls and approved `preview_*` agent tools. Expected synthetic events are distinguished from real input; unmatched human input interrupts the agent, and document changes invalidate stale locators and mixed snapshots.
_Avoid_: headless browser automation (the agent works in the user's Session tab), agent-owned browser (the user retains control)

**Browser preview artifact**:
A bounded screenshot, element-context capture, or recording produced from a Browser preview and stored locally with Session and tab provenance. Artifacts are evidence for review or composer context, not authority to keep controlling a page.
_Avoid_: attachment (an artifact becomes an attachment only when the user adds it to the composer), browser history

**Web link destination**:
The persisted user preference that routes recognized HTTP(S) links to the system browser or a Browser preview. It changes presentation, not URL validation or authority.
_Avoid_: link trust setting, browser permission

**Project action**:
A named, project-scoped command, defined by a Project task reference or custom command text, saved for explicit launch by a user or agent.
_Avoid_: task (an agent run), script (the command need not be a script file), terminal command (too broad)

**Project task reference**:
A link to a named task in a specific project source location, invoked through its project runner in the current workspace.
_Avoid_: copied script (the reference follows the source definition), action name (display names do not identify source tasks)

**Project configuration storage**:
The per-definition choice between private local storage for a project's command and storage in that project's files for sharing.
_Avoid_: global actions (local definitions still belong to one project), Workspace kind (storage does not select where commands execute)

**Local definition override**:
A private, project-scoped customization that takes precedence over an existing shared command definition.
_Avoid_: duplicate action (it remains one effective definition), shared edit (the project's file remains unchanged)

**Workspace automation enablement**:
The user's locally remembered choice to allow a reviewed shared Workspace setup or Workspace cleanup execution definition to run automatically for one project.
_Avoid_: shared permission (the choice is private), discovery (finding a definition does not activate it)

**Project action run**:
One execution of a Project action in a particular Workspace resource.
_Avoid_: Run (an agent execution), terminal (the output surface is not the execution itself)

**Action output terminal view**:
A read-only Terminal tab that shows the live and retained output of one existing **Project action run**. It attaches to that run rather than starting a process; closing it closes only the view, and Stop and Restart stay with the run's Project Actions controls. When the run ends, the view keeps the final output and shows the run's outcome. Each Project action has at most one view per Session; it follows a restart to the replacement run, keeping earlier output above a divider.
_Avoid_: action terminal (implies the action runs in the terminal), rerun in terminal

**Long-running action**:
A Project action intended to provide an ongoing process, such as a development server, within a Workspace resource.
_Avoid_: setup action (preparation must finish), background task (ambiguous with agent work), service (a former interface label; users see "keeps running until you stop it")

**Action preview target**:
The detected or explicitly configured URL associated with a development-server Project action run for opening a Browser preview.
_Avoid_: project URL (different workspaces and runs may use different addresses), command acceptance (dispatch does not establish readiness)

**Project action binding**:
An ordered, optionally conditional keyboard mapping that launches a Project action. Multiple bindings may overlap deliberately; the last active matching binding owns the chord.
_Avoid_: Shortcut registry entry (that registry is conflict-free), action shortcut (does not name ordering or conditions)

**Workspace setup**:
The optional preparation in a Preparation profile that establishes workspace readiness before agent work begins.
_Avoid_: setup action (conflates preparation with on-demand Project actions), setup script (preparation need not be a script file)

**Prepared workspace environment**:
The locally retained exported environment changes from successful Workspace setup, inherited by subsequent processes in that workspace.
_Avoid_: global environment (values do not apply to other workspaces), Workspace kind (that selects local or worktree placement)

**Workspace cleanup**:
The optional commands in a Preparation profile that release a managed worktree's resources before its removal.
_Avoid_: session cleanup (several sessions may share the worktree), worktree deletion (cleanup precedes removal)

**Preparation profile**:
A named, project-scoped combination of optional Workspace setup and Workspace cleanup selected for a workspace.
_Avoid_: Workspace kind (that selects local or worktree placement), agent profile (preparation does not select an agent)

**Preparation snapshot**:
The copy of a selected Preparation profile's setup and cleanup definitions and execution settings retained by a worktree until explicitly updated.
_Avoid_: repository snapshot (it does not freeze source files), current profile (the saved definitions can differ)

**Project action candidate**:
A declared task discovered in the selected project's supported task-definition files that the user has not yet saved as a Project action.
_Avoid_: project action (it is only a candidate), auto-imported script, checked-in action candidate (discovery does not imply version-control status)

**Project action draft**:
An unsaved Project action, or unsaved changes to one, that a user is composing for a project. It is kept privately on the user's device, survives leaving the editor and restarting the app, and ends only when the user saves or explicitly discards it. It never runs and is never shared.
_Avoid_: Project action candidate (a candidate is a discovered task, not the user's composition), unsaved action (does not say it outlives the editor)

**Command repair proposal**:
An agent-produced replacement for an incompatible configured command that the user can review and save.
_Avoid_: automatic repair (the replacement needs review and saving), action run (a proposal does not execute the command)

### Build identity

**Build identity**:
What one produced OpenWaggle app artifact calls itself so a human and the operating system can tell it apart from other OpenWaggle builds. It is derived by one rule from the build context, never hand-set per build. A **Dev build** gets a fully distinct identity — display name, application id, icon, and isolated user-data location. Released channels share the canonical application id, executable name, and user-data location, and differ only in display name and icon.
_Avoid_: build flavor, build variant (do not name only the icon or only the channel)

**Build channel**:
The release stage a build belongs to: `stable`, a prerelease stage (`alpha`, `beta`, `rc`), or `dev`. The **App release workflow** owns the non-dev channels; any build produced outside it is `dev`.
_Avoid_: Update channel (that is the user's saved update selection, not the artifact's own identity), release train

**Isolated build data**:
A **Dev build** owns its settings, sessions, and credentials under its own user-data location (its display name, applied via `app.setName`), so a stale or dev build can never read or overwrite the installed release's real state. Released channels share the canonical user-data location; isolating them from each other is deferred until the existing install base can be migrated (see docs/adr/0032).
_Avoid_: shared config, shared profile

**Update channel**:
The user's saved choice of which releases the app and the `openwaggle update` command may update to: `stable`, `beta`, or `alpha`. Each channel accepts its own stage and every lower-risk stage, and changing it never permits a downgrade.
_Avoid_: update track, release track, Build channel (that is the installed artifact's own stage)

**Dev build**:
Any build not produced by the **App release workflow**. Its **Build identity** carries its source provenance (the worktree or branch it was built from), because several dev builds may be installed at once and must each be distinguishable.
_Avoid_: local build (a dev build may be copied to another machine), debug build (dev is about provenance, not optimization level)

- The **App release workflow** is the sole authority that assigns a non-dev **Build channel**; a build produced with no channel signal is a **Dev build**. The channel is never inferred from the version string, because every build off the release train carries the same prerelease version whether or not it was actually released.
- A build surfaces its own **Build identity** through its display name (`OpenWaggle`, `OpenWaggle Alpha`, or `OpenWaggle Dev (<slug>)`), shown in the app's About Version row, so a running window can be identified without inspecting the artifact on disk. Display names stay ASCII-only, because the name flows into Electron's User-Agent (an HTTP ByteString header) and a non-ASCII character throws on every request.

- Released builds follow the user's saved **Update channel**, not their own **Build channel**. A **Dev build** never auto-updates.
- **Update detection** (seeing that a newer build exists on the Update channel) is independent of **Update installation** (replacing the running app). Detection needs only a reachable feed; unattended installation additionally needs a signed, and on macOS notarized, build.

### Usage statistics

**Usage statistics**:
Anonymous counts that a released OpenWaggle install reports about itself, carrying nothing that identifies the install or links one report to another.
_Avoid_: telemetry (suggests continuous monitoring), analytics, tracking

**Install**:
One OpenWaggle installation on one machine, the only unit **Usage statistics** can count.
_Avoid_: user, person (one person with two machines is two installs)

**Active install**:
An **Install** that started at least one Run on a given day, from any entry point.
_Avoid_: active user, daily user, opened app (opening the app without a Run does not make an Install active)

- **Usage statistics** never carry a persistent identifier, so every number they produce counts **Installs**, never people.
- A future account-based service identifies its user for that service only; **Usage statistics** stay anonymous for signed-in users and are never joined to an account.
- An **Install** counts as an **Active install** at most once per day, however many windows, CLI commands or Worker Sessions started Runs; Runs inside CI never count.

### Usage and cost

**Usage & Cost view**:
The cross-session surface that aggregates token counts and reported costs from Pi's own session records on this machine.
_Avoid_: usage (ambiguous with **Usage statistics**), spending, billing, analytics, dashboard

**Session origin**:
The Pi client a session was started from: **OpenWaggle** or **Other Pi clients**.
_Avoid_: source, launcher, provider (providers are models, not clients), app attribution

**Owning project** (Usage & Cost view):
The project a session is attributed to. A session's working directory is resolved through its git worktree pointer to the primary repository — never from the worktree's own folder name, which is an opaque ID or a branch. A managed worktree whose folder, and with it the pointer, has been removed is resolved through its Workspace record, which names the project it was made for. When the directory is neither, it is attributed to a known OpenWaggle project that contains it. Failing that, and only as a last step, a removed worktree under a known worktree root whose layout names the repository folder (OpenWaggle, herdr, Codex) joins the only known project with that folder name; otherwise the directory stands alone.
_Avoid_: project inference from arbitrary folder names, workspace name, cwd label

**Usage layout**:
One of the fixed ways the **Usage & Cost view** arranges the same usage: **Projects** (a day-by-day chart stacked by **Owning project**, with the project list under it), **Models**, or **Hives & sessions**. Projects is the first; the view remembers the last one used.
_Avoid_: view (the whole surface is the **Usage & Cost view**), tab, dashboard, report

**Display path**:
The only form of a filesystem path the Usage & Cost view shows: abbreviated to `~/…` inside the home directory, or the leaf directory name otherwise. Raw absolute paths (which contain the username) are never rendered.
_Avoid_: absolute path display, full path, raw cwd

**Cost tier**:
Whether a cost number is **Recorded** (written by Pi into the session), **Estimated** (computed by OpenWaggle from Pi's own model rates), or **Unpriced** (no price available from either).
_Avoid_: cost source, price state, fallback cost

- **Usage & Cost** shows the user's own local data; it makes no report anywhere and shares nothing with **Usage statistics**.
- A session has exactly one **Session origin**. OpenWaggle recognizes its own sessions from OpenWaggle's own session entries; it never infers origin from paths, names, or timing.
- Every token amount has exactly one **Cost tier**. **Estimated** numbers are labelled as estimates and never presented as **Recorded**.
- Every path in the view is a **Display path** (`~/…` or a leaf name). Sessions are grouped by **Owning project**, so a project's worktrees and subdirectories roll up into one row instead of appearing as opaque-ID folders.
- Every **Usage layout** shows the same range, **Session origin** and ticked projects; a layout never shows numbers the others would not add up to.
- A **Hive** in the Hives & sessions layout counts its Queen and every Worker together and belongs to its Queen's **Owning project**, which decides whether ticking projects shows it; only Hives with at least one Worker are listed.

### Scheduled tasks

**Scheduled task**:
A saved prompt, schedule, and target that OpenWaggle delivers without a person sending it each time. It is owned by one project, or by none when it wakes or starts a **Chat**.
_Avoid_: automation (taken by **Workspace automation enablement** and hidden QA automation), cron job, routine

**Heartbeat**:
A **Scheduled task** that delivers its prompt into one existing Session each time it fires, as an ordinary **Message submission**.
_Avoid_: follow-up monitor, scheduled follow-up (a **Follow-up message** is queued input; a Heartbeat to an idle Session starts a Run directly)

**Launch schedule**:
A **Scheduled task** that launches a new root Session each time it fires.
_Avoid_: cron automation, recurring Session

**Background start**:
The opt-in setting that starts the **Session Host**, with no window, when the user logs in, so enabled **Scheduled tasks** keep firing after a reboot or logout.
_Avoid_: start at login (shows a window), launch agent, background service, daemon

**Task schedule**:
When a **Scheduled task** fires: an interval, a daily time on chosen weekdays, or a recurrence rule, read in the time zone stored with the task, with an optional end date or run count.
_Avoid_: cron expression, trigger, timer

**Scheduled panel**:
The **Right panel** surface that lists the **Scheduled tasks** of the project the user is in, the **Heartbeats** into the open Session first, and shows one task's settings, actions, editor and history of **Scheduled task runs** in place of the list.
_Avoid_: automations panel, scheduler sidebar

**Scheduled tasks page**:
The **Sidebar page** that lists every **Scheduled task** in every project beside one task's detail, with the same detail, actions and editor as the **Scheduled panel**, and holds **Background start**.
_Avoid_: Scheduled tasks settings (it left Settings in ADR 0093), automations page, inbox, scheduler dashboard

**Scheduled summary section**:
The Session Summary section that lists the **Heartbeats** that run in the open Session, or the **Launch schedule** that started it, each opening its task and offering Run now, Pause, Edit and Delete from its menu, as Codex's thread summary does.
_Avoid_: heartbeat strip, heartbeat banner, automation card

**Scheduled task run**:
One firing of a **Scheduled task**, which produces a Run (Heartbeat) or a Session (Launch schedule) or is recorded as skipped or failed.
_Avoid_: Run (that is the agent execution it may produce), trigger, execution

**Wake check**:
An optional shell command a **Heartbeat** carries, which the **Session Host** runs in the Heartbeat Session's Workspace before each firing, as a Project action runs a command, so that a firing with nothing to do starts no Run and calls no model.
_Avoid_: precheck, gate script, probe, wakeIf (the tool field's name, not the concept)

**Stop condition**:
The plain-language outcome after which a **Heartbeat** should stop, which its Run reads and acts on; with an end date, a run count, or an explicit indefinite, one of the ways every Heartbeat must have to finish.
_Avoid_: exit condition, goal, stopWhen (the field's name, not the concept)

**Run outcome**:
What a **Heartbeat**'s Run did: `acted`, `idle` or `done`, reported by the Run or, when it reports none, inferred from the tools it used.
_Avoid_: result, status (a **Scheduled task run** has a status), verdict

**Auto-pause**:
The **Session Host** turning a **Heartbeat** off by itself, after a `done` **Run outcome** or after its threshold of consecutive idle runs, with the reason recorded and announced once.
_Avoid_: auto-disable, expiry, stop (the user's own pause)

- A **Scheduled task** is exactly one **Heartbeat** or one **Launch schedule**.
- A **Heartbeat** targets exactly one Session; a **Launch schedule** targets one project, or none, and creates a new root Session per **Scheduled task run**, never a Worker.
- A **Launch schedule** with no project starts a new **Chat** at each **Scheduled task run** and has no Workspace placement.
- The **Session Host** schedules every **Scheduled task**, and does not idle-exit while at least one is enabled; nothing fires while the Host is not running or the machine is asleep.
- Firings missed while the **Session Host** was down or the machine was asleep produce at most one catch-up **Scheduled task run**, never one per missed firing.
- A **Heartbeat** fires only into an idle Session: no active Run, nothing in its **Follow-up queue**, and no parked request. It never steers or queues; it waits, and a firing still waiting at the next fire time is recorded as skipped.
- A **Scheduled task** has at most one **Scheduled task run** in progress. A **Launch schedule** whose previous Session still has an active Run records a skipped run instead of waiting in a hidden queue. A task whose work a client profile or a Session agent wrote (it created the task, or last changed its prompt, target, stop condition or Wake check), and a Run now an agent asks for, is agent work, even when it runs as the person: its Heartbeat on a Worker may be skipped at either the **Host run ceiling** or the **Parent concurrency limit**, its Heartbeat on any other session, the person's included, and its launch at the **Host run ceiling**. A task the person owns whose work they wrote, and a Run now the person chooses of a task they own, never is. A client profile's task runs as the profile, so it may always be skipped.
- Archiving a **Heartbeat**'s target Session pauses the **Heartbeat**; deleting the Session deletes it.
- A **Scheduled task** records the caller that created it, and every **Scheduled task run** revalidates that authority as automatic Follow-up delivery does; **CLI client profile revocation** disables the profile's **Scheduled tasks** and marks them as needing attention rather than deleting them.
- A **Scheduled task run** uses its target's **Effective authorization mode** and carries no **Run authorization override**; an **Authorization request** it raises parks for the user like any other.
- A **Scheduled task run**'s input carries **Message provenance** naming the **Scheduled task** as its origin, and is never presented as the user's own message.
- A **Scheduled task** is private to the user who created it and is stored only by the **Session Host**; no file creates one, and a project cannot share one.
- Managing **Scheduled tasks** requires `schedules:manage` and reading them requires `schedules:read`; a derived spawn grant never carries either. A Heartbeat Run reports its own **Run outcome** with neither, so a **Worker Session** a Heartbeat fires into can still end it.
- Creating a **Heartbeat** also requires `sessions:message` on its target Session, and creating a **Launch schedule** requires `sessions:create` and `sessions:start` in its project, so a **Scheduled task** never does more than its creator could do by hand.
- An agent creates a **Scheduled task** through the **Hive tool** only when the user asks directly or a project or skill instruction authorizes it; work already in progress is finished in the current Run, not scheduled.
- An MCP client cannot create, read or change a **Scheduled task** in v1: an `openwaggle mcp serve` process's grants end with the process, so no later **Scheduled task run** could revalidate them. MCP-driven agents ask the user, or use the **Hive CLI** under a **CLI client profile**.
- A **Scheduled task** is opened where the user is: in the **Scheduled panel** when a Session in its project is open, otherwise in the **Scheduled tasks page**; its editor replaces the detail in that same place and is never a modal.
- A **Launch schedule**'s Sessions are ordinary sidebar Sessions marked with a scheduled provenance icon; there is no separate inbox, and no **Scheduled task run** is required to end its reply in a particular format.
- A **Heartbeat** notifies only on failure or attention by default and a **Launch schedule** on every run; a **Scheduled task** disabled or skipped for an authority reason always produces an **Agent notification**.
- Every **Heartbeat** has a way to finish: a **Stop condition**, an end date, a run count, or an explicit indefinite. Creating one without is refused by the Host, the **Hive tool**, the CLI and the editor; a Heartbeat created before this rule is indefinite and says it has no end. A **Launch schedule** has no **Stop condition**, **Wake check** or **Auto-pause**.
- A **Wake check** runs with no chat context, the Project actions environment, a 30-second limit and 16 KiB of output per stream. Exiting 0 with nothing on standard output records the firing as skipped (nothing to do), starts no Run, and counts as an idle run; printing something or exiting non-zero starts the Run, which receives the output. A check that cannot start, times out, is killed, or whose shell cannot run its command is a failure, never "nothing to do": it wakes the Run unless the Heartbeat says to skip.
- A **Wake check** runs under the Heartbeat's **Effective authorization mode**. Under **Ask for Approval**, a command anyone but the user set waits for the user to approve that exact command, once and again whenever it changes; until then the Heartbeat is held. The user setting a command, in the app or the CLI as themselves, approves it; a **CLI client profile** never can.
- A Heartbeat Run that reports no **Run outcome** counts as `acted` when it used any tool other than a read-only query, and `idle` otherwise; a shell command always counts as acting. `done` causes an **Auto-pause** at once; consecutive idle runs, a skipped **Wake check** included, cause one at the Heartbeat's threshold (1 to 20, 3 by default); `acted` resets the count, and a failed Run or check leaves it as it was.
- A Heartbeat's Run identity carries its run count, consecutive idle runs, **Stop condition**, end date, run count limit and runs left, and any **Wake check** output, with the instruction to pause it and report its **Run outcome**.
- A **Heartbeat** may carry its own model and thinking level, which apply to its Runs only; its Session keeps its own.
- A **Launch schedule** may archive its finished Sessions automatically, only when nothing needs attention and the user never touched them, and only when that option is on.
- A **Task schedule** keeps its stored time zone when the machine's zone changes; intervals count elapsed time, and daily and recurrence-rule times follow the wall clock across daylight-saving changes.
- A **Heartbeat** fires at most every 5 minutes and a **Launch schedule** at most every 15; hourly-or-slower schedules fire within a few minutes of their nominal time, which the history records beside the actual time.
- A **Scheduled task** whose **Task schedule** reaches its end date or run count disables itself.
- A **Launch schedule** stores its project, Workspace placement (`new-worktree` by default, or `local`), model, thinking level, and optionally an **Agent definition** name resolved afresh at each **Scheduled task run**; an unavailable model or invalid definition fails the run visibly rather than falling back.
- A **Launch schedule** runs a standard turn, never a Waggle, and titles each Session from the task name and date.
- A **Heartbeat** whose target Session the `pi` CLI wrote to last treats it as busy; a **Scheduled task run** never makes a **Pi continuation choice**.
- A **Scheduled task run** uses the same Session Control operations a person would (**Message submission** or **Session launch**); scheduling decides only when they happen.

### Desktop notifications

**Desktop notification**:
An operating-system notification OpenWaggle shows on this computer to tell the person that one Session needs them or has something to read.
_Avoid_: notification (bare, outside UI labels), alert, toast, Agent notification (that is a message from a Run, shown in the app)

**Notification category**:
One of the four kinds of event a person can turn **Desktop notifications** on or off for: **Needs you**, Ready to read, Failed or interrupted, and Agent errors.
_Avoid_: notification type, event type, trigger

**Notification badge**:
The Dock or taskbar count of Sessions that have a **Desktop notification** still outstanding.
_Avoid_: unread count, Dock badge (one platform's name for it)

**Notification sound**:
The sound chosen for one **Notification category**: one of OpenWaggle's bundled sounds, the system default, or none.
_Avoid_: alert sound, chime

**Notification mute**:
A person's choice that one Session or one project sends no **Desktop notifications** except **Needs you**, kept until they remove it.
_Avoid_: snooze, do not disturb (the operating system's), silence

**Push notification**:
A notification delivered to another device, such as a phone, through a hosted relay; OpenWaggle v1 has none.
_Avoid_: Desktop notification (that one stays on this computer)

- A **Desktop notification** belongs to exactly one Session, except a **Usage-limit pause**'s, which belongs to one provider's limit (below); a newer one for the same Session or limit replaces the older one rather than stacking.
- **Needs you** notifies for any Session, Workers included: a Run that parked an approval or a question for the person, or a Worker that became **Stuck**. A Stuck Worker notifies once, and again only after it stops being Stuck and becomes Stuck again.
- A **Usage-limit pause** notifies once per provider, not once per Session: one **Needs you** notification names the limit, the reset time when known and how many Sessions wait (and, when every one of them will resume by itself, when), updates without a sound as more Sessions pause on it, and opens the Session that waited first.
- Ready to read notifies when the work the person asked a root Session for is finished, once per request. A message sent while nothing below the Session is running is answered when the Session's Run has completed and no **Running Workers** remain, whichever ends last: the Session's own Run or the last Worker Run, the moment its row becomes **Done below**. A message sent while Workers are already running is a question about work in progress, so its reply notifies as soon as that Run completes. A Hive wake Run, or a Run whose Workers are still running, does not notify on its own. Needs you and Failed or interrupted never wait for Workers.
- Failed or interrupted notifies when a root Session's Run fails, stops waiting for an answer that never came, or is interrupted by losing the **Session Host**, except when the Host was stopped to install an update. A Run the person interrupted never notifies.
- A Worker's completion, failure, review request or request for help never notifies the person, because its **Next actor** is its parent; pinning a Worker to the sidebar does not change that.
- Agent errors notifies for an error-severity **Agent notification**; informational and warning ones never produce a **Desktop notification**.
- A **Scheduled task**'s notification policy only narrows the **Notification categories**: "failures only" silences Ready to read for its Runs. **Needs you** always notifies, and a **Scheduled task** disabled or skipped for an authority reason always notifies as Failed or interrupted.
- A **Notification category** the person turned off is silent everywhere, whatever a **Scheduled task**'s policy says, and is not counted by the **Notification badge**.
- While OpenWaggle is not focused, a **Desktop notification** and its **Notification sound** are shown even for the Session on screen. While it is focused, the Session being viewed never notifies, and any other Session follows the person's choice: sound only (the default), the notification as well, or nothing.
- A **Desktop notification**'s title names the Session, its project and, for a Worker, its parent; its body says what happened in the words the app already uses. A preview of the reply, request, question or error is shown only when the person turned previews on, which is off by default.
- Clicking a **Desktop notification** opens OpenWaggle on that Session, a Worker's own Session for a Worker, with any **Needs you** request docked above the composer. A **Desktop notification** carries no action buttons: the person answers approvals and questions in the app.
- A **Desktop notification** whose situation has ended (its request was answered anywhere, or its Session was read or archived) is withdrawn.
- The **Notification badge** counts Sessions, not notifications. A Session leaves it when the person opens it or its request is resolved, from any client; the badge is shown only while the desktop app runs, and the person can turn it off.
- Opening a Session marks its Ready to read and Failed or interrupted **Desktop notifications** read, by the same visit that clears the sidebar's unread state.
- The **Session Host** decides when a **Desktop notification** is due, whichever client started the Run; the desktop app shows it while connected, and the Host shows it itself when no desktop app is connected (ADR 0062).
- **Desktop notifications** are on by default, every **Notification category** included, with the bundled **Notification sounds**, sound only while OpenWaggle is focused, the **Notification badge** on and previews off; an existing install gets the same defaults and is told once where to change them.
- OpenWaggle first asks the operating system for permission to show **Desktop notifications** when the person starts their first Run in the app, never from a notification that is due while they are away. When the system blocks them, sound, the **Notification badge** and the sidebar still work, and OpenWaggle says so once and in its settings rather than asking again; Focus and Do Not Disturb are always respected.
- A **Notification mute** on a Session or a project silences Ready to read, Failed or interrupted and Agent errors for it, never **Needs you**; muting a Queen does not mute her Workers, and a muted Session still shows its unread state and a muted icon in the sidebar.
- Ready to read, Failed or interrupted and Agent errors follow who started the Run, by its **Message provenance**: the person (in the app, or from their own CLI outside an agent Run) and a **Scheduled task** notify; another agent (a **CLI client profile**, an **OpenWaggle MCP server profile**, or another Session's **Hive tool**) does not, because that caller is waiting for the result. **Needs you** notifies whoever started the Run, and the sidebar's unread state is unaffected.
- An agent cannot send a **Desktop notification** on purpose: it reaches the person only through the **Notification categories**, by parking a request, ending its Run, failing, or raising an error **Agent notification**.
