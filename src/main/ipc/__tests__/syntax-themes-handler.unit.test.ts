import { fromAny } from '@total-typescript/shoehorn'
import * as Effect from 'effect/Effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const {
  applySyntaxThemePreviewMock,
  invokeHostMock,
  listInstalledSyntaxThemesMock,
  parseSyntaxThemeSourceMock,
  showOpenDialogMock,
  typedHandleMock,
} = vi.hoisted(() => ({
  applySyntaxThemePreviewMock: vi.fn(),
  invokeHostMock: vi.fn(),
  listInstalledSyntaxThemesMock: vi.fn(),
  parseSyntaxThemeSourceMock: vi.fn(),
  showOpenDialogMock: vi.fn(),
  typedHandleMock: vi.fn(),
}))

vi.mock('electron', () => ({ app: { getPath: () => '/user-data' } }))
vi.mock('../typed-ipc', () => {
  class RelayedHostResult {
    readonly value: unknown

    constructor(value: unknown) {
      this.value = value
    }
  }
  return { relayingHandle: typedHandleMock, RelayedHostResult, typedHandle: typedHandleMock }
})
vi.mock('../../application/gui-session-command-router', () => ({
  invokeConfiguredHostUi: invokeHostMock,
}))
vi.mock('../../desktop-ui', () => ({
  browserWindowFromWebContents: vi.fn(),
  showOpenDialog: showOpenDialogMock,
}))
vi.mock('../../adapters/syntax-theme-import', () => ({
  applySyntaxThemePreview: applySyntaxThemePreviewMock,
  listInstalledSyntaxThemes: listInstalledSyntaxThemesMock,
  parseSyntaxThemeSource: parseSyntaxThemeSourceMock,
  removeInstalledSyntaxTheme: vi.fn(),
}))

import {
  dispatch,
  realProject,
} from '../../application/__tests__/host-ui-config-dispatch.test-support'
import { registerSyntaxThemeHandlers } from '../syntax-themes-handler'
import { RelayedHostResult } from '../typed-ipc'

function listHandler() {
  const registration = typedHandleMock.mock.calls.find(
    (candidate: readonly unknown[]) =>
      candidate[0] === 'syntax-themes:list' && typeof candidate[1] === 'function',
  )
  const handler = registration?.[1]
  if (typeof handler !== 'function') return undefined
  return async (...args: unknown[]) => {
    const result: unknown = await Effect.runPromise(handler(...args))
    return result instanceof RelayedHostResult ? result.value : result
  }
}

function effectHandler(channel: string) {
  const registration = typedHandleMock.mock.calls.find(
    (candidate: readonly unknown[]) =>
      candidate[0] === channel && typeof candidate[1] === 'function',
  )
  const handler = registration?.[1]
  if (typeof handler !== 'function') return undefined
  return (...args: unknown[]) => Effect.runPromise(handler(...args))
}

function previewToken(value: unknown) {
  if (
    typeof value === 'object' &&
    value !== null &&
    'token' in value &&
    typeof value.token === 'string'
  ) {
    return value.token
  }
  throw new Error('Expected a syntax import preview token.')
}

function themeResource(scope: 'user' | 'project', label: string) {
  return {
    id: 'theme.shared',
    packageId: 'package.shared',
    revision: '1',
    label,
    variant: 'dark',
    scope,
    format: 'vscode-json',
    sourcePath: `/${scope}/theme.json`,
    theme: { name: 'shared', displayName: label, type: 'dark', colors: {}, settings: [] },
    original: {},
  } as const
}

function languageResource(scope: 'user' | 'project') {
  return {
    id: 'language.shared',
    packageId: 'package.shared',
    revision: '1',
    label: 'Shared',
    languageId: 'shared',
    scope,
    format: 'vscode-json',
    sourcePath: `/${scope}/shared.tmLanguage.json`,
    engine: 'javascript',
    registration: {
      name: 'shared',
      displayName: 'Shared',
      scopeName: 'source.shared',
      aliases: [],
      fileExtensions: ['.shared'],
      fileNames: [],
      embeddedLanguages: {},
      injectTo: [],
      grammar: {},
    },
    original: {},
  } as const
}

