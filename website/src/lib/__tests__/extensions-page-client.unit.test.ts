// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest'
import { enhanceExtensionsPage } from '../extensions-page-client'
import { BUILT, entry, list, query, renderPage, shownIds } from './extensions-page-client-dom'

function click(selector: string) {
  query(selector, HTMLElement).click()
}

function chooseSort(value: string) {
  const select = query('[data-extension-sort]', HTMLSelectElement)
  select.value = value
  select.dispatchEvent(new Event('change'))
}

function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial))
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value)
    },
  }
}

const NEVER = () => new Promise<Response>(() => undefined)

describe('enhanceExtensionsPage', () => {
  beforeEach(() => {
    renderPage(BUILT)
  })

  it('shows the controls, most popular first, and hides Other when no entry has it', () => {
    enhanceExtensionsPage(document, { fetch: NEVER })
    expect(query('[data-extensions-controls]', HTMLElement).hidden).toBe(false)
    expect(shownIds()).toEqual(['kanban', 'vault', 'issues'])
    expect(query('[data-extension-filter="other"]', HTMLElement).hidden).toBe(true)
    expect(query('[data-extension-filter="all"]', HTMLElement).getAttribute('aria-pressed')).toBe(
      'true',
    )
    expect(query('[data-extensions-count]', HTMLElement).textContent).toBe('3 extensions')
  })

  it('keeps the category chip through every sort and both layouts', () => {
    const storage = memoryStorage()
    enhanceExtensionsPage(document, { fetch: NEVER, storage })
    click('[data-extension-filter="workflow"]')
    expect(shownIds()).toEqual(['kanban', 'issues'])
    chooseSort('downloads')
    expect(shownIds()).toEqual(['issues', 'kanban'])
    click('[data-extension-layout="grid"]')
    expect(shownIds()).toEqual(['issues', 'kanban'])
    expect(query('[data-extensions-list]', HTMLElement).dataset.layout).toBe('grid')
    expect(storage.values.get('openwaggle.website.extensions.layout')).toBe('grid')
    chooseSort('name')
    expect(shownIds()).toEqual(['issues', 'kanban'])
  })

  it('starts in the remembered layout', () => {
    enhanceExtensionsPage(document, {
      fetch: NEVER,
      storage: memoryStorage({ 'openwaggle.website.extensions.layout': 'grid' }),
    })
    expect(query('[data-extensions-list]', HTMLElement).dataset.layout).toBe('grid')
    expect(query('[data-extension-layout="grid"]', HTMLElement).getAttribute('aria-pressed')).toBe(
      'true',
    )
  })

  it('says so when a category has no entry', () => {
    enhanceExtensionsPage(document, { fetch: NEVER })
    click('[data-extension-filter="themes"]')
    expect(shownIds()).toEqual([])
    expect(query('[data-extensions-list]', HTMLElement).hidden).toBe(true)
    expect(query('[data-extensions-no-match]', HTMLElement).hidden).toBe(false)
    expect(query('[data-extensions-no-match-category]', HTMLElement).textContent).toBe('Themes')
  })

  it('replaces the entries with a newer list from the same origin, keeping the chip', async () => {
    const newer = list([
      ...BUILT.entries,
      entry({
        id: 'board',
        name: 'Board',
        stars: 2000,
        monthlyDownloads: null,
        category: 'workflow',
        source: { kind: 'git', url: 'https://github.com/acme/board.git' },
        label: 'verified-publisher',
      }),
      entry({ id: 'timer', name: 'Timer', category: 'other' }),
    ])
    const page = enhanceExtensionsPage(document, {
      fetch: () => Promise.resolve(new Response(JSON.stringify(newer))),
    })
    click('[data-extension-filter="workflow"]')
    await page?.refreshed
    expect(shownIds()).toEqual(['board', 'kanban', 'issues'])
    expect(query('[data-extension-filter="other"]', HTMLElement).hidden).toBe(false)
    expect(query('[data-extensions-count]', HTMLElement).textContent).toBe('5 extensions')
    const board = query('[data-extension-id="board"]', HTMLElement)
    expect(board.querySelector('[data-field="name"]')?.textContent).toBe('Board')
    expect(board.querySelector('[data-field="source"]')?.textContent).toBe('GitHub')
    expect(board.querySelector<HTMLElement>('[data-field="downloads"]')?.hidden).toBe(true)
    const label = board.querySelector<HTMLElement>('[data-field="label"]')
    expect(label?.textContent).toBe('Verified publisher')
    expect(label?.title).toBe(
      'Built from its public repository, proved by npm provenance. Not a code review.',
    )
    expect(board.querySelector('[data-field="repository"]')?.getAttribute('href')).toBe(
      'https://github.com/someone/board',
    )
    const report = board.querySelector('[data-field="report"]')
    expect(report?.getAttribute('aria-label')).toBe('Report Board')
    expect(report?.getAttribute('href')).toMatch(
      /^https:\/\/github\.com\/OpenWaggle\/OpenWaggle\/issues\/new\?template=extension-report\.yml&title=%5BExtension%20report%5D%20Board&extension-id=board&/u,
    )
    expect(board.querySelector('[data-field="install-command"]')?.textContent).toBe(
      'openwaggle extensions install https://github.com/acme/board.git',
    )
  })

  it.each([
    ['a failed request', () => Promise.resolve(new Response('', { status: 404 }))],
    ['a list that fails the check', () => Promise.resolve(new Response('{"formatVersion":1}'))],
  ])('keeps the built entries after %s', async (_name, fetchList) => {
    const before = query('[data-extension-id="vault"]', HTMLElement)
    const page = enhanceExtensionsPage(document, { fetch: fetchList })
    await page?.refreshed
    expect(shownIds()).toEqual(['kanban', 'vault', 'issues'])
    expect(query('[data-extension-id="vault"]', HTMLElement)).toBe(before)
  })

  it('shows the empty state when the refreshed list is empty', async () => {
    const page = enhanceExtensionsPage(document, {
      fetch: () => Promise.resolve(new Response(JSON.stringify(list([])))),
    })
    await page?.refreshed
    expect(query('[data-extensions-empty]', HTMLElement).hidden).toBe(false)
    expect(query('[data-extensions-controls]', HTMLElement).hidden).toBe(true)
    expect(query('[data-extensions-list]', HTMLElement).hidden).toBe(true)
    expect(query('[data-extensions-count]', HTMLElement).hidden).toBe(true)
  })

  it('copies the install command', async () => {
    const copied: string[] = []
    enhanceExtensionsPage(document, {
      fetch: NEVER,
      clipboard: {
        writeText: (text) => {
          copied.push(text)
          return Promise.resolve()
        },
      },
    })
    const button = query(
      '[data-extension-id="vault"] [data-field="install-command"] + [data-copy-button]',
      HTMLButtonElement,
    )
    expect(button.getAttribute('aria-label')).toBe('Copy install-command')
    button.click()
    await new Promise((resolve) => {
      setTimeout(resolve, 0)
    })
    expect(copied).toEqual(['openwaggle extensions install npm:vault'])
    expect(button.textContent).toBe('Copied')
  })

  it('closes an open install panel on Escape', () => {
    enhanceExtensionsPage(document, { fetch: NEVER })
    const panel = query('[data-extension-id="vault"] details', HTMLDetailsElement)
    panel.open = true
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(panel.open).toBe(false)
  })

  it('does nothing on a page without the list markup', () => {
    document.body.innerHTML = '<main></main>'
    expect(enhanceExtensionsPage(document, { fetch: NEVER })).toBeNull()
  })
})
