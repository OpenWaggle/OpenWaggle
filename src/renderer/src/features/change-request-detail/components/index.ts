/*
 * The detail's parts the Change request inspector shares (issue #702, stories 30 and 31): the
 * lifecycle menu's items. Only lazy chunks import this index; the Pull requests page loads the
 * detail from the feature's root (`../index.ts`).
 */
export { hasLifecycleItems, LifecycleItems } from './DetailLifecycleMenu'
