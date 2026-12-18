import { useMemoryActivity } from './use-memory-notes'

const COUNTS = [
  ['saved', 'saved'],
  ['undone', 'undone in the chat'],
  ['deleted', 'deleted'],
  ['edited', 'edited'],
] as const

/** The local counts of the last 30 days (#622 decision 18); nothing leaves this computer. */
export function MemoryActivityLine() {
  const activity = useMemoryActivity()
  const counts = activity.data
  if (!counts) return null
  return (
    <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-text-tertiary">
      <span>On this computer, last {String(counts.days)} days:</span>
      {COUNTS.map(([key, label]) => (
        <span key={key}>
          <span className="font-semibold text-text-primary tabular-nums">
            {String(counts[key])}
          </span>{' '}
          {label}
        </span>
      ))}
    </p>
  )
}
