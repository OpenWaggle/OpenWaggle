import { use } from 'react'
import { Checkbox } from '@/shared/ui/Checkbox'
import { CodeReviewContext } from './use-code-review'

/**
 * The file's Viewed box (story 42), where the host keeps Viewed marks. It changes at once; a
 * refused or failed change rolls back and says why beside it.
 */
export function ChangeRequestViewedBox({ path }: { readonly path: string }) {
  const viewed = use(CodeReviewContext)?.viewed
  if (viewed === undefined || !viewed.available) return null
  const error = viewed.errorOf(path)
  return (
    <span className="flex min-w-0 shrink items-center gap-2">
      {error === null ? null : (
        <span
          role="alert"
          title={error}
          className="min-w-0 max-w-48 truncate text-xs text-error-text"
        >
          {error}
        </span>
      )}
      <Checkbox
        label="Viewed"
        checked={viewed.viewed(path) === true}
        labelClassName="shrink-0 gap-1.5 text-xs"
        onChange={(event) => viewed.toggle(path, event.target.checked)}
      />
    </span>
  )
}
