import { useState } from 'react'
import { invocationFolder } from '../../lib/action-draft-edits'
import {
  capitalized,
  FOLDER_QUESTION,
  folderLabel,
  preparationStorageCopy,
} from '../../lib/action-panel-copy'
import type { PreparationDraft } from '../../lib/action-panel-drafts'
import { FolderField } from './ActionOptionalRows'
import { ChoiceCards } from './ChoiceCards'
import { OptionalSettingRow, OptionalSettings } from './OptionalSettings'

const SETUP_TIMING_CHOICES = [
  {
    value: 'blocking' as const,
    short: 'Wait for setup',
    title: 'Wait for setup to finish',
    description: 'The agent starts after setup succeeds and receives any exported environment.',
  },
  {
    value: 'background' as const,
    short: 'Run in background',
    title: 'Start immediately in background',
    description: 'The agent starts right away while setup runs alongside it in the worktree.',
  },
] as const

export function PreparationOptionalRows(props: {
  readonly draft: PreparationDraft
  readonly sharedEdit: boolean
  readonly onChange: (draft: PreparationDraft) => void
}) {
  const [open, setOpen] = useState<'storage' | 'folder' | 'timing' | null>(null)
  const { draft, onChange } = props
  const invocation = draft.definition.invocation
  const storageCopy = preparationStorageCopy(draft.definition.phase, props.sharedEdit)
  const timingValue = draft.definition.runInBackground ? 'background' : 'blocking'
  const toggle = (key: 'storage' | 'folder' | 'timing') => ({
    open: open === key,
    onToggle: () => setOpen(open === key ? null : key),
  })
  return (
    <OptionalSettings>
      <OptionalSettingRow
        question={storageCopy.question}
        answer={storageCopy.options[draft.storage].short}
        {...toggle('storage')}
      >
        <ChoiceCards
          label={storageCopy.question}
          value={draft.storage}
          onChange={(storage) => onChange({ ...draft, storage })}
          choices={(['local', 'project'] as const).map((value) => ({
            value,
            ...storageCopy.options[value],
          }))}
        />
      </OptionalSettingRow>
      <OptionalSettingRow
        question={FOLDER_QUESTION}
        answer={capitalized(folderLabel(invocationFolder(invocation)))}
        {...toggle('folder')}
      >
        <FolderField
          invocation={invocation}
          onChange={(next) =>
            onChange({ ...draft, definition: { ...draft.definition, invocation: next } })
          }
        />
      </OptionalSettingRow>
      {draft.definition.phase === 'setup' ? (
        <OptionalSettingRow
          question="When should the agent start?"
          answer={timingValue === 'background' ? 'Run in background' : 'Wait for setup'}
          {...toggle('timing')}
        >
          <ChoiceCards
            label="When should the agent start?"
            value={timingValue}
            onChange={(value) => {
              const { runInBackground: _previous, ...rest } = draft.definition
              const nextDefinition =
                value === 'background'
                  ? { ...rest, runInBackground: true }
                  : draft.base?.runInBackground === false
                    ? { ...rest, runInBackground: false }
                    : rest
              onChange({ ...draft, definition: nextDefinition })
            }}
            choices={SETUP_TIMING_CHOICES}
          />
        </OptionalSettingRow>
      ) : null}
    </OptionalSettings>
  )
}
