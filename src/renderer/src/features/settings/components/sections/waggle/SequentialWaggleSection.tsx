import type { ProviderInfo } from '@shared/types/llm'
import type { Settings } from '@shared/types/settings'
import type { WaggleAgentSlot } from '@shared/types/waggle'
import { ArrowLeftRight, Repeat } from 'lucide-react'
import { withAgent, withStop } from '../../../lib/waggle-pairs'
import { useWagglePairs } from '../../../hooks/useWagglePairs'
import { AgentCard } from './AgentCard'
import { PairCards } from './PairCards'
import { PairHeader } from './PairHeader'
import { TurnsPanel } from './TurnsPanel'
import { WaggleModeSection, WagglePanel, WaggleSubheading } from './waggle-page-primitives'

/**
 * Sequential Waggle on the Waggle Mode page: the Pairs as cards, and below them the selected
 * Pair's editor. Every change is saved as it is made.
 */
export function SequentialWaggleSection({
  settings,
  providerModels,
}: {
  readonly settings: Settings
  readonly providerModels: ProviderInfo[]
}) {
  const pairs = useWagglePairs()
  const { selected } = pairs

  function editAgent(index: 0 | 1, patch: Partial<WaggleAgentSlot>, immediate: boolean) {
    pairs.edit((pair) => ({ ...pair, config: withAgent(pair.config, index, patch) }), { immediate })
  }

  return (
    <WaggleModeSection
      icon={<Repeat className="size-4 text-text-tertiary" />}
      title="Sequential Waggle"
      description="Two agents take turns in one session, each reading what the other wrote."
    >
      {pairs.error ? (
        <p
          role="alert"
          className="m-0 rounded-lg border border-error/25 bg-error/6 px-3 py-2 text-sm text-error-text"
        >
          {pairs.error}
        </p>
      ) : null}
      <PairCards
        pairs={pairs.pairs}
        selectedId={selected?.id ?? null}
        onSelect={pairs.select}
        onCreate={() => void pairs.createPair()}
      />
      {selected ? (
        <WagglePanel className="flex flex-col gap-5 p-5">
          <PairHeader
            pair={selected}
            onNameChange={(name) => pairs.edit((pair) => ({ ...pair, name }))}
            onDescriptionChange={(description) => pairs.edit((pair) => ({ ...pair, description }))}
            onDuplicate={() => void pairs.duplicateSelected()}
            onDelete={() => void pairs.deleteSelected()}
          />
          <div className="grid grid-cols-1 items-stretch gap-3 @min-[760px]/settings:grid-cols-[minmax(0,1fr)_2rem_minmax(0,1fr)] @min-[760px]/settings:gap-0">
            <AgentCard
              index={0}
              agent={selected.config.agents[0]}
              readOnly={selected.isBuiltIn}
              settings={settings}
              providerModels={providerModels}
              onChange={(patch, options) => editAgent(0, patch, options?.immediate === true)}
            />
            <div className="flex items-center justify-center text-text-muted" aria-hidden="true">
              <ArrowLeftRight className="size-4" />
            </div>
            <AgentCard
              index={1}
              agent={selected.config.agents[1]}
              readOnly={selected.isBuiltIn}
              settings={settings}
              providerModels={providerModels}
              onChange={(patch, options) => editAgent(1, patch, options?.immediate === true)}
            />
          </div>
          <div>
            <WaggleSubheading>Turns</WaggleSubheading>
            <TurnsPanel
              config={selected.config}
              readOnly={selected.isBuiltIn}
              onMaxTurnsChange={(maxTurns) =>
                pairs.edit((pair) => ({ ...pair, config: withStop(pair.config, { maxTurns }) }), {
                  immediate: true,
                })
              }
              onStopEarlyChange={(stopEarlyOnAgreement) =>
                pairs.edit(
                  (pair) => ({
                    ...pair,
                    config: withStop(pair.config, { stopEarlyOnAgreement }),
                  }),
                  { immediate: true },
                )
              }
            />
          </div>
        </WagglePanel>
      ) : null}
    </WaggleModeSection>
  )
}
