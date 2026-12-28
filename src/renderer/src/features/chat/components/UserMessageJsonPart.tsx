import type { ReactNode } from 'react'
import { splitUserMessageJson } from '@/shared/lib/structured-json'
import type { UserMessagePreviewHost } from '../lib/user-message-preview-host-types'
import { UserMessageJsonCard } from './UserMessageJsonCard'

/**
 * Lazy-loaded user-message part renderer for prompts ending in `}` or `]`. Parses the full
 * JSON container only inside the lazy chunk and falls back to plain prose on non-JSON endings.
 */
export function UserMessageJsonPart({
  content,
  host,
  renderProse,
}: {
  readonly content: string
  readonly host: UserMessagePreviewHost
  readonly renderProse: (text: string) => ReactNode
}) {
  const splitJson = splitUserMessageJson(content)
  if (!splitJson) {
    return renderProse(content)
  }

  return (
    <div className="flex min-w-0 flex-col gap-2">
      {splitJson.preamble ? renderProse(splitJson.preamble) : null}
      <UserMessageJsonCard
        value={splitJson.parsed}
        serialized={splitJson.serialized}
        summary={splitJson.summary}
        host={host}
      />
    </div>
  )
}
