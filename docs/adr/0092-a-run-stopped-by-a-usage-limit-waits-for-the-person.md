---
status: accepted
---

# A Run stopped by a usage limit waits for the person

Date: 2026-12-18

Part C of issue #511. Part A (PR #642) taught OpenWaggle to tell a **Provider usage limit** and exhausted **Provider credits** apart from a **Provider rate limit**. Until this decision, a Run that hit either of the first two failed with the usage-limit card. Its work stopped mid-step, and a Hive with several Workers on the same subscription failed one Worker after another.

## Decision

- **A Run stopped by a usage limit or exhausted credits does not fail. It pauses for the person**, like a pending approval. OpenWaggle never switches the model by itself and never suggests or preselects one: the subscription, the cost and the model's fit for the task are the person's call.
- **A rate limit never pauses.** Pi retries it after seconds, as before.
- **The pause asks one question, docked above the composer**, with three answers:
  - **Continue** on a model the person picks. The picker starts empty, and Continue stays disabled until a pick. It lists the person's enabled models that are available, narrowed by the project's **Provider restriction** (ADR 0071), and leaves out every model of the limited provider. Continue makes the pick the Session's model, as `sessions:set-model` does (ADR 0074, #443), and retries the step that failed. A tool call that already ran does not run again.
  - **Wait for reset**, offered only when the provider's message names a reset time ("Try again in ~33 min", "resets in 3d 2h"). The Run stays paused and retries on its own model at that time. The status row names that time.
  - **Stop**, which ends the Run as before, with the usage-limit card.
- **One notice per provider limit**, such as "OpenAI limit reached, resets 14:32: 3 Sessions waiting". It is a Needs you desktop notification, updated without a sound as Sessions join, and opens the Session that waited first. In the app, each paused Session's card lists every Session the same provider's limit paused, each in its own row with its own empty picker, answered one by one. Wait for reset and Stop can apply to all. There is no "use this model for all": a model right for one task may be wrong for another.
- **Only a person answers the pause.** It is marked `respondents: 'person'` (ADR 0030's amendment of 2026-12-16, as ADR 0088's note approval is), so the Session Host refuses an answer from an agent's tools, the CLI, MCP or an Authorization mode with `interaction-requires-person`. A Worker's parent sees the Worker with `nextActor: user`.
- **A paused Run keeps its run slot.** It is a Run in flight waiting on an interaction, as one waiting on an approval is, so it counts against the Hive's and the app's running limits until it continues or stops. Releasing the slot would let another Run start on the same exhausted provider, and taking it back on Continue could find no slot free.
- **Classic Runs only.** A Waggle Run hands turns between two models in a fixed plan, so swapping one of them mid-turn is a different decision. It still fails with the usage-limit card.
- **Scheduled-task and CLI Runs pause too.** Their deadline for answers still applies: when it passes, the pause ends as Stop would.

## How it works

- The pause reuses the interaction broker (`requestAgentLoopInteraction`). The request is a confirm interaction carrying `usageLimit` (the limit, the provider, the failed model, the allowed choices, the reset time when known). The answer carries `usageLimit: { choice: 'continue', model }` or `{ choice: 'wait-for-reset' }`; Stop is `accepted: false`. The Host checks that a picked model is one of the offered choices and that Wait for reset was offered.
- The Host computes the choices and the reset time when the pause opens. The renderer only shows them.
- In the Pi adapter, an extension on Pi's `agent_before_settle` sees a Run about to settle on a response that failed with a usage limit. It holds the Run there until the person answers. On Continue it calls Pi's `setModel`, appends a `context_edit` that drops the failed response from the model's context (Pi's own retry does the same), and returns `continue: true`, so Pi asks the new model for the same step. Tool results already in the context stay; no tool runs again. Wait for reset does the same on the Run's own model after the wait.
- While paused, the Run's `agent_end` for the failed response is marked `willRetry`, so the renderer shows no error card until the person stops it.
- The fields joined Local Session revision 38 before it shipped (beta.56 shipped revision 37). A client and a Host on different revisions are refused at the handshake, so neither meets a field it cannot decode.

## Considered Options

- **Switch to a fallback model automatically.** Rejected by the maintainer. Cost, quality and data handling differ between providers, and a silent switch hides all three.
- **Suggest or preselect a model.** Rejected for the same reason: a preselected model gets accepted without being chosen.
- **Fail the Run, and let the person start a follow-up on another model.** Rejected. The step's progress is lost, and every Worker in a Hive fails separately.
- **Release the run slot while paused.** Rejected; see above.
- **A new app-wide panel for limit events.** Not needed. Each paused Session already shows in the sidebar's attention badge, the Hive panel's Needs you, and the dock badge. The card in each Session lists the others.

## Consequences

- A paused Run can hold its slot for hours (a weekly limit). The person sees it as waiting in every attention surface; Stop frees the slot.
- A provider that names its reset in words OpenWaggle does not parse ("resets on Monday") offers no Wait for reset. The person can still Continue on another model or Stop.
- A Worker in a Hive with no person around waits until someone answers or its deadline passes. This is intended: spending another provider's money is the person's call.
- Pi's `agent_before_settle` contract (Pi 1.10) is now load-bearing for the pause. A Pi upgrade that changes it must keep the extension's test green (`usage-limit-pause-extension.integration.test.ts`).

