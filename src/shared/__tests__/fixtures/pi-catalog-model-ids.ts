/**
 * Model ids from the Pi build in the lockfile, for the renderer's onboarding fixtures.
 * `pi-default-models.unit.test.ts` checks them against Pi's catalog, so a Pi upgrade that
 * renames a model fails there instead of leaving the renderer tests on made-up ids.
 */
/** Pi 1.7.0's Anthropic catalog, whose default is claude-opus-5-5. */
export const PI_ANTHROPIC_MODEL_IDS = [
  'claude-fable-5',
  'claude-fable-5-1',
  'claude-fable-5-2',
  'claude-haiku-4-5',
  'claude-haiku-4-5-20251001',
  'claude-haiku-5-5',
  'claude-opus-4-5',
  'claude-opus-4-5-20251101',
  'claude-opus-4-6',
  'claude-opus-4-7',
  'claude-opus-4-8',
  'claude-opus-5',
  'claude-opus-5-5',
  'claude-sonnet-4-5',
  'claude-sonnet-4-5-20250929',
  'claude-sonnet-4-6',
  'claude-sonnet-5',
  'claude-sonnet-5-5',
]

/** Pi 1.7.0's xAI catalog: four models, so all of them start on. */
export const PI_XAI_MODEL_IDS = ['grok-4.3', 'grok-4.5', 'grok-4.6', 'grok-4.7']
