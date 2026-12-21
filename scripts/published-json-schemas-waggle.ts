import { SchemaCheck } from '@shared/schema'
import { wagglePresetSchema } from '@shared/schemas/waggle'
import { Schema } from 'effect'
import {
  type JsonSchemaOverlay,
  jsonSchemaFromEffect,
  publishedSchemaRoot,
} from './published-json-schemas-effect'

const PRESET = '/properties/wagglePresets/items'
const AGENT_SLOT_DESCRIPTIONS = {
  label: { description: 'Name shown on the agent’s turns.' },
  model: {
    // `$inherit`, or `provider/model` with no space at either end and text on both sides of `/`.
    pattern: '^(?:\\$inherit|(?=\\S)(?![\\s\\S]*\\s$)[^/]+/[\\s\\S]+)$',
    description: '$inherit for the session model, or a provider/model id.',
  },
  roleDescription: { description: 'The agent’s role, given to it as instructions.' },
  color: { description: 'Color of the agent’s turns.' },
}

function agentSlotOverlay(index: number) {
  const slot = `${PRESET}/properties/config/properties/agents/prefixItems/${String(index)}`
  return Object.fromEntries(
    Object.entries(AGENT_SLOT_DESCRIPTIONS).map(([field, patch]) => [
      `${slot}/properties/${field}`,
      patch,
    ]),
  )
}

/** The file around the presets, as `@openwaggle/pi-waggle` reads and writes it. */
function wagglePresetsFileSchema() {
  return Schema.Struct({
    wagglePresets: Schema.optionalKey(Schema.Array(wagglePresetSchema)),
    hiddenBuiltInPresetIds: Schema.optionalKey(
      Schema.Array(Schema.String.pipe(Schema.check(SchemaCheck.minLength(1)))),
    ),
  })
}

const WAGGLE_OVERLAY: JsonSchemaOverlay = {
  '/properties/wagglePresets': {
    description:
      'Saved presets. A preset with the id of a built-in one, or of one in the user file, replaces it. Presets that do not match this schema are skipped.',
  },
  [`${PRESET}/properties/id`]: { description: 'Stable identifier.' },
  [`${PRESET}/properties/name`]: {
    description: 'Name shown in the / menu and on the Waggle Mode page.',
  },
  [`${PRESET}/properties/description`]: { description: 'What the preset is for.' },
  [`${PRESET}/properties/config/properties/mode`]: {
    description: 'How the agents work. Only sequential turns exist.',
  },
  [`${PRESET}/properties/config/properties/agents`]: {
    description: 'Agent A and Agent B, in turn order.',
  },
  ...agentSlotOverlay(0),
  ...agentSlotOverlay(1),
  [`${PRESET}/properties/config/properties/stop`]: {
    description:
      'When the Waggle ends. The second form, primary and maxTurnsSafety, is what older versions saved; it still loads, as stopEarlyOnAgreement and maxTurns.',
  },
  [`${PRESET}/properties/config/properties/stop/anyOf/0/properties/stopEarlyOnAgreement`]: {
    description:
      'true: stop before the turn limit once both agents have called waggle_agree. false: run every turn.',
  },
  [`${PRESET}/properties/config/properties/stop/anyOf/0/properties/maxTurns`]: {
    description: 'Turn limit, always enforced. The Waggle Mode page offers 2 to 20.',
  },
  [`${PRESET}/properties/config/properties/stop/anyOf/1/properties/primary`]: {
    description:
      'Legacy. consensus loads as stopEarlyOnAgreement: true, user-stop as stopEarlyOnAgreement: false.',
  },
  [`${PRESET}/properties/config/properties/stop/anyOf/1/properties/maxTurnsSafety`]: {
    description: 'Legacy turn limit. It loads as maxTurns, limited to 2 to 20.',
  },
  [`${PRESET}/properties/isBuiltIn`]: {
    description: 'false for your presets. OpenWaggle saves every preset with false.',
  },
  [`${PRESET}/properties/createdAt`]: {
    minimum: 0,
    description: 'Creation time, in milliseconds since 1970.',
  },
  [`${PRESET}/properties/updatedAt`]: {
    minimum: 0,
    description: 'Last change, in milliseconds since 1970.',
  },
  '/properties/hiddenBuiltInPresetIds': { description: 'Ids of built-in presets to hide.' },
}

export const WAGGLE_PRESETS_SCHEMA_FILE = 'waggle-presets.schema.json'

/** The Waggle presets file, from the schema the app keeps each preset with. */
export function wagglePresetsJsonSchema() {
  return publishedSchemaRoot(
    {
      fileName: WAGGLE_PRESETS_SCHEMA_FILE,
      title: 'OpenWaggle Waggle presets',
      description:
        'Waggle presets in <project>/.pi/waggle-presets.json or ~/.pi/agent/waggle-presets.json. The Waggle Mode page writes this file.',
    },
    jsonSchemaFromEffect(wagglePresetsFileSchema(), WAGGLE_OVERLAY),
  )
}