describe('syntax themes in the window and project resources in the Session Host', () => {
  beforeEach(() => {
    invokeHostMock.mockReset().mockResolvedValue({ handled: false })
    listInstalledSyntaxThemesMock.mockReset()
    typedHandleMock.mockReset()
    listInstalledSyntaxThemesMock.mockResolvedValue({
      themes: [],
      languages: [],
      appearances: [],
    })
    parseSyntaxThemeSourceMock
      .mockReset()
      .mockResolvedValue({ themes: [], languages: [], appearances: [] })
    showOpenDialogMock.mockResolvedValue({ canceled: false, filePaths: ['/tmp/theme.json'] })
    registerSyntaxThemeHandlers()
  })

  it("lays the project's resources from the Session Host over the installed ones", async () => {
    const installedTheme = themeResource('user', 'Installed')
    const projectTheme = themeResource('project', 'Project')
    const installedLanguage = languageResource('user')
    const projectLanguage = languageResource('project')
    listInstalledSyntaxThemesMock.mockResolvedValue({
      themes: [installedTheme],
      languages: [installedLanguage],
      appearances: [],
    })
    invokeHostMock.mockResolvedValue({
      handled: true,
      result: { themes: [projectTheme], languages: [projectLanguage], appearances: [] },
    })

    const catalog = await listHandler()?.({}, process.cwd())

    expect(invokeHostMock).toHaveBeenCalledWith('syntax-themes:list-project', [process.cwd()])
    expect(listInstalledSyntaxThemesMock).toHaveBeenCalledWith('/user-data/syntax-resources')
    expect(catalog).toEqual({
      themes: [projectTheme],
      languages: [installedLanguage],
      appearances: [],
    })
  })

  it('is answered by the Session Host for the project path the theme store sends', async () => {
    const projectPath = await realProject('syntax-themes-host-half-')
    invokeHostMock.mockImplementation(async (channel: string, args: readonly unknown[]) => ({
      handled: true,
      result: await dispatch(fromAny(channel), args, { authorizedRoot: projectPath }),
    }))

    await expect(listHandler()?.({}, projectPath)).resolves.toEqual({
      themes: [],
      languages: [],
      appearances: [],
    })
    expect(invokeHostMock).toHaveBeenCalledWith('syntax-themes:list-project', [projectPath])
  })

  it('lists only the installed resources without a project', async () => {
    await expect(listHandler()?.({}, null)).resolves.toEqual({
      themes: [],
      languages: [],
      appearances: [],
    })
    expect(invokeHostMock).not.toHaveBeenCalled()
  })

  it('fails with the Session Host refusal for a project it does not authorize', async () => {
    invokeHostMock.mockRejectedValue(new Error('Project path is not authorized.'))

    await expect(listHandler()?.({}, process.cwd())).rejects.toThrow(
      'Project path is not authorized.',
    )
    expect(parseSyntaxThemeSourceMock).not.toHaveBeenCalled()
  })

  it('never reads project resources itself when no Session Host answers (A-F5)', async () => {
    invokeHostMock.mockResolvedValue({ handled: false })

    await expect(listHandler()?.({}, process.cwd())).rejects.toThrow('not attached')
    expect(parseSyntaxThemeSourceMock).not.toHaveBeenCalled()
  })

  it('refuses a project catalog from the Session Host that it cannot read', async () => {
    invokeHostMock.mockResolvedValue({ handled: true, result: { themes: 'broken' } })
    await expect(listHandler()?.({}, process.cwd())).rejects.toThrow('invalid syntax catalog')

    // A theme with an id but none of its registration is refused too, not passed to the renderer.
    invokeHostMock.mockResolvedValue({
      handled: true,
      result: { themes: [{ id: 'theme.partial' }], languages: [], appearances: [] },
    })
    await expect(listHandler()?.({}, process.cwd())).rejects.toThrow('invalid syntax catalog')
  })

  it('bounds retained previews and supersedes an earlier preview from the same renderer', async () => {
    const selectImport = effectHandler('syntax-themes:select-import')
    const applyImport = effectHandler('syntax-themes:apply-import')
    const first = await selectImport?.({ sender: { id: 1 } })
    const second = await selectImport?.({ sender: { id: 2 } })
    const third = await selectImport?.({ sender: { id: 3 } })

    await expect(applyImport?.({ sender: { id: 1 } }, previewToken(first))).rejects.toThrow()
    expect(applySyntaxThemePreviewMock).not.toHaveBeenCalled()
    await expect(applyImport?.({ sender: { id: 2 } }, previewToken(second))).resolves.toEqual({
      themes: [],
      languages: [],
      appearances: [],
    })

    const replacement = await selectImport?.({ sender: { id: 3 } })
    expect(applySyntaxThemePreviewMock).toHaveBeenCalledTimes(1)
    await expect(applyImport?.({ sender: { id: 3 } }, previewToken(third))).rejects.toThrow()
    expect(applySyntaxThemePreviewMock).toHaveBeenCalledTimes(1)
    await expect(applyImport?.({ sender: { id: 3 } }, previewToken(replacement))).resolves.toEqual({
      themes: [],
      languages: [],
      appearances: [],
    })
    expect(applySyntaxThemePreviewMock).toHaveBeenCalledTimes(2)
  })
})
