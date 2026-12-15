import type { MemoryNotesScope } from '@shared/types/memory-notes-page'
import { projectName } from '@/shared/lib/format'
import { Select } from '@/shared/ui/Select'
import { scopeFromValue, scopeValue } from './memory-notes-format'

/** Which notes the page shows: Personal notes, or a known project's notes. */
export function MemoryScopePicker(props: {
  readonly scope: MemoryNotesScope
  readonly projects: readonly string[]
  readonly displayNames: Readonly<Record<string, string>>
  readonly onChange: (scope: MemoryNotesScope) => void
}) {
  const label = (projectPath: string) =>
    props.displayNames[projectPath]?.trim() || projectName(projectPath)
  return (
    <Select
      aria-label="Notes to show"
      className="max-w-72"
      value={scopeValue(props.scope)}
      onChange={(event) => props.onChange(scopeFromValue(event.target.value))}
    >
      <option value={scopeValue({ kind: 'personal' })}>Personal notes</option>
      {props.projects.map((projectPath) => (
        <option key={projectPath} value={scopeValue({ kind: 'project', projectPath })}>
          Project · {label(projectPath)}
        </option>
      ))}
    </Select>
  )
}
