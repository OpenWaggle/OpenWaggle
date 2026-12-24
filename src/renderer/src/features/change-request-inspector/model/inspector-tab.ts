/** The inspector's tabs, in their order. */
export const INSPECTOR_TABS = ['overview', 'checks', 'conversation'] as const
export type InspectorTab = (typeof INSPECTOR_TABS)[number]
