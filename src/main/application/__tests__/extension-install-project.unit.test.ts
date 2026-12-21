import fs from 'node:fs/promises'
import path from 'node:path'
import { OPENWAGGLE_EXTENSION } from '@shared/constants/extensions'
import { fromPartial } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import { describe, expect, it } from 'vitest'
import type { ExtensionPackageScope, ExtensionProjectOverrideState } from '../../extensions/types'
import { ExtensionProjectOverridesRepository } from '../../ports/extension-project-overrides-repository'
import { SettingsService, type SettingsServiceShape } from '../../services/settings-service'
import { temporaryTestDirectory } from '../../test-support/temporary-test-directory'
import { resolveExtensionInstallProject } from '../extension-install-project'
import { installExtension } from '../extension-install-service'
import {
  failure,
  packageFiles,
  runInstall,
  setupInstallTest,
  writeZip,
} from './extension-install-test-support'

/** Real paths, as the Host compares them (macOS puts the temp folder behind a symlink). */
async function folders() {
  const directory = await fs.realpath(await temporaryTestDirectory('ow-extension-project-'))
  const project = path.join(directory, 'monorepo')
  const nested = path.join(project, 'packages', 'app')
  const deep = path.join(nested, 'src', 'components')
  const outside = path.join(directory, 'scratch')
  await Promise.all([deep, outside].map((folder) => fs.mkdir(folder, { recursive: true })))
  return { project, nested, deep, outside }
}

function resolveWith(
  folder: string,
  projects: { readonly current: string; readonly recent: readonly string[] },
) {
  const settings = Layer.succeed(
    SettingsService,
    fromPartial<SettingsServiceShape>({
      get: () =>
        Effect.succeed(
          fromPartial({
            projectPath: projects.current,
            recentProjects: [...projects.recent],
            projectDisplayNames: {},
          }),
        ),
    }),
  )
  return Effect.runPromise(resolveExtensionInstallProject(folder).pipe(Effect.provide(settings)))
}

describe('the project an extension command acts on', () => {
  it('is the root of the open project that contains the folder, the innermost one', async () => {
    const { project, nested, deep } = await folders()

    expect(
      await resolveWith(path.join(project, 'packages'), { current: project, recent: [] }),
    ).toBe(project)
    expect(await resolveWith(project, { current: project, recent: [] })).toBe(project)
    expect(await resolveWith(deep, { current: project, recent: [nested] })).toBe(nested)
  })

  it('is refused for a folder in no open project, naming the folder', async () => {
    const { project, outside } = await folders()

    expect(await failure(resolveWith(outside, { current: project, recent: [] }))).toBe(
      `${outside} is not inside a project open in OpenWaggle. Open its project in OpenWaggle first, or run the command again from inside one.`,
    )
  })
})

describe('installing into a project', () => {
  it("clears that project's Disable for project", async () => {
    const context = await setupInstallTest()
    const projectPath = path.join(context.directory, 'project')
    await fs.mkdir(projectPath, { recursive: true })
    const scope: ExtensionPackageScope = {
      kind: OPENWAGGLE_EXTENSION.SCOPE.PROJECT_KIND,
      projectPath,
    }
    const saved: ExtensionProjectOverrideState[] = []
    const disabled: ExtensionProjectOverrideState = {
      extensionId: 'local-ext',
      scope,
      projectPath,
      disabled: true,
      createdAt: 1,
      updatedAt: 1,
    }
    const overrides = Layer.succeed(
      ExtensionProjectOverridesRepository,
      ExtensionProjectOverridesRepository.of({
        get: (key) =>
          Effect.succeed(
            key.extensionId === 'local-ext' && key.projectPath === projectPath ? disabled : null,
          ),
        upsert: (state) => Effect.sync(() => void saved.push(state)),
      }),
    )
    const zipPath = path.join(context.directory, 'local.zip')
    await writeZip({ zipPath, files: packageFiles({ id: 'local-ext' }) })

    const installed = await runInstall(
      context,
      installExtension({ source: zipPath, scope }).pipe(Effect.provide(overrides)),
    )

    expect(installed.extension).toMatchObject({ id: 'local-ext', enabled: true })
    expect(saved).toEqual([
      expect.objectContaining({
        extensionId: 'local-ext',
        projectPath,
        disabled: false,
        createdAt: 1,
      }),
    ])
  })
})
