/**
 * The first-run chunk: the dialog, and the rule that turns on a connected provider's starting
 * models. One dynamic entry for both, so the rule costs no file of its own; the first load
 * imports it only when the rule may have work (hooks/useAutomaticModels.ts) or the dialog opens.
 */
export { applyAutomaticModels } from '../lib/automatic-models'
export { FirstRunDialog } from './FirstRunDialog'