## Amendment: Thinking level choice on Continue (2026-12-22, issue #689)

- Each paused Session row now shows a thinking-level picker beside its model picker. Before a model is picked, the thinking-level picker is disabled. Once the person picks a model, the picker offers only that model's supported levels from the Host's catalog and preselects the Session's current thinking level clamped to those levels. For a non-reasoning model (`['off']`), the picker stays disabled showing `Off`. Switching the picked model re-clamps from the Session's current thinking level.
- On Continue, the Host validates `thinkingLevel` synchronously against the pause's `choiceThinkingLevels[model]` (refusing unsupported levels with `invalid-response-payload`), persists it on the Session via `setThinkingLevel(..., { forRun })` alongside `setModel` without changing Pi's global `defaultThinkingLevel`, and remembers it for the rest of the Run so a second usage-limit pause in the same Run preselects the new level.
- In the Pi adapter, the extension calls `pi.setThinkingLevel(decision.thinkingLevel)` after `pi.setModel(model)` succeeds, because `pi.setModel` resets the thinking level internally via `_getThinkingLevelForModelSwitch`.
- Settled Continue rows read `Continued on <model> · <level>` when a thinking level was recorded, and keep `Continued on <model>` for older beta.57 audit nodes without one.
- The optional request fields (`thinkingLevel`, `choiceThinkingLevels`) and Continue response field (`thinkingLevel`) joined Local Session revision 40 before 40 shipped (beta.57 shipped revision 38). All three fields are optional so stored beta.57 SQLite audit nodes keep decoding cleanly.

## Amendment: long waits, Try again now, and the standing answer (2026-12-26, issue #735)

- **A long rate limit is a usage limit.** A rate limit whose wait is over 15 minutes now reads as `usage-limit-reached` and pauses the Run like any other usage limit, with the exact reset from the provider's headers (ADR 0030, amendment of 2026-12-26). That a long Anthropic subscription wait is a spent plan window is an inference from its length, not proven; a log of the 429's limit headers exists to find out.
- **Try again now.** The pause has a fourth answer beside Continue, Wait for reset and Stop, `{ choice: 'try-again' }`: the Run retries the failed step on the same model at once, for a usage limit or for credits, with or without a reset time. If the provider refuses again, a new pause opens. The card has **Try again now** on each row and **Try again for all** beside the other answers for all. Its settled row reads "Tried again".
- **The standing answer.** The setting `resumeAtUsageLimitReset` ("Resume runs when a usage limit resets", Settings > General > Usage limits, off by default) is the person's answer given ahead of time: at the reset, the Host answers the pause with Wait for reset on their behalf (`settleAgentLoopInteractionByHost`, not reachable by clients). The transcript then reads "Waited for the reset", as when the person chooses it on the card: it is the same answer, given earlier. It is not an agent's answer. Agents, the CLI and MCP still cannot answer a pause or set the switch: `settings:update` is the desktop window's alone, the CLI writes only the update channel, the agent tool gateway refuses Host UI requests, and the extension broker writes a fixed set of keys. Not traced: trusted in-process extensions (ADR 0096), and the self-declared `gui` client kind, which rests on the 0600 credential file.
- **Only usage limits, and only with a reset ahead.** Credits, a pause with no reset time and a reset already past always wait for the person. The pause carries `resumesAt` whatever the switch says, so the card and the notification can say "Resumes at ⟨time⟩" while the switch is on. A grouped notification names the time only when every Session in it resumes within a minute of the others, and shows the earliest: one time would otherwise be wrong for some of them.
- **The loop guard.** Two automatic resumes of one Run are at least 60 seconds apart, so a provider that keeps refusing with a reset just ahead cannot spin the Run.
- **The live switch and the deadline** (both confirmed by the maintainer, 2026-12-26). The switch applies at once to cards already open, and the Host reads it again when the reset comes, not when the pause opens: turning it off before then leaves the card waiting for the person, and turning it on before then resumes the Run at the reset. Turned on after the reset passed, it does nothing for that pause, which waits for an answer. The desktop notification's wording follows the switch at the next pause event, not at the moment it changes. While a resume is scheduled and the switch is on, the Run's deadline for answers does not end the pause, because the person's standing answer already exists, as after they choose Wait for reset. The deadline checks again every minute and applies as before once no resume is scheduled or the switch is off. The Host waits on the wall clock in 15-second steps, so a computer that slept past the reset resumes soon after it wakes. OpenWaggle must be running at the reset.
- **Waggle Runs** still fail on a usage limit, now also on a rate limit over 15 minutes, with the usage-limit card. Any error whose provider asks for a wait over 15 minutes, credits included, stops the Waggle on the turn that hit it: the later turns would be refused too.
- The answer and the `resumesAt` field joined Local Session revision 41 (`sessions:usage-limit-resume-v1`).

