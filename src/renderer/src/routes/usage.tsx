import { createFileRoute, redirect } from '@tanstack/react-router'

/** A link from before ADR 0091 lands on the Sidebar page. */
export const Route = createFileRoute('/usage')({
  beforeLoad: () => {
    redirect({ to: '/pages/$page', params: { page: 'usage' }, replace: true, throw: true })
  },
})
