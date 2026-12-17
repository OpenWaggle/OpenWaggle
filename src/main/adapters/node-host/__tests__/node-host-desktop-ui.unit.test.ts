import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { DesktopRelayAttachment, DesktopRelayRequest } from '@shared/schemas/desktop-relay'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

const logged = vi.hoisted(() => {
  const lines: unknown[][] = []
  return { lines }
})
vi.mock('../../../logger', () => ({
  createLogger: () => {
    const log = (...line: unknown[]) => {
      logged.lines.push(line)
    }
    return { debug: log, info: log, warn: log, error: log }
  },
}))
import { makeDesktopRelayHub } from '../../../application/desktop-relay'
import type {
  HostMachineConnection,
  HostMachineStreamOptions,
} from '../../../application/host-machine-connection'
import {
  type DesktopRelayAppUi,
  makeDesktopRelayHandler,
  NOT_OWN_HOST_REFUSAL,
  NOTIFICATIONS_OFF_REFUSAL,
} from '../../../session-host/desktop-relay-handler'
import { HostDesktopUiUnavailableError } from '../../../host-shell/desktop-ui'
import { makeNodeHostDesktopUi } from '../node-host-desktop-ui'

const HOST_INSTANCE = 'host-instance-1'
const PAGE = 'https://auth.example/sign-in?state=1'
const NOTIFICATION = { id: 'n-1', groupId: 'n-1', title: 'Done', body: 'A Run ended', silent: true }

// The app reveals and opens only an item that exists.
let workRoot = ''
let FILE = ''
beforeAll(async () => {
  workRoot = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'openwaggle-relay-')))
  FILE = path.join(workRoot, 'a.txt')
  await fs.writeFile(FILE, 'a')
})
afterAll(() => fs.rm(workRoot, { recursive: true, force: true }))

function appUi() {
  const closeNotification = vi.fn()
  const ui = {
    openExternal: vi.fn(() => Promise.resolve()),
    showItemInFolder: vi.fn(),
    openInExternalEditor: vi.fn(() => Promise.resolve()),
    openDesktopApp: vi.fn(() => Promise.resolve()),
    showNativeNotification: vi.fn<DesktopRelayAppUi['showNativeNotification']>(() => ({
      close: closeNotification,
    })),
    removeDeliveredNativeNotification: vi.fn(),
  } satisfies DesktopRelayAppUi
  return { ui, closeNotification }
}

/**
 * A Host with a node desktop UI and, when `app` is given, a desktop app attached over a machine
 * connection whose stream hands each request to the app's real relay handler and whose answers go
 * back to the Host's hub, as the machine connection carries them.
 */
function relayed(app?: { readonly ui: DesktopRelayAppUi; readonly ownHost?: string }) {
  const hub = makeDesktopRelayHub()
  const writeStandardError = vi.fn<(text: string) => void>()
  const host = makeNodeHostDesktopUi({ writeStandardError, relay: hub })
  if (!app) {
    return {
      host,
      writeStandardError,
      settled: () => Promise.resolve(),
      disconnect: () => undefined,
    }
  }
  const delivered: Promise<void>[] = []
  let attachment: DesktopRelayAttachment | null = null
  const handle = makeDesktopRelayHandler({
    ui: app.ui,
    attachment: () => Promise.resolve(attachment),
    answer: (answer) => {
      hub.answer(connection.connectionId, answer)
      return Promise.resolve()
    },
  })
  let streamOptions: HostMachineStreamOptions = {}
  const connection: HostMachineConnection = {
    connectionId: 'desktop-connection',
    openStream: (options = {}) => {
      streamOptions = options
      return {
        streamId: 'relay-stream',
        send: (data) => {
          if (data.kind === 'desktop-relay-request') {
            const request: DesktopRelayRequest = data.event
            delivered.push(handle('relay-stream', request))
          }
          return Promise.resolve(true)
        },
        close: () => streamOptions.onClose?.(),
      }
    },
    onClose: () => () => undefined,
  }
  const attached = hub.attach(connection, HOST_INSTANCE)
  // The app records the Host instance its attach answered, or another one when it is not its own.
  attachment = { ...attached, hostInstanceId: app.ownHost ?? attached.hostInstanceId }
  return {
    host,
    writeStandardError,
    settled: async () => {
      await Promise.all(delivered)
    },
    disconnect: () => streamOptions.onClose?.(),
  }
}

