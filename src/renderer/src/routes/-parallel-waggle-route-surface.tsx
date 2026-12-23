import { ParallelWaggleGroupId, ParallelWaggleMemberId } from '@shared/types/brand'
import { ParallelWaggleOverview } from '@/features/parallel-waggle'
import { SidebarPageFrame } from '@/shell'

/**
 * A group's Overview in the frame a Sidebar page opens in. The frame names the page; the group's
 * own title, which is its prompt, is the Overview's heading, so the two do not repeat it.
 */
export function ParallelWaggleRouteSurface({
  groupId,
  keepMemberId,
}: {
  readonly groupId: string
  readonly keepMemberId: string | undefined
}) {
  const id = ParallelWaggleGroupId(groupId)
  return (
    <SidebarPageFrame title="Parallel Waggle">
      <ParallelWaggleOverview
        groupId={id}
        keepMemberId={keepMemberId === undefined ? undefined : ParallelWaggleMemberId(keepMemberId)}
      />
    </SidebarPageFrame>
  )
}
