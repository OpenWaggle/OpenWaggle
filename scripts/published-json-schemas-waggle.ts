import { SchemaCheck } from '@shared/schema'
import { lineupSchema, parallelWaggleDefaultsSchema } from '@shared/schemas/parallel-waggle'
import { wagglePresetSchema } from '@shared/schemas/waggle'
import { Schema } from 'effect'
import {
  type JsonSchemaNode,
  type JsonSchemaOverlay,
  jsonSchemaFromEffect,
  publishedSchemaRoot,
} from './published-json-schemas-effect'
import { withSchemaKeyProperty } from './published-json-schemas-settings'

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

function agentSlotOverlay(preset: string, index: number) {
  const slot = `${preset}/properties/config/properties/agents/prefixItems/${String(index)}`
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

/**
 * The descriptions of the presets: `presets` is the property that holds them, `/properties/wagglePresets`
 * in the legacy file and `/properties/sequential/properties/presets` in `waggle.json`.
 */
function presetsOverlay(presetsPointer: string, hiddenPointer: string) {
  const PRESET = `${presetsPointer}/items`
  const overlay: JsonSchemaOverlay = {
    [presetsPointer]: {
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
    ...agentSlotOverlay(PRESET, 0),
    ...agentSlotOverlay(PRESET, 1),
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
    [hiddenPointer]: { description: 'Ids of built-in presets to hide.' },
  }
  return overlay
}

export const WAGGLE_PRESETS_SCHEMA_FILE = 'waggle-presets.schema.json'

/** The Waggle presets file, from the schema the app keeps each preset with. */
export function wagglePresetsJsonSchema() {
  return publishedSchemaRoot(
    {
      fileName: WAGGLE_PRESETS_SCHEMA_FILE,
      title: 'OpenWaggle Waggle presets',
      description:
        'The legacy Waggle presets file, <project>/.pi/waggle-presets.json or ~/.pi/agent/waggle-presets.json. OpenWaggle and pi-waggle still read it, and never write it, but only while the waggle.json in the same folder has no sequential section: pi-waggle’s first write copies its presets and hidden built-in ids into that section.',
    },
    jsonSchemaFromEffect(
      wagglePresetsFileSchema(),
      presetsOverlay('/properties/wagglePresets', '/properties/hiddenBuiltInPresetIds'),
    ),
  )
}

/** A removal record: the id of what the app removed and the `updatedAt` it had (ADR 0103). */
function removalRecordSchema() {
  return Schema.Struct({
    id: Schema.String.pipe(Schema.check(SchemaCheck.minLength(1))),
    fingerprint: Schema.Number,
  })
}

/** `waggle.json`: the Sequential presets as `@openwaggle/pi-waggle` writes them, and Parallel Waggle's. */
function waggleFileSchema() {
  return Schema.Struct({
    sequential: Schema.optionalKey(
      Schema.Struct({
        presets: Schema.optionalKey(Schema.Array(wagglePresetSchema)),
        hiddenBuiltInPresetIds: Schema.optionalKey(
          Schema.Array(Schema.String.pipe(Schema.check(SchemaCheck.minLength(1)))),
        ),
        removed: Schema.optionalKey(Schema.Array(removalRecordSchema())),
      }),
    ),
    parallel: Schema.optionalKey(
      Schema.Struct({
        lineups: Schema.optionalKey(Schema.Array(lineupSchema)),
        defaults: Schema.optionalKey(parallelWaggleDefaultsSchema),
        defaultLineup: Schema.optionalKey(
          Schema.String.pipe(Schema.check(SchemaCheck.minLength(1))),
        ),
        removedLineups: Schema.optionalKey(Schema.Array(removalRecordSchema())),
      }),
    ),
  })
}

const SEQUENTIAL = '/properties/sequential'
const PARALLEL = '/properties/parallel'
const LINEUP = `${PARALLEL}/properties/lineups/items`
const LINEUP_MODEL = `${LINEUP}/properties/models/items`
const DEFAULTS = `${PARALLEL}/properties/defaults`

const WAGGLE_FILE_OVERLAY: JsonSchemaOverlay = {
  ...presetsOverlay(
    `${SEQUENTIAL}/properties/presets`,
    `${SEQUENTIAL}/properties/hiddenBuiltInPresetIds`,
  ),
  [SEQUENTIAL]: {
    description:
      'Sequential Waggle: your pairs, which the file calls presets. pi-waggle in the pi CLI reads and writes this section of .pi/waggle.json and nothing else. While a folder’s waggle.json has no sequential section, the legacy waggle-presets.json beside it is read instead; pi-waggle’s first write copies its presets and hidden built-in ids into this section, and that file is not read after that.',
  },
  [PARALLEL]: {
    description:
      'Parallel Waggle: Lineups, the Running and fusing defaults and the default Lineup. OpenWaggle writes this section, only to .openwaggle/waggle.json. pi-waggle keeps it as it is.',
  },
  [`${PARALLEL}/properties/lineups`]: {
    description:
      'Saved Lineups. A Lineup with the id of one in a lower-priority file replaces it. Lineups that do not match this schema are skipped.',
  },
  [`${LINEUP}/properties/id`]: { description: 'Stable identifier.' },
  [`${LINEUP}/properties/name`]: {
    description: 'Name shown on the Waggle Mode page and in the Lineups menu.',
  },
  [`${LINEUP}/properties/models`]: {
    description: 'The models, with how many Attempts each one gets. At most 16 Attempts in all.',
  },
  [`${LINEUP_MODEL}/properties/model`]: { description: 'A provider/model id.' },
  [`${LINEUP_MODEL}/properties/thinkingLevel`]: { description: 'Thinking level of the Attempts.' },
  [`${LINEUP_MODEL}/properties/attempts`]: {
    description: 'How many Attempts this model gets, 1 to 4.',
  },
  [`${LINEUP}/properties/createdAt`]: {
    minimum: 0,
    description: 'Creation time, in milliseconds since 1970.',
  },
  [`${LINEUP}/properties/updatedAt`]: {
    minimum: 0,
    description: 'Last change, in milliseconds since 1970.',
  },
  [DEFAULTS]: {
    description:
      'The Running and fusing settings of the Waggle Mode page. Only the user files set them: ~/.openwaggle/waggle.json over ~/.pi/agent/waggle.json. A project file never does.',
  },
  [`${DEFAULTS}/properties/workspace`]: {
    description: 'Where Attempts run: separate-worktrees or shared-folder.',
  },
  [`${DEFAULTS}/properties/autoFuse`]: {
    description: 'Whether a Fusion starts by itself when every Attempt is done.',
  },
  [`${DEFAULTS}/properties/fusionModel`]: {
    description: 'The Fusion model, or null until one is chosen. Automatic Fusion needs one.',
  },
  [`${DEFAULTS}/properties/fusionThinkingLevel`]: { description: 'Thinking level of the Fusion.' },
  [`${SEQUENTIAL}/properties/removed`]: {
    description:
      'Records of pairs the app removed from this scope. A record hides the pair of the same id in the same scope’s lower files (.pi/waggle.json, or waggle-presets.json while .pi/waggle.json has no sequential section), but only while that pair still has the updatedAt it had when it was removed. A pair of that id that is saved or edited later, in pi for example, shows again. Saving the pair in this file shows it too, because a file never hides its own pairs. The pi CLI reads this list as well, so /waggle in pi stops showing a removed pair that its own files hold unchanged, and shows one it saved since.',
  },
  [`${SEQUENTIAL}/properties/removed/items/properties/id`]: {
    description: 'The id of the pair that was removed.',
  },
  [`${SEQUENTIAL}/properties/removed/items/properties/fingerprint`]: {
    description: 'The updatedAt the removed pair had. A pair with another updatedAt is not hidden.',
  },
  [`${PARALLEL}/properties/removedLineups`]: {
    description:
      'Records of Lineups the app removed from this scope. A record hides the Lineup of the same id in the same scope’s .pi/waggle.json or parallel-waggle.json, but only while that Lineup still has the updatedAt it had when it was removed. A Lineup of that id that is saved or edited later shows again. Saving the Lineup in this file shows it too, because a file never hides its own Lineups.',
  },
  [`${PARALLEL}/properties/removedLineups/items/properties/id`]: {
    description: 'The id of the Lineup that was removed.',
  },
  [`${PARALLEL}/properties/removedLineups/items/properties/fingerprint`]: {
    description:
      'The updatedAt the removed Lineup had. A Lineup with another updatedAt is not hidden.',
  },
  [`${PARALLEL}/properties/defaultLineup`]: {
    description:
      'The id of the default Lineup. A project file’s choice beats the user’s inside that project. An id that names no Lineup visible there means no default.',
  },
}

/**
 * The file and its two sections accept keys the schema does not name: every writer keeps the keys
 * it does not know, so a newer release's keys and a hand-added `$comment` stay valid. The Pi and
 * OpenWaggle readers ignore them.
 */
function allowingUnknownKeys(schema: JsonSchemaNode) {
  const { properties, ...root } = schema
  if (typeof properties !== 'object' || properties === null || Array.isArray(properties)) {
    throw new Error('Expected an object schema with properties.')
  }
  const open = (node: unknown) => {
    if (typeof node !== 'object' || node === null || Array.isArray(node)) {
      throw new Error('Expected an object schema for a waggle.json section.')
    }
    return Object.fromEntries(
      Object.entries(node).filter(
        ([key, value]) => key !== 'additionalProperties' || value !== false,
      ),
    )
  }
  const sections = Object.fromEntries(
    Object.entries(properties).map(([name, node]) => [
      name,
      name === 'sequential' || name === 'parallel' ? open(node) : node,
    ]),
  )
  return { ...open(root), properties: sections } satisfies JsonSchemaNode
}

export const WAGGLE_SCHEMA_FILE = 'waggle.schema.json'

/** `waggle.json`, from the schemas the app keeps its presets, Lineups and defaults with. */
export function waggleJsonSchema() {
  return publishedSchemaRoot(
    {
      fileName: WAGGLE_SCHEMA_FILE,
      title: 'OpenWaggle Waggle settings',
      description:
        'Waggle settings in waggle.json: ~/.pi/agent/waggle.json, ~/.openwaggle/waggle.json, <project>/.pi/waggle.json and <project>/.openwaggle/waggle.json. Later files win for the same preset or Lineup; the Waggle Mode page writes the .openwaggle files. Keys this schema does not name are allowed, at the top level and in both sections: every writer keeps them.',
    },
    allowingUnknownKeys(
      withSchemaKeyProperty(jsonSchemaFromEffect(waggleFileSchema(), WAGGLE_FILE_OVERLAY)),
    ),
  )
}
