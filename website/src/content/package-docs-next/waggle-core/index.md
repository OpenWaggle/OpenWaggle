---
title: "@openwaggle/waggle-core"
description: "Runtime-neutral Waggle policy, prompts, state, presets, agreement tracking, consensus, and turn orchestration primitives."
order: 4
section: "Packages"
kind: "guide"
---

`@openwaggle/waggle-core` contains the reusable Waggle policy layer.

Use it when you need Waggle configuration, built-in presets, prompt construction, state parsing, agreement tracking, consensus checks, metadata helpers, or turn decisions without depending on Pi or the OpenWaggle desktop app.

<package-install packages="@openwaggle/waggle-core"></package-install>

## Main imports

```ts
import {
  BUILT_IN_WAGGLE_PRESETS,
  WAGGLE_INHERIT_MODEL,
  buildWaggleTurnPrompt,
  createWaggleAgreementState,
  decideNextWaggleTurn,
  getWaggleTurn,
  parseWaggleConfig,
  recordWaggleAgreementTurn,
} from '@openwaggle/waggle-core'
import type { WaggleConfig } from '@openwaggle/waggle-core'
```

Supported public subpaths include:

| Subpath | Use it for |
|---------|------------|
| `@openwaggle/waggle-core` | Primary config, agreement, prompt, preset, state, consensus, event, and turn-policy exports. |
| `@openwaggle/waggle-core/config` | Waggle config types, constants, legacy stop-config migration, and parsing helpers. |
| `@openwaggle/waggle-core/presets` | Built-in presets and preset merge helpers. |
| `@openwaggle/waggle-core/prompts` | Prompt construction helpers. |
| `@openwaggle/waggle-core/state` | Run state that records the current and completed turns. |
| `@openwaggle/waggle-core/turn-policy` | Turn ownership and next-turn decisions. |
| `@openwaggle/waggle-core/consensus` | Fallback text consensus helpers. |
| `@openwaggle/waggle-core/events` | Runtime-neutral event metadata helpers. |

## Configure two agents

Sequential Waggle models two collaborating agents taking turns.

```ts
import { WAGGLE_INHERIT_MODEL } from '@openwaggle/waggle-core'
import type { WaggleConfig } from '@openwaggle/waggle-core'

const config = {
  mode: 'sequential',
  agents: [
    {
      label: 'Architect',
      model: WAGGLE_INHERIT_MODEL,
      roleDescription: 'Review architecture and identify structural tradeoffs.',
      color: 'blue',
    },
    {
      label: 'Reviewer',
      model: WAGGLE_INHERIT_MODEL,
      roleDescription: 'Check correctness, tests, security, and edge cases.',
      color: 'amber',
    },
  ],
  stop: {
    stopEarlyOnAgreement: true,
    maxTurns: 8,
  },
} satisfies WaggleConfig
```

Use provider-qualified model ids such as `openai/gpt-5.5` when the host runtime should switch models per agent. Use `WAGGLE_INHERIT_MODEL` when the host runtime should keep the current model.

## Validate external config

```ts
import { parseWaggleConfig } from '@openwaggle/waggle-core'

const parsed = parseWaggleConfig(JSON.parse(configJson))

if (!parsed.success) {
  throw new Error(parsed.issues.join('\n'))
}

const config = parsed.value
```

`parseWaggleConfig` accepts a `stop.maxTurns` whole number from 2 to 20 and a boolean `stop.stopEarlyOnAgreement`. It also migrates legacy 0.2 stop configs (`{ primary: 'consensus' | 'user-stop', maxTurnsSafety }`) on read through `migrateLegacyWaggleStopConfig`.

## Decide turns and track agreement

