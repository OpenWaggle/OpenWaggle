import { Loader2 } from 'lucide-react'
import { type KeyboardEvent, useId } from 'react'
import { TextInput } from '@/shared/ui/TextInput'

interface BranchPickerSearchProps {
  readonly query: string
  readonly isBranchActionRunning: boolean
  readonly onQueryChange: (query: string) => void
  readonly listId?: string
  readonly activeOptionId?: string
  readonly onKeyDown?: (event: KeyboardEvent<HTMLInputElement>) => void
  readonly placeholder?: string
}

export function BranchPickerSearch({
  query,
  isBranchActionRunning,
  onQueryChange,
  listId,
  activeOptionId,
  onKeyDown,
  placeholder = 'Search branches',
}: BranchPickerSearchProps) {
  const fallbackListId = useId()
  return (
    <div className="mb-1.5 flex items-center gap-1.5 px-1">
      <TextInput
        aria-label="Search branches"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={true}
        aria-controls={listId ?? fallbackListId}
        {...(activeOptionId ? { 'aria-activedescendant': activeOptionId } : {})}
        value={query}
        onChange={(event) => onQueryChange(event.target.value)}
        onKeyDown={onKeyDown}
        placeholder={placeholder}
        inputSize="sm"
        className="flex-1 border-border-light bg-bg px-2 text-xs"
      />
      {isBranchActionRunning ? <Loader2 className="size-3.5 animate-spin text-accent" /> : null}
    </div>
  )
}
