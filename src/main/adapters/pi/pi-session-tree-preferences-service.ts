import type { SessionTreeFilterMode } from '@shared/types/session'
import { Layer } from 'effect'
import * as Effect from 'effect/Effect'
import { SessionTreePreferencesService } from '../../ports/session-tree-preferences-service'
import {
  createOpenWaggleGlobalPiSettingsManager,
  createOpenWagglePiSettingsManager,
} from './openwaggle-pi-settings-storage'

/**
 * A Chat has no project, so it reads and writes only the global Pi settings. It used to take the
 * process's working folder as its project, which in the Session Host is wherever the Host started
 * and in a packaged desktop app was `/`, where no project settings live.
 */
function getSettingsManager(projectPath?: string | null) {
  return projectPath
    ? createOpenWagglePiSettingsManager(projectPath)
    : createOpenWaggleGlobalPiSettingsManager()
}

function readTreeFilterMode(projectPath?: string | null) {
  return getSettingsManager(projectPath).getTreeFilterMode()
}

function readBranchSummarySkipPrompt(projectPath?: string | null) {
  return getSettingsManager(projectPath).getBranchSummarySkipPrompt()
}

async function writeTreeFilterMode(mode: SessionTreeFilterMode, projectPath?: string | null) {
  const settingsManager = getSettingsManager(projectPath)
  settingsManager.setTreeFilterMode(mode)
  await settingsManager.flush()
}

export const PiSessionTreePreferencesLive = Layer.succeed(SessionTreePreferencesService, {
  getTreeFilterMode: (projectPath) =>
    Effect.try({
      try: () => readTreeFilterMode(projectPath),
      catch: (error) => (error instanceof Error ? error : new Error(String(error))),
    }),
  setTreeFilterMode: (mode, projectPath) =>
    Effect.tryPromise({
      try: () => writeTreeFilterMode(mode, projectPath),
      catch: (error) => (error instanceof Error ? error : new Error(String(error))),
    }),
  getBranchSummarySkipPrompt: (projectPath) =>
    Effect.try({
      try: () => readBranchSummarySkipPrompt(projectPath),
      catch: (error) => (error instanceof Error ? error : new Error(String(error))),
    }),
})
