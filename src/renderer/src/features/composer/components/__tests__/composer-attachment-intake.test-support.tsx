import { act, fireEvent, screen, waitFor } from '@testing-library/react'
import { expect, vi } from 'vitest'
import { Button } from '@/shared/ui/Button'
import { renderWithQueryClient } from '@/test-utils/query-test-utils'
import { useComposerStore } from '../../state/composer-store'
import { Composer } from '../Composer'

export function prepared(name: string, kind: 'file' | 'image' | 'text') {
  return {
    id: `attachment-${name}`,
    kind,
    origin: 'user-file' as const,
    name,
    path: `/repo/${name}`,
    mimeType: kind === 'image' ? 'image/png' : 'text/plain',
    sizeBytes: 4,
    extractedText: '',
  }
}

export function deferred<Value>() {
  let resolve: (value: Value) => void = () => undefined
  let reject: (cause: Error) => void = () => undefined
  const promise = new Promise<Value>((settle, fail) => {
    resolve = settle
    reject = fail
  })
  return { promise, resolve, reject }
}

/** jsdom has no ClipboardEvent, so the test gives one the shape Chromium uses. */
/** Pastes `text`, or with none a clipboard that holds only an image. */
export function pasteIntoComposer(text = '') {
  const event = new ClipboardEvent('paste', { bubbles: true, cancelable: true })
  Object.defineProperty(event, 'clipboardData', {
    value: {
      files: [],
      getData: (type: string) => (type === 'text/plain' ? text : ''),
      items: [],
      types: text ? ['text/plain'] : ['Files'],
    },
  })
  fireEvent(messageInput(), event)
}

export function messageInput() {
  return screen.getByRole('textbox', { name: 'Message input' })
}

export function pickFiles(files: readonly File[]) {
  fireEvent.change(screen.getByLabelText('Attach files'), { target: { files } })
}

export function dropOnComposer(files: readonly File[]) {
  const zone = screen.getByRole('region', { name: 'Composer file drop zone' })
  fireEvent.drop(zone, { dataTransfer: { files, types: ['Files'] } })
}

export function attachedNames() {
  return useComposerStore.getState().attachments.map(({ name }) => name)
}

const MOUNT_TIMEOUT_MS = 5_000

/** Renders the composer and waits for its own focus on mount, so a test's focus is not taken. */
export async function renderComposer() {
  renderWithQueryClient(
    <>
      <Button type="button">Elsewhere</Button>
      <Composer onSend={vi.fn()} onEnqueue={vi.fn()} onCancel={vi.fn()} isLoading={false} />
    </>,
  )
  // A first composer mount is slow under a busy full run.
  await waitFor(() => expect(messageInput()).toHaveFocus(), { timeout: MOUNT_TIMEOUT_MS })
}

export function focusOutsideComposer() {
  const elsewhere = screen.getByRole('button', { name: 'Elsewhere' })
  act(() => elsewhere.focus())
  return elsewhere
}

/** jsdom has no ClipboardEvent, so the tests give one the shape Chromium uses. */
export function installClipboardEvent() {
  Range.prototype.getBoundingClientRect = () => new DOMRect()
  if (typeof globalThis.ClipboardEvent === 'undefined') {
    Object.defineProperty(globalThis, 'ClipboardEvent', {
      configurable: true,
      value: class extends Event {},
    })
  }
}
