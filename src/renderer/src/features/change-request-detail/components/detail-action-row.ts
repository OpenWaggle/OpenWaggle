import type { ChangeRequestPageDetail } from '@shared/types/change-request-page'
import type { ActionRow } from '../model/action-fold'
import { hasLifecycleItems } from './DetailLifecycleMenu'
import { mergeLabels } from './DetailMerge'
import { isClosed } from './detail-work-on-words'
import type { WorkOn } from './DetailWorkOn'

/** The header's action row as the fold reads it: which buttons it has, by what they say. */
export function actionRowOf(page: ChangeRequestPageDetail, work: WorkOn, site: string) {
  const open = !isClosed(page)
  const linked = work.session !== null
  const row: ActionRow = {
    lead: linked ? 'Open Session' : open ? 'Work on this' : null,
    linked: linked
      ? [...(work.onBranch ? ['Open in Changes'] : []), ...(open ? ['Work on this'] : [])]
      : [],
    watch: linked,
    merge: mergeLabels(page),
    host: site,
    menu: hasLifecycleItems(page),
  }
  return row
}
