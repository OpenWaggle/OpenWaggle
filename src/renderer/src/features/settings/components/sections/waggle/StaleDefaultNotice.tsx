import { projectName } from '@/shared/lib/format'
import { Button } from '@/shared/ui/Button'
import type { useDefaultLineups } from '../../../hooks/useDefaultLineups'

type DefaultLineups = ReturnType<typeof useDefaultLineups>

function StaleLine({ text, onClear }: { readonly text: string; readonly onClear: () => void }) {
  return (
    <p className="flex flex-wrap items-center gap-2 text-xs text-text-muted">
      {text}
      <Button variant="link" size="none" onClick={onClear}>
        Clear
      </Button>
    </p>
  )
}

/**
 * A stored default that names no lineup the page lists, as after a lineup was deleted somewhere
 * else or a file was edited by hand. It applies to nothing, so a run uses the next default, and the
 * page offers to take it away. Nothing shows while the defaults are fine.
 */
export function StaleDefaultNotice({ defaults }: { readonly defaults: DefaultLineups }) {
  const { projectPath } = defaults
  return (
    <>
      {defaults.ownIsStale ? (
        <StaleLine
          text="Your default lineup is not saved any more."
          onClear={() => void defaults.choose('own', null)}
        />
      ) : null}
      {defaults.projectIsStale && projectPath !== null ? (
        <StaleLine
          text={`The default lineup for ${projectName(projectPath)} is not saved any more.`}
          onClear={() => void defaults.choose('project', null)}
        />
      ) : null}
    </>
  )
}
