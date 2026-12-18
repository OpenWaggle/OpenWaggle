import { useWorkerPool, WorkerPoolContextProvider } from '@pierre/diffs/react'
import { type ReactNode, useEffect } from 'react'
import {
  PIERRE_WORKER_POOL_OPTIONS,
  pierreRenderOptions,
} from '@/shared/lib/syntax/pierre-worker-pool'

function PierreWorkerPoolTheme({ theme }: { readonly theme: string }) {
  const workerPool = useWorkerPool()
  useEffect(() => {
    void workerPool?.setRenderOptions(pierreRenderOptions(theme))
  }, [theme, workerPool])
  return null
}

/**
 * Joins the shared Pierre worker pool with the options every surface gives it, and pushes the
 * surface's syntax theme to the mounted pool when it changes.
 */
export function PierreWorkerPool({
  theme,
  langs,
  children,
}: {
  readonly theme: string
  readonly langs?: readonly string[]
  readonly children: ReactNode
}) {
  return (
    <WorkerPoolContextProvider
      poolOptions={PIERRE_WORKER_POOL_OPTIONS}
      highlighterOptions={{
        ...(langs ? { langs: [...langs] } : {}),
        ...pierreRenderOptions(theme),
      }}
    >
      <PierreWorkerPoolTheme theme={theme} />
      {children}
    </WorkerPoolContextProvider>
  )
}
