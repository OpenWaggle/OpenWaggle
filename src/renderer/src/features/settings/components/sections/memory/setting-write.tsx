import { useState } from 'react'
import { createRendererLogger } from '@/shared/lib/logger'

const logger = createRendererLogger('settings/memory')

/**
 * Saves one Memory setting. The store keeps the previous value when the write fails, so the
 * failure is shown and logged, and trying again works.
 */
export function useSettingWrite() {
  const [error, setError] = useState<string | null>(null)
  const write = (save: () => Promise<void>, after?: () => unknown) => {
    setError(null)
    void save()
      .then(after)
      .catch((cause: unknown) => {
        logger.warn('A Memory setting could not be saved', { error: String(cause) })
        setError('The setting could not be saved. Try again.')
      })
  }
  return { error, write, setError }
}

export function SettingError({ error }: { readonly error: string | null }) {
  if (!error) return null
  return (
    <p role="alert" className="border-t border-border px-5 py-2 text-xs text-error-text">
      {error}
    </p>
  )
}
