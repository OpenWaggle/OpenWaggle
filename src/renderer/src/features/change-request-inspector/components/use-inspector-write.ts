import { type DetailWrite, useDetailWrite } from '@/features/change-request-detail/hooks'

/**
 * The inspector's writes to its request, through the Pull requests page's write (the desktop app
 * confirms a close or a branch deletion, starting on Cancel). The inspector's state, Merge and
 * verdict come from its own panel read, so a write that changed the request reads it again.
 */
export function useInspectorWrite(url: string, readPanelAgain: () => unknown) {
  const write = useDetailWrite(url)
  const inspectorWrite: DetailWrite = {
    ...write,
    run: async (next) => {
      const result = await write.run(next)
      if (result?.status === 'done' || result?.status === 'head-moved') readPanelAgain()
      return result
    },
  }
  return inspectorWrite
}
