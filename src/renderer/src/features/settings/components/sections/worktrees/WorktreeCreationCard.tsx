import { WORKSPACE_KINDS, type WorkspaceKind } from '@shared/types/git'
import {
  DEFAULT_WORKTREE_BRANCH_PREFIX,
  MAX_WORKTREE_BRANCH_CUSTOM_INSTRUCTIONS_LENGTH,
  MAX_WORKTREE_BRANCH_PREFIX_LENGTH,
  WORKTREE_BRANCH_NAMING_MODES,
  type WorktreeBranchNamingMode,
} from '@shared/types/settings'
import { useId, useState } from 'react'
import { usePreferencesStore } from '@/features/settings/state/preferences-store'
import { api } from '@/shared/lib/ipc'
import { createRendererLogger } from '@/shared/lib/logger'
import { Button } from '@/shared/ui/Button'
import { Select } from '@/shared/ui/Select'
import { TextInput } from '@/shared/ui/TextInput'
import { ToggleSwitch } from '@/shared/ui/ToggleSwitch'

const logger = createRendererLogger('settings/worktrees')

const MODE_LABELS: Record<WorkspaceKind, string> = {
  local: 'Current checkout',
  worktree: 'A new worktree',
}

const BRANCH_NAMING_LABELS: Record<WorktreeBranchNamingMode, string> = {
  prefix: 'Prefix + prompt',
  custom: 'Custom instructions',
  off: 'Off (session ID)',
}

function isWorkspaceKind(value: string): value is WorkspaceKind {
  return WORKSPACE_KINDS.some((mode) => mode === value)
}

function isBranchNamingMode(value: string): value is WorktreeBranchNamingMode {
  return WORKTREE_BRANCH_NAMING_MODES.some((mode) => mode === value)
}

function logSettingsError(action: string, error: unknown) {
  logger.warn(`Failed to change ${action}`, { error: String(error) })
}

function BranchNamingControls() {
  const namingId = useId()
  const prefixId = useId()
  const instructionsId = useId()
  const namingMode = usePreferencesStore((state) => state.settings.worktreeBranchNamingMode)
  const setNamingMode = usePreferencesStore((state) => state.setWorktreeBranchNamingMode)
  const savedPrefix = usePreferencesStore((state) => state.settings.worktreeBranchPrefix)
  const setSavedPrefix = usePreferencesStore((state) => state.setWorktreeBranchPrefix)
  const savedInstructions = usePreferencesStore(
    (state) => state.settings.worktreeBranchCustomInstructions,
  )
  const setSavedInstructions = usePreferencesStore(
    (state) => state.setWorktreeBranchCustomInstructions,
  )
  const [prefixDraft, setPrefixDraft] = useState<string | null>(null)
  const [instructionsDraft, setInstructionsDraft] = useState<string | null>(null)
  const prefixValue = prefixDraft ?? savedPrefix
  const instructionsValue = instructionsDraft ?? savedInstructions

  function commitPrefix() {
    if (prefixDraft === null) return
    const next = prefixDraft.trim() || DEFAULT_WORKTREE_BRANCH_PREFIX
    setPrefixDraft(null)
    if (next !== savedPrefix) {
      void setSavedPrefix(next).catch((error: unknown) =>
        logSettingsError('the worktree branch prefix', error),
      )
    }
  }

  function commitInstructions() {
    if (instructionsDraft === null) return
    const next = instructionsDraft.trim()
    setInstructionsDraft(null)
    if (next !== savedInstructions) {
      void setSavedInstructions(next).catch((error: unknown) =>
        logSettingsError('the worktree branch naming instructions', error),
      )
    }
  }

  return (
    <div className="space-y-3 border-t border-border pt-3">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-col gap-0.5">
          <label htmlFor={namingId} className="text-xs font-medium text-text-primary">
            Branch naming
          </label>
          <span className="text-xs text-text-tertiary">
            Generates a descriptive branch from the opening prompt while the worktree is created.
          </span>
        </div>
        <Select
          id={namingId}
          selectSize="xs"
          value={namingMode}
          onChange={(event) => {
            if (!isBranchNamingMode(event.target.value)) return
            void setNamingMode(event.target.value).catch((error: unknown) =>
              logSettingsError('the worktree branch naming mode', error),
            )
          }}
        >
          {WORKTREE_BRANCH_NAMING_MODES.map((option) => (
            <option key={option} value={option}>
              {BRANCH_NAMING_LABELS[option]}
            </option>
          ))}
        </Select>
      </div>
      {namingMode === 'prefix' ? (
        <div className="flex flex-wrap items-center justify-between gap-4">
          <label htmlFor={prefixId} className="text-xs text-text-secondary">
            Branch prefix
          </label>
          <div className="w-40 shrink-0">
            <TextInput
              id={prefixId}
              type="text"
              inputSize="sm"
              monospace
              maxLength={MAX_WORKTREE_BRANCH_PREFIX_LENGTH}
              value={prefixValue}
              onChange={(event) => setPrefixDraft(event.target.value)}
              onBlur={commitPrefix}
              onKeyDown={(event) => {
                if (event.key === 'Enter') event.currentTarget.blur()
              }}
              placeholder={DEFAULT_WORKTREE_BRANCH_PREFIX}
              className="h-7 text-xs"
            />
          </div>
        </div>
      ) : null}
      {namingMode === 'custom' ? (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={instructionsId} className="text-xs text-text-secondary">
            Custom naming instructions
          </label>
          <TextInput
            id={instructionsId}
            type="text"
            inputSize="sm"
            maxLength={MAX_WORKTREE_BRANCH_CUSTOM_INSTRUCTIONS_LENGTH}
            value={instructionsValue}
            onChange={(event) => setInstructionsDraft(event.target.value)}
            onBlur={commitInstructions}
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.currentTarget.blur()
            }}
            placeholder="e.g. Use feat/ or fix/ prefixes with a short kebab-case slug"
            className="h-8 text-xs"
          />
        </div>
      ) : null}
    </div>
  )
}

