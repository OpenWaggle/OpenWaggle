import { ExternalLink } from 'lucide-react'
import { Button } from '@/shared/ui/Button'
import { useOpenProviderLink } from './inspector-links'

/** Opens a change request wherever the user's web links open (`browserLinkTarget`). */
export function ChangeRequestWebsiteButton({
  ownerKey,
  url,
  label,
  fullWidth = false,
}: {
  readonly ownerKey: string
  readonly url: string
  readonly label: string
  readonly fullWidth?: boolean
}) {
  const open = useOpenProviderLink(ownerKey)
  return (
    <Button
      fullWidth={fullWidth}
      variant="secondary"
      onClick={() => open(url)}
      leftIcon={<ExternalLink className="size-3.5" aria-hidden="true" />}
    >
      {label}
    </Button>
  )
}
