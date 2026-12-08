import { TERMINAL } from '@shared/constants/resource-limits'
import type { TerminalReadinessSnapshot } from '@shared/types/terminal'
import type { Terminal } from '@xterm/xterm'
import { useEffect, useRef, useState } from 'react'
import { api } from '@/shared/lib/ipc'
import { createTerminalViewport } from '../lib/create-terminal-viewport'
import { observeTerminalAppearance } from '../lib/terminal-appearance'
import { createTerminalAttachSnapshotApplier } from '../lib/terminal-attach-snapshot'
import { createTerminalClipboardController } from '../lib/terminal-clipboard-controller'
import { createTerminalCustomKeyHandler } from '../lib/terminal-custom-key-handler'
import { terminalEventMatchesOwner } from '../lib/terminal-event-owner-alias'
import { ensureTerminalSymbolsFont } from '../lib/terminal-fonts'
import { createTerminalGeometryController } from '../lib/terminal-geometry-controller'
import { createTerminalInputReleaseHandler } from '../lib/terminal-input-attachment'
import { terminalInputDispatcher } from '../lib/terminal-input-dispatcher'
import { createTerminalOutputDelivery } from '../lib/terminal-output-delivery'
import { useTerminalPaneActions, type TerminalRestartOptions } from '../lib/terminal-pane-actions'
import { connectTerminalInput } from '../lib/terminal-replay-input-guard'
import { acquireTerminalSurfaceLease } from '../lib/terminal-surface-lease'
import { createTerminalPaneOpener, type TerminalPaneOpenReason } from '../lib/terminal-pane-open'
import { createTerminalPaneRestarter } from '../lib/terminal-pane-restart'
import { terminalPtyDimensions } from '../lib/terminal-pty-dimensions'
import { resetTerminalOutput } from '../lib/write-terminal-output'
import { useTerminalStore } from '../state/terminal-store'
import type { TerminalPaneSessionOptions, TerminalPaneStatus } from './terminal-pane-session-model'

const INITIAL_DIMS = { cols: TERMINAL.DEFAULT_COLS, rows: TERMINAL.DEFAULT_ROWS }

