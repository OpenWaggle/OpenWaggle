import { DEFAULT_SETTINGS } from '@shared/types/settings'
import { SupportedModelId, WagglePresetId } from '@shared/types/brand'
import { generateDisplayName } from '@shared/types/llm'
import { WAGGLE_INHERIT_MODEL } from '@shared/types/waggle'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { WaggleAgentSlotCard } from '../sections/WaggleAgentSlotCard'
import { WagglePresetsPanel } from '../sections/WagglePresetsPanel'
import { createPreset, PROVIDER_MODELS } from './WaggleSection.test-utils'

vi.mock('@/features/providers/components', () => ({ ModelSelector: () => null }))

/* QA round 2: the Waggle Mode page had icon-only controls with no accessible name. */
describe('The Waggle Mode page icon-only buttons', () => {
  it('names the preset its delete button deletes, without selecting the preset', () => {
    const onDeletePreset = vi.fn(async () => {})
    const onLoadPreset = vi.fn()
    render(
      <WagglePresetsPanel
        presets={[createPreset()]}
        activePresetId={null}
        isModified={false}
        onLoadPreset={onLoadPreset}
        onDeletePreset={onDeletePreset}
        onSaveEdits={async () => {}}
        onNewCustom={async () => {}}
      />,
    )

    const remove = screen.getByRole('button', { name: 'Delete Review Pair' })
    expect(remove).toHaveAttribute('title', 'Delete Review Pair')
    fireEvent.click(remove)

    expect(onDeletePreset).toHaveBeenCalledWith('preset-1')
    expect(onLoadPreset).not.toHaveBeenCalled()
  })

  it('names each color swatch and marks the chosen one', () => {
    const dispatchForm = vi.fn()
    const agent = createPreset().config.agents[0]
    render(
      <WaggleAgentSlotCard
        index={0}
        agent={agent}
        dispatchForm={dispatchForm}
        dotLabel="A"
        settings={DEFAULT_SETTINGS}
        providerModels={PROVIDER_MODELS}
      />,
    )

    expect(screen.getByRole('button', { name: 'Agent A color: blue' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    fireEvent.click(screen.getByRole('button', { name: 'Agent A color: amber' }))
    expect(dispatchForm).toHaveBeenCalledWith({ type: 'set-agent-color', index: 0, color: 'amber' })
  })

  /* QA round 4: the chosen preset was shown only by its border, so a screen reader could not tell. */
  it('marks the chosen preset card as pressed and the others as not', () => {
    const second = createPreset({ id: WagglePresetId('preset-2'), name: 'Pair Two' })
    render(
      <WagglePresetsPanel
        presets={[createPreset(), second]}
        activePresetId="preset-2"
        isModified={false}
        onLoadPreset={vi.fn()}
        onDeletePreset={async () => {}}
        onSaveEdits={async () => {}}
        onNewCustom={async () => {}}
      />,
    )

    expect(screen.getByRole('button', { name: /^Pair Two/u, pressed: true })).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: /^Review Pair/u, pressed: false }),
    ).toBeInTheDocument()
  })

  /* QA round 5: a preset whose agents use the Session's model read "$inherit vs $inherit". */
  it('names the model an inheriting agent uses, as the preset editor does', () => {
    const preset = createPreset()
    const inheriting = createPreset({
      config: {
        ...preset.config,
        agents: [
          { ...preset.config.agents[0], model: WAGGLE_INHERIT_MODEL },
          { ...preset.config.agents[1], model: WAGGLE_INHERIT_MODEL },
        ],
      },
    })
    render(
      <WagglePresetsPanel
        presets={[inheriting]}
        activePresetId={null}
        inheritedModel={SupportedModelId('anthropic/claude-sonnet-4-5')}
        isModified={false}
        onLoadPreset={vi.fn()}
        onDeletePreset={async () => {}}
        onSaveEdits={async () => {}}
        onNewCustom={async () => {}}
      />,
    )

    const card = screen.getByRole('button', { name: /^Review Pair/u })
    expect(card).not.toHaveTextContent(WAGGLE_INHERIT_MODEL)
    const name = generateDisplayName(SupportedModelId('anthropic/claude-sonnet-4-5'))
    expect(card).toHaveTextContent(`${name}vs${name}`)
  })
})
