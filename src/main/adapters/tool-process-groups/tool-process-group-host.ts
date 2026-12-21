/**
 * What a Session Host does with the agent's tool process groups once it owns the profile, before
 * any Run starts: it kills the groups a Host that died mid-call left running, then records its own
 * (`tool-process-group-reaper.ts`, `tool-process-group-tracker.ts`).
 */
import { platformPath, runPlatformEffect } from '../../platform/platform-services'
import { reapToolProcessGroupsLeftByDeadHost } from './tool-process-group-reaper'
import { toolProcessGroupsDirectory } from './tool-process-group-records'
import { startRecordingToolProcessGroups } from './tool-process-group-tracker'

export async function takeOverToolProcessGroups(userDataRoot: string) {
  const directory = toolProcessGroupsDirectory(userDataRoot, platformPath())
  await runPlatformEffect(
    reapToolProcessGroupsLeftByDeadHost({ directory, platform: process.platform, now: Date.now }),
  )
  startRecordingToolProcessGroups(directory, process.platform)
}
