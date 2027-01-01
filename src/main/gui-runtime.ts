/**
 * The desktop window's composition root (A-F5, ADR 0001): only the ports the GUI process uses
 * itself. The GUI is a Session Host client (ADR 0030); everything that needs Pi, MCP, the agent
 * kernel, SQLite or a model runtime runs in the Host and is reached through the Host UI contract.
 * The Host's composition root is `runtime.ts`, which this process never loads.
 */
import type { Effect as EffectType } from 'effect/Effect'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as ManagedRuntime from 'effect/ManagedRuntime'
import { ElectronBrowserPreviewAutomationServiceLive } from './adapters/electron/browser-preview/electron-browser-preview-automation-service'
import { DesktopWorkspaceFileActionsLive } from './adapters/desktop-workspace-file-actions'
import { FilesystemDocsBundleLive } from './adapters/filesystem-docs-bundle-service'
import { FilesystemProjectIconSourceLive } from './adapters/project-icon/filesystem-project-icon-source'
import { FilesystemWorkspaceFileLive } from './adapters/filesystem-workspace-file-service'
import {
  GuiUsageStatisticsHeardFromLive,
  GuiUsageStatisticsRecorderLive,
} from './adapters/gui-usage-statistics-recorder'
import { WorkspaceProjectAuthorizationLive } from './adapters/workspace-project-authorization'
import { AppLogger } from './services/logger-service'
import { PlatformServicesLive } from './platform/platform-services'
import { SettingsService } from './services/settings-service'

const GuiLayer = Layer.mergeAll(
  PlatformServicesLive,
  AppLogger.Live,
  SettingsService.Live,
  ElectronBrowserPreviewAutomationServiceLive.pipe(Layer.provide(SettingsService.Live)),
  FilesystemWorkspaceFileLive,
  FilesystemProjectIconSourceLive,
  DesktopWorkspaceFileActionsLive,
  WorkspaceProjectAuthorizationLive,
  GuiUsageStatisticsRecorderLive,
  GuiUsageStatisticsHeardFromLive,
  FilesystemDocsBundleLive,
)

export type GuiServices =
  typeof GuiLayer extends Layer.Layer<infer R, infer _E, infer _RIn> ? R : never

let currentRuntime = ManagedRuntime.make(GuiLayer)
let runtimeDisposed = false

/** Builds the window's layers during startup, so a failure stops the attempt that a Retry repeats. */
export async function initializeGuiRuntime() {
  await currentRuntime.runPromise(Effect.void)
}

export function runGuiEffect<A, E>(effect: EffectType<A, E, GuiServices>) {
  return currentRuntime.runPromise(effect)
}

/** Settles with the effect's Exit, whose failure also carries any error from building the layer. */
export function runGuiEffectExit<A, E>(effect: EffectType<A, E, GuiServices>) {
  return currentRuntime.runPromiseExit(effect)
}

export async function disposeGuiRuntime() {
  runtimeDisposed = true
  await currentRuntime.dispose()
}

/**
 * The app is quitting and its runtime is gone, or going: work that only tidies up for a next run of
 * this process, as releasing a closed window's Follow-up edit holds, is skipped. The Host lets
 * those leases expire.
 */
export function isGuiRuntimeDisposed() {
  return runtimeDisposed
}

export async function resetGuiRuntimeForTests() {
  await currentRuntime.dispose()
  currentRuntime = ManagedRuntime.make(GuiLayer)
  runtimeDisposed = false
}
