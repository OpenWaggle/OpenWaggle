import { createFileRoute, redirect } from '@tanstack/react-router'

/** A link from before ADR 0093 lands on the Sidebar page. */
export const Route = createFileRoute('/skills')({
  beforeLoad: () => {
    redirect({ to: '/pages/$page', params: { page: 'skills' }, replace: true, throw: true })
  },
})
