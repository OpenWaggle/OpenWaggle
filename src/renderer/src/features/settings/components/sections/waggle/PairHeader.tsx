import type { WagglePreset } from '@shared/types/waggle'
import { Copy, Lock, Trash2 } from 'lucide-react'
import { Button } from '@/shared/ui/Button'
import { TextInput } from '@/shared/ui/TextInput'

interface PairHeaderProps {
  readonly pair: WagglePreset
  readonly onNameChange: (name: string) => void
  readonly onDescriptionChange: (description: string) => void
  readonly onDuplicate: () => void
  readonly onDelete: () => void
}

/**
 * The selected Pair's title and description, edited in place, with Duplicate and (for a custom
 * Pair only) Delete. A built-in Pair is read-only, and says so with the way out.
 */
export function PairHeader({
  pair,
  onNameChange,
  onDescriptionChange,
  onDuplicate,
  onDelete,
}: PairHeaderProps) {
  return (
    <>
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <TextInput
            variant="transparent"
            aria-label="Pair name"
            value={pair.name}
            disabled={pair.isBuiltIn}
            onChange={(event) => onNameChange(event.target.value)}
            className="-ml-2 h-8 px-2 text-base font-semibold hover:border-border-light focus:bg-bg disabled:cursor-default"
          />
          <TextInput
            variant="transparent"
            aria-label="Description"
            placeholder="Add a description"
            value={pair.description}
            disabled={pair.isBuiltIn}
            onChange={(event) => onDescriptionChange(event.target.value)}
            className="-ml-2 h-7 px-2 text-xs text-text-tertiary hover:border-border-light focus:bg-bg disabled:cursor-default"
          />
        </div>
        <div className="flex shrink-0 gap-1">
          <Button variant="ghost" leftIcon={<Copy className="size-3.5" />} onClick={onDuplicate}>
            Duplicate
          </Button>
          {pair.isBuiltIn ? null : (
            <Button
              variant="ghost"
              leftIcon={<Trash2 className="size-3.5" />}
              onClick={onDelete}
              className="text-error-text hover:text-error-text"
            >
              Delete
            </Button>
          )}
        </div>
      </div>
      {pair.isBuiltIn ? (
        <div className="flex items-center gap-2.5 rounded-lg border border-border-light bg-bg px-3.5 py-2.5 text-xs text-text-tertiary">
          <Lock className="size-3.5 shrink-0" />
          <span className="flex-1">
            Built-in pairs ship with OpenWaggle and can't be changed. Duplicate one to make it
            yours.
          </span>
          <Button variant="secondary" onClick={onDuplicate}>
            Duplicate to edit
          </Button>
        </div>
      ) : null}
    </>
  )
}