```ts
import {
  buildWaggleTurnPrompt,
  createWaggleAgreementState,
  decideNextWaggleTurn,
  getWaggleTurn,
  recordWaggleAgreementTurn,
} from '@openwaggle/waggle-core'
import type { WaggleConfig } from '@openwaggle/waggle-core'

export function nextPrompt(
  config: WaggleConfig,
  userPrompt: string,
  turnNumber: number,
  state = createWaggleAgreementState(),
  calledAgree = false,
) {
  const turn = getWaggleTurn(config, turnNumber)
  const prompt = buildWaggleTurnPrompt({ config, userPrompt, turnNumber })
  const agreement = recordWaggleAgreementTurn(state, {
    turnNumber,
    calledAgree,
    madeChanges: false,
  })
  const next = decideNextWaggleTurn(config, {
    turnNumber,
    agreementReached: agreement.reached,
  })

  return {
    turn,
    prompt,
    agreementState: agreement.state,
    nextTurn: next.continue ? next.nextTurn : undefined,
  }
}
```

`recordWaggleAgreementTurn` tracks each agent's latest `waggle_agree` call. A turn that writes to the project withdraws the other agent's agreement, and a turn that skips `waggle_agree` withdraws both agreements. Once both agreements stand, `agreement.reached` is `true`.

`decideNextWaggleTurn` stops when `agreementReached` is `true` while `stop.stopEarlyOnAgreement` is on, when a terminal error is reported, or when `stop.maxTurns` would be exceeded.

To keep a record of the run, `startWaggleRun` from `@openwaggle/waggle-core/state` creates the run state, and `completeWaggleTurn` records each finished turn and applies the same stop rules.

## Runtime boundary

`@openwaggle/waggle-core` is runtime-neutral. It should not import Pi, Electron, OpenWaggle renderer stores, app services, or Node-specific APIs. Use [`@openwaggle/pi-waggle`](/docs/packages/pi-waggle) when you want Pi commands, Pi renderers, Pi mode state, or Pi session integration.

## Compatibility

| Requirement | Supported line |
|-------------|----------------|
| Node.js | 22.19 and newer |
| Runtime | Browser-safe or server-side JavaScript |
| Module format | ESM and CommonJS |
| Waggle documentation | 0.3 |

## Reference and support

- [Complete API reference](./api-reference)
- [npm package](https://www.npmjs.com/package/@openwaggle/waggle-core)
- [Package changelog](https://github.com/OpenWaggle/OpenWaggle/blob/main/packages/waggle-core/CHANGELOG.md)
- [Report an issue](https://github.com/OpenWaggle/OpenWaggle/issues/new)

## Troubleshooting

**External configuration does not parse.** Use `parseWaggleConfig` and surface every returned issue instead of coercing unknown input into `WaggleConfig`.

**A host needs Pi commands or renderers.** Keep core runtime-neutral and integrate through `@openwaggle/pi-waggle` or a host-specific adapter.

**Turn execution does not stop.** Always honor `stop.maxTurns`, and pass `agreementReached` from `recordWaggleAgreementTurn` (or the fallback `checkConsensus`) when `stop.stopEarlyOnAgreement` is on.

## Migrating from 0.2

Version 0.3 replaces the stop condition enum with an explicit turn limit and early-stop toggle:

- **Stop configuration.** `stop.primary` (`'consensus'` | `'user-stop'`) and `stop.maxTurnsSafety` (1 to 100) are replaced by `stop.stopEarlyOnAgreement` (boolean, default `true`) and `stop.maxTurns` (2 to 20, default `8`). `parseWaggleConfig` and `parseWagglePreset` still accept legacy 0.2 files by running `migrateLegacyWaggleStopConfig` on read.
- **Turn completion.** `WaggleTurnCompletion.consensusReached` is replaced by `agreementReached`, and the stop reason `'consensus'` is now `'agreement'`.
- **Agreement tracking.** `createWaggleAgreementState`, `recordWaggleAgreementTurn`, `WAGGLE_AGREE_TOOL_NAME`, and `WAGGLE_CHANGE_TOOL_NAMES` are new for tool-based early agreement.
- **Upgrade together.** `@openwaggle/pi-waggle` 0.3 depends on `@openwaggle/waggle-core` 0.3. Upgrade both packages together so older 0.2 parsers do not skip presets written in the 0.3 stop format.