describe('the desktop relay of a Host outside the desktop shell (ADR 0090)', () => {
  describe('with the desktop app attached', () => {
    it('has the app open a page the Host needs, and prints nothing', async () => {
      const { ui } = appUi()
      const { host, writeStandardError } = relayed({ ui })

      await host.openExternal(PAGE)

      expect(ui.openExternal).toHaveBeenCalledWith(PAGE)
      expect(writeStandardError).not.toHaveBeenCalled()
    })

    it('has the app reveal an item, open an editor and come up on a Session', async () => {
      const { ui } = appUi()
      const { host } = relayed({ ui })

      await host.showItemInFolder(FILE)
      await host.openInExternalEditor({ editor: 'vscode', filePath: FILE, line: 3 })
      await host.openDesktopApp('openwaggle://sessions/s-1')

      expect(ui.showItemInFolder).toHaveBeenCalledWith(FILE)
      expect(ui.openInExternalEditor).toHaveBeenCalledWith({
        editor: 'vscode',
        filePath: FILE,
        line: 3,
      })
      expect(ui.openDesktopApp).toHaveBeenCalledWith('openwaggle://sessions/s-1')
    })

    it('has the app post a notification and hears its click', async () => {
      const { ui } = appUi()
      const { host, settled } = relayed({ ui })
      const onClick = vi.fn()
      const onShow = vi.fn()

      host.showNativeNotification(NOTIFICATION, { onClick, onShow })
      await settled()
      await vi.waitFor(() => expect(onShow).toHaveBeenCalledOnce())
      expect(ui.showNativeNotification).toHaveBeenCalledWith(NOTIFICATION, expect.anything())

      ui.showNativeNotification.mock.calls[0]?.[1].onClick?.()
      await vi.waitFor(() => expect(onClick).toHaveBeenCalledOnce())
    })

    it('has the app withdraw a notification it posted', async () => {
      const { ui, closeNotification } = appUi()
      const { host, settled } = relayed({ ui })

      const handle = host.showNativeNotification(NOTIFICATION)
      await settled()
      handle?.close()
      await settled()

      expect(closeNotification).toHaveBeenCalledOnce()
      expect(ui.removeDeliveredNativeNotification).toHaveBeenCalledWith(NOTIFICATION.id)
    })

    it('reports a notification the app cannot show as failed', async () => {
      const { ui } = appUi()
      ui.showNativeNotification.mockReturnValue(null)
      const { host } = relayed({ ui })
      const onFailed = vi.fn()

      expect(host.showNativeNotification(NOTIFICATION, { onFailed })).not.toBeNull()

      await vi.waitFor(() => expect(onFailed).toHaveBeenCalledWith(NOTIFICATIONS_OFF_REFUSAL))
    })

    it('gives up on an app that went away before it answered', async () => {
      const { ui } = appUi()
      ui.openExternal.mockReturnValue(new Promise(() => undefined))
      const { host, writeStandardError, disconnect } = relayed({ ui })

      const opening = host.openExternal(PAGE)
      await vi.waitFor(() => expect(ui.openExternal).toHaveBeenCalled())
      disconnect()
      await expect(opening).rejects.toThrow(HostDesktopUiUnavailableError)

      expect(writeStandardError).toHaveBeenCalledWith(`Open this link to continue: ${PAGE}\n`)
    })
  })

  describe('with no desktop app attached', () => {
    // PR #640 review: the page was reported as opened when it had only been printed.
    it('prints a page it needs opened and refuses with the page, and shows no notification', async () => {
      const { host, writeStandardError } = relayed()

      const failure = await host.openExternal(PAGE).catch((error: unknown) => error)

      expect(failure).toBeInstanceOf(HostDesktopUiUnavailableError)
      expect(failure).toMatchObject({ url: PAGE })
      expect(writeStandardError).toHaveBeenCalledWith(`Open this link to continue: ${PAGE}\n`)
      expect(host.showNativeNotification(NOTIFICATION)).toBeNull()
      expect(() => host.removeDeliveredNativeNotification(NOTIFICATION.id)).not.toThrow()
    })

    it('refuses to reveal an item or open an editor, with a plain sentence', async () => {
      const { host } = relayed()

      await expect(host.showItemInFolder(FILE)).rejects.toThrow(
        new HostDesktopUiUnavailableError(
          'The Session Host cannot show a file in its folder without the desktop app; open OpenWaggle and try again.',
        ),
      )
      await expect(host.openInExternalEditor({ editor: 'vscode', filePath: FILE })).rejects.toThrow(
        new HostDesktopUiUnavailableError(
          'The Session Host cannot open Visual Studio Code without the desktop app; open OpenWaggle and try again.',
        ),
      )
    })
  })

  // PR #640 review: the persistent log kept a sign-in page's state and PKCE challenge.
  it('logs a printed link without its query values, and prints it whole', async () => {
    const secrets = ['state-secret', 'challenge-secret', 'code-secret', 'user-code-secret']
    const page = `https://auth.example/authorize?state=${secrets[0]}&code_challenge=${secrets[1]}&code=${secrets[2]}&user_code=${secrets[3]}#token=${secrets[2]}`
    const { host, writeStandardError } = relayed()
    logged.lines.length = 0

    await host.openExternal(page).catch(() => undefined)

    expect(writeStandardError).toHaveBeenCalledWith(`Open this link to continue: ${page}\n`)
    expect(logged.lines).toContainEqual([
      'Printed a link to open',
      {
        page: 'https://auth.example/authorize',
        queryNames: ['state', 'code_challenge', 'code', 'user_code'],
      },
    ])
    const log = JSON.stringify(logged.lines)
    for (const secret of secrets) expect(log).not.toContain(secret)
  })

  describe('with an app whose own Host is another one', () => {
    it.each([
      [
        'open a page',
        (host: ReturnType<typeof relayed>['host']) =>
          host.openExternal(PAGE).catch(() => undefined),
      ],
      [
        'reveal an item',
        (host: ReturnType<typeof relayed>['host']) =>
          host.showItemInFolder(FILE).catch(() => undefined),
      ],
      [
        'open an editor',
        (host: ReturnType<typeof relayed>['host']) =>
          host.openInExternalEditor({ editor: 'vscode', filePath: FILE }).catch(() => undefined),
      ],
    ])('refuses to %s and does nothing', async (_label, call) => {
      const { ui } = appUi()
      const { host } = relayed({ ui, ownHost: 'another-host-instance' })

      await call(host)

      expect(ui.openExternal).not.toHaveBeenCalled()
      expect(ui.showItemInFolder).not.toHaveBeenCalled()
      expect(ui.openInExternalEditor).not.toHaveBeenCalled()
    })

    it('says so to the Host, which then prints the page or refuses', async () => {
      const { ui } = appUi()
      const { host, writeStandardError } = relayed({ ui, ownHost: 'another-host-instance' })

      await expect(host.openExternal(PAGE)).rejects.toThrow(NOT_OWN_HOST_REFUSAL)
      expect(writeStandardError).toHaveBeenCalledWith(`Open this link to continue: ${PAGE}\n`)
      await expect(host.showItemInFolder(FILE)).rejects.toThrow(NOT_OWN_HOST_REFUSAL)
      await expect(host.openInExternalEditor({ editor: 'vscode', filePath: FILE })).rejects.toThrow(
        NOT_OWN_HOST_REFUSAL,
      )
    })

    it('posts no notification and reports it as failed', async () => {
      const { ui } = appUi()
      const { host } = relayed({ ui, ownHost: 'another-host-instance' })
      const onFailed = vi.fn()

      host.showNativeNotification(NOTIFICATION, { onFailed })

      await vi.waitFor(() => expect(onFailed).toHaveBeenCalledWith(NOT_OWN_HOST_REFUSAL))
      expect(ui.showNativeNotification).not.toHaveBeenCalled()
    })
  })
})
