import type { ExtensionPackageSummary } from '@shared/types/extensions'
import { Button } from '@/shared/ui/Button'
import { packageTitle } from './extension-package-card-model'

export function RemoveAction({
  extensionPackage,
  busy,
  onRemove,
}: {
  readonly extensionPackage: ExtensionPackageSummary
  readonly busy: boolean
  readonly onRemove: () => void
}) {
  return (
    <Button
      size="xs"
      variant="danger"
      disabled={busy}
      onClick={onRemove}
      aria-label={`Remove ${packageTitle(extensionPackage)}`}
      title="Remove the extension's files and stop it."
    >
      {busy ? 'Saving…' : 'Remove'}
    </Button>
  )
}