function WorktreesDirectoryRow() {
  const worktreesDirectory = usePreferencesStore((state) => state.settings.worktreesDirectory)
  const setWorktreesDirectory = usePreferencesStore((state) => state.setWorktreesDirectory)
  const [picking, setPicking] = useState(false)

  async function chooseFolder() {
    setPicking(true)
    try {
      const selected = await api.selectProjectFolder()
      if (selected) {
        await setWorktreesDirectory(selected)
      }
    } catch (error: unknown) {
      logSettingsError('the worktrees folder', error)
    } finally {
      setPicking(false)
    }
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-4 border-t border-border pt-3">
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-xs font-medium text-text-primary">Worktrees folder</span>
        <span className="truncate font-mono text-xs text-text-tertiary">
          {worktreesDirectory ?? '~/.openwaggle/worktrees'}
        </span>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {worktreesDirectory ? (
          <Button
            variant="ghost"
            size="xs"
            onClick={() => {
              void setWorktreesDirectory(null).catch((error: unknown) =>
                logSettingsError('the worktrees folder', error),
              )
            }}
          >
            Reset
          </Button>
        ) : null}
        <Button
          variant="secondary"
          size="xs"
          disabled={picking}
          onClick={() => void chooseFolder()}
        >
          Choose…
        </Button>
      </div>
    </div>
  )
}

/** Default workspace mode, remote-tip, fast checkout, branch naming, and storage folder. */
export function WorktreeCreationCard() {
  const modeId = useId()
  const mode = usePreferencesStore((state) => state.settings.defaultWorkspaceKind)
  const setMode = usePreferencesStore((state) => state.setDefaultWorkspaceKind)
  const startFromOrigin = usePreferencesStore((state) => state.settings.newWorktreesStartFromOrigin)
  const setStartFromOrigin = usePreferencesStore((state) => state.setNewWorktreesStartFromOrigin)
  const fastCheckout = usePreferencesStore((state) => state.settings.fastWorktreeCheckout)
  const setFastCheckout = usePreferencesStore((state) => state.setFastWorktreeCheckout)
  return (
    <section
      aria-label="Creation and branches"
      className="space-y-3 rounded-lg border border-border bg-bg-card px-4 py-4"
    >
      <h4 className="text-sm font-medium text-text-primary">Creation &amp; branches</h4>
      <div className="flex flex-wrap items-center justify-between gap-4 border-t border-border pt-3">
        <div className="flex flex-col gap-0.5">
          <label htmlFor={modeId} className="text-xs font-medium text-text-primary">
            New Sessions run in
          </label>
          <span className="text-xs text-text-tertiary">Default workspace mode for new drafts.</span>
        </div>
        <Select
          id={modeId}
          selectSize="xs"
          value={mode}
          onChange={(event) => {
            if (!isWorkspaceKind(event.target.value)) return
            void setMode(event.target.value).catch((error: unknown) =>
              logSettingsError('the default Workspace kind', error),
            )
          }}
        >
          {WORKSPACE_KINDS.map((option) => (
            <option key={option} value={option}>
              {MODE_LABELS[option]}
            </option>
          ))}
        </Select>
      </div>
      <div className="flex items-start justify-between gap-4 border-t border-border pt-3">
        <div className="flex flex-col gap-0.5">
          <span className="text-xs font-medium text-text-primary">
            Start new worktrees from remote by default
          </span>
          <span className="text-xs leading-5 text-text-tertiary">
            Fetches the base branch&apos;s tracked remote tip before creating the worktree. Falls
            back to the local branch when offline or when no remote branch exists.
          </span>
        </div>
        <ToggleSwitch
          label="Start new worktrees from remote by default"
          checked={startFromOrigin}
          onCheckedChange={(enabled) => {
            void setStartFromOrigin(enabled).catch((error: unknown) =>
              logSettingsError('the default worktree remote setting', error),
            )
          }}
        />
      </div>
      <div className="flex items-start justify-between gap-4 border-t border-border pt-3">
        <div className="flex flex-col gap-0.5">
          <span className="text-xs font-medium text-text-primary">Fast worktree checkout</span>
          <span className="text-xs leading-5 text-text-tertiary">
            Clones clean tracked files with copy-on-write on APFS and pre-warms a clean worktree.
            Falls back to standard Git checkout when unavailable.
          </span>
        </div>
        <ToggleSwitch
          label="Fast worktree checkout"
          checked={fastCheckout}
          onCheckedChange={(enabled) => {
            void setFastCheckout(enabled).catch((error: unknown) =>
              logSettingsError('the fast worktree checkout setting', error),
            )
          }}
        />
      </div>
      <BranchNamingControls />
      <WorktreesDirectoryRow />
    </section>
  )
}
