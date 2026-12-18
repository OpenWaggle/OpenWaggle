// Components stay out of this root index: the sidebar imports it eagerly for today's spend, and
// the page loads with `lazy()` from `@/features/usage-cost/components` (renderer-load B8).
export { useTodaySpend } from './hooks/use-today-spend'
