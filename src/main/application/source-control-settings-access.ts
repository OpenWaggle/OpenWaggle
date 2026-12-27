import { decodeUnknownOrThrow, Schema } from '@shared/schema'
import { SOURCE_CONTROL_PROVIDER_IDS } from '@shared/types/change-request'
import {
  SOURCE_CONTROL_HOST_CHOICES,
  type SourceControlSettingsPatch,
} from '@shared/types/source-control'
import * as Effect from 'effect/Effect'
import type { SettingsServiceShape } from '../services/settings-service'
import { createSerialSourceControlSettingsAccess } from '../services/source-control/source-control-settings-patch'
import { invokeConfiguredHostUi } from './gui-session-command-router'

const settingsUpdateResultSchema = Schema.Union([
  Schema.Struct({ ok: Schema.Literal(true) }),
  Schema.Struct({ ok: Schema.Literal(false), error: Schema.String }),
])

/** Settings snapshots the Host returns are full Settings; only the fields read here are checked. */
const hostSettingsSchema = Schema.Struct({
  changeRequestOpenDestination: Schema.NullOr(Schema.Literals(['inspector', 'website'])),
  changeRequestOpenDestinationByProject: Schema.Record(
    Schema.String,
    Schema.Literals(['inspector', 'website']),
  ),
  sourceControlHostProviders: Schema.Record(
    Schema.String,
    Schema.Literals(SOURCE_CONTROL_HOST_CHOICES),
  ),
  sourceControlDetectedHostProviders: Schema.Record(
    Schema.String,
    Schema.Literals(SOURCE_CONTROL_PROVIDER_IDS),
  ),
  sourceControlRepositoryAccounts: Schema.Record(Schema.String, Schema.String),
  sourceControlChangeRequestRepositories: Schema.Record(Schema.String, Schema.String),
  sourceControlProjectDeclarations: Schema.Record(
    Schema.String,
    Schema.Struct({
      approved: Schema.Record(Schema.String, Schema.Literals(SOURCE_CONTROL_PROVIDER_IDS)),
      declined: Schema.Record(Schema.String, Schema.Literals(SOURCE_CONTROL_PROVIDER_IDS)),
    }),
  ),
})

/**
 * Source-control Settings live in the Session Host database. An attached desktop window has an
 * isolated empty database (ADR 0048), so it reads and writes them through the Host's settings
 * channels; the owning process uses its local Settings service.
 */
export function makeSourceControlSettingsAccess(settings: SettingsServiceShape) {
  // Patches in the owning process run one at a time against the latest stored value.
  const local = createSerialSourceControlSettingsAccess({
    read: () => Effect.runPromise(settings.get()),
    update: async (partial) => {
      await Effect.runPromise(settings.update(partial))
    },
  })

  async function read() {
    const remote = await invokeConfiguredHostUi('settings:get', [])
    if (!remote.handled) return local.read()
    return decodeUnknownOrThrow(hostSettingsSchema, remote.result)
  }

  async function patch(change: SourceControlSettingsPatch) {
    // The Host applies the patch itself, so window and Host writers never drop each other's
    // entries the way a read-modify-write across processes would.
    const remote = await invokeConfiguredHostUi('source-control:patch-settings', [change])
    if (!remote.handled) return local.patch(change)
    const result = decodeUnknownOrThrow(settingsUpdateResultSchema, remote.result)
    if (!result.ok) throw new Error(result.error)
  }

  return { read, patch }
}
