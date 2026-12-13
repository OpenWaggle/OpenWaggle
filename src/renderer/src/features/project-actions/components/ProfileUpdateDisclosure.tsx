import { Button } from '@/shared/ui/Button'

/** The saved snapshot is behind the project's profile; adopting replaces it (ADR 0035). */
export function ProfileUpdateDisclosure(props: {
  readonly busy: boolean
  readonly onAdopt: () => void
}) {
  return (
    <details className="text-xs text-text-tertiary">
      <summary className="cursor-pointer">A newer profile version is available</summary>
      <p className="my-2 leading-5">
        Adopting it replaces this workspace’s setup and cleanup snapshot and clears its prepared
        environment. Setup will need to complete again.
      </p>
      <Button disabled={props.busy} onClick={props.onAdopt}>
        Adopt updated profile
      </Button>
    </details>
  )
}
