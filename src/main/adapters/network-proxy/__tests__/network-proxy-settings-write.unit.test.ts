import { beforeEach, expect, it, vi } from 'vitest'

/* Pi's settings file as a fake file system: each read answers the next content in turn. */
const file = vi.hoisted(() => {
  const reads: (string | undefined)[] = []
  const written: string[] = []
  return { reads, written }
})

vi.mock('../../pi/pi-http-proxy-setting', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../pi/pi-http-proxy-setting')>()),
  piSettingsFile: () => '/home/ana/.pi/agent/settings.json',
  readPiSettingsContent: async () => file.reads.shift(),
  writePiSettingsContent: (_path: string, content: string) => {
    file.written.push(content)
  },
}))

const { writeNetworkProxySetting } = await import('../network-proxy-settings')

beforeEach(() => {
  file.reads.length = 0
  file.written.length = 0
})

// ADR 0107: Pi truncates its settings file and then writes it; a read between sees it empty.
it('reads an existing file that answers empty once more, and keeps every other setting', async () => {
  file.reads.push('', '{"theme":"dark"}')

  await expect(writeNetworkProxySetting('http://proxy.example:3128')).resolves.toEqual({
    ok: true,
    setting: 'http://proxy.example:3128',
  })
  expect(file.written.map((content) => JSON.parse(content))).toEqual([
    { theme: 'dark', httpProxy: 'http://proxy.example:3128' },
  ])
})

// An empty file is an empty object, whether Pi left it so or is still writing it after a second read.
it('writes httpProxy alone when the file reads empty twice, with no third read', async () => {
  file.reads.push('', '', '{"theme":"dark"}')

  await expect(writeNetworkProxySetting('http://proxy.example:3128')).resolves.toEqual({
    ok: true,
    setting: 'http://proxy.example:3128',
  })
  expect(file.written.map((content) => JSON.parse(content))).toEqual([
    { httpProxy: 'http://proxy.example:3128' },
  ])
  expect(file.reads).toEqual(['{"theme":"dark"}'])
})

it('refuses the save when the file holds text that is not a JSON object', async () => {
  file.reads.push('{"theme":')

  await expect(writeNetworkProxySetting('http://proxy.example:3128')).resolves.toEqual({
    ok: false,
    error:
      'The proxy was not saved: /home/ana/.pi/agent/settings.json is not a JSON object, so it was left as it is.',
  })
  expect(file.written).toEqual([])
})

it('creates the file when there is none, with no second read', async () => {
  file.reads.push(undefined, '{"theme":"dark"}')

  await writeNetworkProxySetting('http://proxy.example:3128')

  expect(file.written.map((content) => JSON.parse(content))).toEqual([
    { httpProxy: 'http://proxy.example:3128' },
  ])
})
