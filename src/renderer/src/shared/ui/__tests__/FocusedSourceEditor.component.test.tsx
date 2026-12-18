import { render } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FocusedSourceEditor } from '../FocusedSourceEditor'

const readFromClipboard = vi.hoisted(() => vi.fn<() => Promise<string>>())

vi.mock('@/shared/lib/ipc', () => ({ api: { readFromClipboard } }))

interface PierreEditorOptions {
  readonly clipboard?: { readonly readText: (type?: string) => Promise<string> | string }
}

const pierreMocks = vi.hoisted(() => ({
  highlighterOptions: vi.fn(),
  createEditor: vi.fn<(type: 'file', options: object) => unknown>(),
  editorOptions: vi.fn<(options: PierreEditorOptions) => void>(),
  setRenderOptions: vi.fn(async () => undefined),
  syntaxTheme: {
    shikiTheme: 'dark-plus',
    variant: 'dark',
  },
}))

vi.mock('@pierre/diffs/edit', () => ({
  Editor: class Editor {
    constructor(_type: string, options: PierreEditorOptions) {
      pierreMocks.editorOptions(options)
    }
  },
}))

vi.mock('@pierre/diffs/react', () => ({
  EditProvider: ({
    children,
    createEditor,
  }: {
    children: ReactNode
    createEditor: (type: 'file', options: object) => unknown
  }) => {
    pierreMocks.createEditor.mockImplementation(createEditor)
    return children
  },
  File: () => null,
  Virtualizer: ({ children }: { children: ReactNode }) => children,
  useWorkerPool: () => ({ setRenderOptions: pierreMocks.setRenderOptions }),
  WorkerPoolContextProvider: ({
    children,
    highlighterOptions,
  }: {
    children: ReactNode
    highlighterOptions: unknown
  }) => {
    pierreMocks.highlighterOptions(highlighterOptions)
    return children
  },
}))

vi.mock('@/shared/hooks/useSyntaxTheme', () => ({
  useSyntaxTheme: () => pierreMocks.syntaxTheme,
}))

vi.mock('@/shared/lib/syntax/pierre-syntax-runtime', () => ({
  pierreLanguageId: (language: string) => language,
}))

describe('FocusedSourceEditor', () => {
  beforeEach(() => {
    pierreMocks.highlighterOptions.mockClear()
    pierreMocks.editorOptions.mockClear()
    pierreMocks.createEditor.mockReset()
    readFromClipboard.mockReset()
    pierreMocks.setRenderOptions.mockClear()
    pierreMocks.syntaxTheme.shikiTheme = 'dark-plus'
    pierreMocks.syntaxTheme.variant = 'dark'
  })

  it('initializes Pierre with the active Syntax theme', () => {
    render(
      <FocusedSourceEditor
        source="const value = 42"
        path="src/example.ts"
        language="typescript"
        cacheKey="/project\u0000src/example.ts\u0000revision-1"
        wordWrap={false}
        ariaLabel="Edit src/example.ts"
        onChange={() => undefined}
        onSave={() => undefined}
      />,
    )

    expect(pierreMocks.highlighterOptions).toHaveBeenCalledWith({
      langs: ['typescript'],
      theme: 'dark-plus',
      // Editable files keep their highlighted DOM when edit mode starts (@pierre/diffs 1.7).
      useTokenTransformer: true,
    })
    expect(pierreMocks.setRenderOptions).toHaveBeenCalledWith({
      theme: 'dark-plus',
      useTokenTransformer: true,
    })
  })

  it('updates the mounted Pierre worker when the active Syntax theme changes', () => {
    const props = {
      source: 'const value = 42',
      path: 'src/example.ts',
      language: 'typescript',
      cacheKey: '/project\u0000src/example.ts\u0000revision-1',
      wordWrap: false,
      ariaLabel: 'Edit src/example.ts',
      onChange: () => undefined,
      onSave: () => undefined,
    } as const
    const view = render(<FocusedSourceEditor {...props} />)

    pierreMocks.setRenderOptions.mockClear()
    pierreMocks.syntaxTheme.shikiTheme = 'github-light'
    pierreMocks.syntaxTheme.variant = 'light'
    view.rerender(<FocusedSourceEditor {...props} />)

    expect(pierreMocks.setRenderOptions).toHaveBeenCalledWith({
      theme: 'github-light',
      useTokenTransformer: true,
    })
  })

  it('pastes from the system clipboard through the desktop bridge', async () => {
    // The main window's permission policy denies navigator.clipboard reads.
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { readText: vi.fn().mockRejectedValue(new Error('Read permission denied.')) },
    })
    readFromClipboard.mockResolvedValue('pasted text')
    render(
      <FocusedSourceEditor
        source="const value = 42"
        path="src/example.ts"
        language="typescript"
        cacheKey="/project\u0000src/example.ts\u0000revision-1"
        wordWrap={false}
        ariaLabel="Edit src/example.ts"
        onChange={() => undefined}
        onSave={() => undefined}
      />,
    )

    pierreMocks.createEditor('file', {})
    const clipboard = pierreMocks.editorOptions.mock.calls.at(0)?.at(0)?.clipboard

    await expect(Promise.resolve(clipboard?.readText())).resolves.toBe('pasted text')
    await expect(
      Promise.resolve(clipboard?.readText('application/x-multi-selection')),
    ).resolves.toBe('')
    expect(readFromClipboard).toHaveBeenCalledOnce()
  })
})
