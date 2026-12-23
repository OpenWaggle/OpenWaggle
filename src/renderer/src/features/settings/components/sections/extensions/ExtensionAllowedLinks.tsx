import { noteLinkAllowKey } from '@shared/domain/note-link-allow-key'
import type { ExtensionInstallScope } from '@shared/types/extension-install'
import { useState } from 'react'
import { usePreferencesStore } from '@/features/settings/state/preferences-store'
import { applyChangedSettings } from '@/features/settings/state/settings-change-sync'
import { api } from '@/shared/lib/ipc'
import { ipcFailureMessage } from '@/shared/lib/ipc-error-message'
import { Button } from '@/shared/ui/Button'

const NONE: readonly string[] = []

/**
 * The note link schemes the person allowed this extension to open in other apps (Q53), each with
 * Take back. Shown only once something was allowed; the next link with that scheme asks again.
 */
export function ExtensionAllowedLinks(props: {
  readonly extensionId: string
  readonly extensionName: string
  /** The package's scope: a project's package and a global one of the same ID have their own. */
  readonly scope: ExtensionInstallScope
}) {
  const allowKey = noteLinkAllowKey(props.extensionId, props.scope)
  const allowed = usePreferencesStore(
    (state) => state.settings.extensionOpenUrlSchemesAllowed[allowKey] ?? NONE,
  )
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  if (allowed.length === 0) return null

  async function takeBack(scheme: string) {
    setBusy(true)
    setMessage(null)
    try {
      // Only the Session Host writes the Allows, so this asks it, then reads what it kept. The
      // call lives here, in the lazy Settings page, not in the store the first screen loads.
      await api.revokeMemoryNoteLinkScheme({
        extensionId: props.extensionId,
        scope: props.scope,
        scheme,
      })
      await applyChangedSettings()
    } catch (cause) {
      setMessage(ipcFailureMessage(cause, 'Your answer could not be taken back.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section
      aria-label={`Links ${props.extensionName} may open`}
      className="rounded-lg border border-border bg-bg-secondary/40 p-3"
    >
      <h4 className="text-xs font-semibold text-text-secondary">Links you allowed</h4>
      <p className="mt-1 text-xs text-text-muted">
        Its Memory notes open these links in other apps without asking. Take one back to be asked
        again.
      </p>
      <ul className="mt-2 space-y-1.5">
        {allowed.map((scheme) => (
          <li key={scheme} className="flex items-center gap-2">
            <span className="font-mono text-xs text-text-secondary">{scheme}:</span>
            <Button
              size="xs"
              disabled={busy}
              aria-label={`Take back ${scheme}: links`}
              onClick={() => void takeBack(scheme)}
            >
              Take back
            </Button>
          </li>
        ))}
      </ul>
      {message === null ? null : (
        <p role="alert" className="mt-2 text-xs text-error-text">
          {message}
        </p>
      )}
    </section>
  )
}