export function useTerminalPaneSession(options: TerminalPaneSessionOptions) {
  const {
    ownerKey,
    terminalId,
    cwd,
    launchEnv,
    projectRoot,
    containerRef,
    onSearchAddon,
    onActivateLink,
  } = options
  const termRef = useRef<Terminal | null>(null)
  const dimsRef = useRef<{ cols: number; rows: number }>(INITIAL_DIMS)
  const attachedRef = useRef(false)
  const restartRef = useRef<((next?: TerminalRestartOptions) => Promise<void>) | null>(null)
  const sendInputNowRef = useRef<(() => Promise<void>) | null>(null)
  const pasteRef = useRef<(() => Promise<void>) | null>(null)
  const onSearchAddonRef = useRef(onSearchAddon)
  const onActivateLinkRef = useRef(onActivateLink)
  const [status, setStatus] = useState<TerminalPaneStatus>('ready')
  // The status the pane shows, for code that reads it outside a render (the opener).
  const shownStatusRef = useRef<TerminalPaneStatus>('ready')
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [readiness, setReadiness] = useState<TerminalReadinessSnapshot | null>(null)
  const [inputWaiting, setInputWaiting] = useState(false)
  const [inputError, setInputError] = useState<string | null>(null)
  const [selectionText, setSelectionText] = useState('')
  useEffect(() => {
    onSearchAddonRef.current = onSearchAddon
    onActivateLinkRef.current = onActivateLink
  })

  useEffect(() => {
    const container = containerRef.current
    if (container === null) return
    let cleanedUp = false
    let openStarted = false
    // The shell exited or was closed. A reattach would start a new one behind the banner, so
    // only Restart starts it again.
    let shellEnded = false
    const releaseSurfaceLease = acquireTerminalSurfaceLease(ownerKey, terminalId)
    const inputClient = terminalInputDispatcher.acquire(ownerKey, terminalId)
    // A function, so the input status listener can call it on subscribe: the shared input state
    // may still say the shell is gone from an earlier mount, and nothing opened yet then.
    function reattach(reason: TerminalPaneOpenReason = 'reattach') {
      if (openStarted && !cleanedUp && !shellEnded) openAndApply(reason)
    }
    const unsubscribeInputStatus = inputClient.subscribe((snapshot) => {
      if (cleanedUp) return
      setInputWaiting(snapshot.waiting)
      setInputError(snapshot.error)
      // Typing found no shell: the Session Host restarted under the pane. Learn how it ended.
      if (snapshot.shellGone) reattach()
    })

    // Start loading the bundled symbol-only face before xterm resolves its font
    // stack. Text still comes from the user's selected terminal font; the face
    // only fills private-use prompt glyphs and a loading completion refits once.
    void ensureTerminalSymbolsFont()
    const { term, fitAddon, searchAddon, linkProvider } = createTerminalViewport({
      container,
      cwd,
      projectRoot,
      platform: navigator.userAgent,
      onActivateLink: (target) => onActivateLinkRef.current(target),
    })
    const outputDelivery = createTerminalOutputDelivery({
      ownerKey,
      terminalId,
      terminal: term,
      acknowledge: (...acknowledgement) => api.acknowledgeTerminalOutput(...acknowledgement),
    })
    termRef.current = term

    const clipboard = createTerminalClipboardController({
      terminal: term,
      platform: navigator.userAgent,
      readText: () => api.readFromClipboard(),
      writeText: (text) => api.copyToClipboard(text),
      enqueuePaste: inputClient.enqueueAsync,
      onError: (error) => {
        if (!cleanedUp) {
          setInputError(error instanceof Error ? error.message : 'Clipboard could not be pasted.')
        }
      },
    })
    pasteRef.current = clipboard.paste

    const applySnapshot = createTerminalAttachSnapshotApplier({
      ownerKey,
      terminalId,
      outputDelivery,
      setReadiness,
    })

    const showStatus = (next: TerminalPaneStatus) => {
      shownStatusRef.current = next
      setStatus(next)
    }
    const markRunning = () => {
      shellEnded = false
      useTerminalStore.getState().clearExit(ownerKey, terminalId)
      setErrorMessage(null)
      showStatus('ready')
    }
    const openAndApply = createTerminalPaneOpener({
      ownerKey,
      terminalId,
      cwd,
      launchEnv,
      terminal: term,
      inputClient,
      isDisposed: () => cleanedUp,
      resetOutput: () => outputDelivery.reset(),
      applySnapshot,
      setAttached: (attached) => {
        attachedRef.current = attached
      },
      synchronizeGeometry: () => geometry.synchronize(),
      clearSelection: () => setSelectionText(''),
      onCwdMissing: () => showStatus('cwd-missing'),
      showsFailedOpen: () => shownStatusRef.current === 'error',
      clearFailedOpen: markRunning,
      onError: (message) => {
        setErrorMessage(message)
        showStatus('error')
      },
      onReattached: markRunning,
      onEnded: () => {
        shellEnded = true
      },
    })
    const startOpen = () => {
      if (openStarted || cleanedUp) return
      openStarted = true
      openAndApply('mount')
    }

    const geometry = createTerminalGeometryController({
      container,
      fit: () => {
        fitAddon.fit()
        dimsRef.current = terminalPtyDimensions(term)
      },
      isAttached: () => attachedRef.current,
      isDisposed: () => cleanedUp,
      isOpenStarted: () => openStarted,
      open: startOpen,
      resize: () => {
        const { cols, rows } = terminalPtyDimensions(term)
        void api.resizeTerminal(ownerKey, terminalId, cols, rows).catch(() => undefined)
      },
      resizeDebounceMs: TERMINAL.RESIZE_DEBOUNCE_MS,
    })
    geometry.synchronize()
    const disposeAppearance = observeTerminalAppearance(term, geometry.synchronize)

    const stopInput = connectTerminalInput(term, outputDelivery.isReplaying, inputClient.enqueue)
    term.attachCustomKeyEventHandler(
      createTerminalCustomKeyHandler({
        enqueueInput: inputClient.enqueue,
        handleClipboardKey: clipboard.handleKey,
        platform: navigator.userAgent,
      }),
    )
    term.onSelectionChange(() => {
      setSelectionText(term.getSelection())
    })

    const unsubscribe = api.onTerminalEvent((payload) => {
      if (
        !terminalEventMatchesOwner(ownerKey, payload.ownerKey) ||
        payload.terminalId !== terminalId
      ) {
        return
      }
      const { event } = payload
      if (event.type === 'reattach-required') {
        reattach('refusal' in event ? 'reattach-after-refusal' : 'reattach')
        return
      }
      if (event.type === 'output') {
        outputDelivery.write(event)
        return
      }
      if (event.type === 'cleared') {
        outputDelivery.clear(event.outputGeneration)
        resetTerminalOutput(term)
        setSelectionText('')
        return
      }
      if (event.type === 'readiness') {
        setReadiness(event.readiness)
        if (event.readiness.phase === 'ready') {
          inputClient.markReady(event.readiness, event.inputIncarnation)
        }
        return
      }
      if (event.type === 'closed') {
        shellEnded = true
        attachedRef.current = false
        setReadiness(null)
        showStatus('stopped')
        inputClient.markUnavailable()
      }
      if (event.type === 'exited') {
        shellEnded = true
        inputClient.markUnavailable()
      }
      useTerminalStore.getState().applyRuntimeEvent(ownerKey, terminalId, event)
    })

    restartRef.current = createTerminalPaneRestarter({
      ownerKey,
      terminalId,
      cwd,
      launchEnv,
      terminal: term,
      inputClient,
      dimensions: () => dimsRef.current,
      isDisposed: () => cleanedUp,
      isAttached: () => attachedRef.current,
      setAttached: (attached) => {
        attachedRef.current = attached
      },
      resetOutput: () => outputDelivery.reset(),
      applySnapshot,
      synchronizeGeometry: () => geometry.synchronize(),
      clearSelection: () => setSelectionText(''),
      onCwdMissing: () => showStatus('cwd-missing'),
      onRunning: markRunning,
    })

    sendInputNowRef.current = createTerminalInputReleaseHandler(
      inputClient,
      (incarnation) => api.sendTerminalInputNow(ownerKey, terminalId, incarnation),
      () => !cleanedUp,
    )

    onSearchAddonRef.current(searchAddon)

    return () => {
      cleanedUp = true
      attachedRef.current = false
      outputDelivery.acknowledgePending()
      restartRef.current = null
      sendInputNowRef.current = null
      pasteRef.current = null
      geometry.dispose()
      stopInput()
      disposeAppearance()
      linkProvider.dispose()
      unsubscribe()
      unsubscribeInputStatus()
      inputClient.release()
      onSearchAddonRef.current(null)
      termRef.current = null
      // Deferred detach keeps events alive across drawer/side-panel moves; it never closes.
      releaseSurfaceLease()
      term.dispose()
    }
  }, [ownerKey, terminalId, cwd, launchEnv, projectRoot, containerRef])

  const actions = useTerminalPaneActions({
    terminalRef: termRef,
    restartRef,
    sendInputNowRef,
    pasteRef,
    setInputError,
    setSelectionText,
  })

  return {
    status,
    errorMessage,
    readiness,
    inputWaiting,
    inputError,
    ...actions,
    selectionText,
  }
}
