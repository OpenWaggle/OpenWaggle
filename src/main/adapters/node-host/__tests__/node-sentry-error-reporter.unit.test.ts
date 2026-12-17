import { createEnvelope, type ErrorEvent } from '@sentry/core'
import type { NodeOptions } from '@sentry/node'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const sentry = vi.hoisted(() => {
  const integration = (name: string) => (options?: unknown) => ({ name, options })
  const transportSend = vi.fn(async (_envelope: unknown) => ({ statusCode: 200 }))
  return {
    init: vi.fn(),
    captureException: vi.fn(),
    flush: vi.fn(async (_timeout?: number) => true),
    transportSend,
    makeNodeTransport: vi.fn(() => ({ send: transportSend, flush: vi.fn(async () => true) })),
    dedupeIntegration: integration('Dedupe'),
    eventFiltersIntegration: integration('EventFilters'),
    linkedErrorsIntegration: integration('LinkedErrors'),
    onUncaughtExceptionIntegration: integration('OnUncaughtException'),
    onUnhandledRejectionIntegration: integration('OnUnhandledRejection'),
  }
})

vi.mock('@sentry/node', () => sentry)

import {
  createNodeSentryOptions,
  startNodeSentryErrorReporter,
} from '../node-sentry-error-reporter'

const HANDLED = { type: 'generic', handled: true }

function reporterInput(isEnabled: () => boolean) {
  return {
    process: 'session-host' as const,
    release: 'openwaggle@1.0.0-beta.54',
    environment: 'beta',
    homeDirectory: '/home/alice',
    temporaryDirectory: '/tmp',
    isEnabled,
    operatingSystem: { name: 'Linux', version: '6.8.0' },
    arch: 'x64',
  }
}

function handledErrorEvent() {
  return {
    type: undefined,
    exception: {
      values: [
        { type: 'Error', value: 'Could not read /home/alice/repo/secret.ts', mechanism: HANDLED },
      ],
    },
    user: { ip_address: '203.0.113.7' },
  } satisfies ErrorEvent
}

function integrationNames(options: NodeOptions) {
  return (Array.isArray(options.integrations) ? options.integrations : []).map((item) => item.name)
}

function errorEnvelope(event: ErrorEvent) {
  return createEnvelope({}, [[{ type: 'event' }, event]])
}

describe('the Node Host error reporter (ADR 0090)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('posts to the OpenWaggle tunnel with error-only integrations, as the desktop app does', () => {
    const options = createNodeSentryOptions(reporterInput(() => true))

    expect(options).toMatchObject({
      dsn: 'https://openwaggle@openwaggle.ai/1',
      tunnel: 'https://openwaggle.ai/api/v1/errors',
      release: 'openwaggle@1.0.0-beta.54',
      environment: 'beta',
      defaultIntegrations: false,
      maxBreadcrumbs: 0,
      includeLocalVariables: false,
      sendClientReports: false,
      enableOpenTelemetrySetup: false,
      initialScope: { tags: { 'openwaggle.process': 'session-host' } },
    })
    expect(integrationNames(options)).toEqual([
      'EventFilters',
      'LinkedErrors',
      'Dedupe',
      'OnUncaughtException',
      'OnUnhandledRejection',
    ])
  })

  it('only captures uncaught failures, leaving the Host running to its failure policy', () => {
    const options = createNodeSentryOptions(reporterInput(() => true))
    const integrations = Array.isArray(options.integrations) ? options.integrations : []
    const optionsOf = (name: string) =>
      Reflect.get(integrations.find((item) => item.name === name) ?? {}, 'options')
    const exit = vi.spyOn(process, 'exit').mockImplementation((code) => {
      throw new Error(`exit ${String(code)}`)
    })

    try {
      expect(optionsOf('OnUnhandledRejection')).toEqual({ mode: 'none' })
      const onFatalError: unknown = Reflect.get(
        optionsOf('OnUncaughtException') ?? {},
        'onFatalError',
      )
      expect(typeof onFatalError).toBe('function')
      if (typeof onFatalError === 'function') onFatalError(new Error('thrown'))
      expect(exit).not.toHaveBeenCalled()
    } finally {
      exit.mockRestore()
    }
  })

  it('drops every report while Usage statistics are off, and scrubs one it sends', async () => {
    let enabled = false
    const options = createNodeSentryOptions(reporterInput(() => enabled))
    const hint = { data: { openwaggleReportedOrigin: 'application' } }

    expect(await options.beforeSend?.(handledErrorEvent(), hint)).toBeNull()

    enabled = true
    expect(await options.beforeSend?.(handledErrorEvent(), hint)).toEqual({
      type: undefined,
      exception: {
        values: [{ type: 'Error', value: 'Could not read ~/repo/secret.ts', mechanism: HANDLED }],
      },
      tags: { 'openwaggle.error_origin': 'application' },
    })
  })

  it('sends only the events it scrubbed, and nothing once reporting is off', async () => {
    let enabled = true
    const options = createNodeSentryOptions(reporterInput(() => enabled))
    const makeTransport = options.transport
    if (!makeTransport) throw new Error('Expected the gated transport.')
    const transport = makeTransport({
      url: 'https://openwaggle.ai/api/v1/errors',
      recordDroppedEvent: vi.fn(),
    })
    const scrubbed = await options.beforeSend?.(handledErrorEvent(), {})
    if (!scrubbed) throw new Error('Expected a scrubbed event.')

    await transport.send(errorEnvelope(handledErrorEvent()))
    expect(sentry.transportSend).not.toHaveBeenCalled()
    await transport.send(errorEnvelope(scrubbed))
    expect(sentry.transportSend).toHaveBeenCalledOnce()
    enabled = false
    await transport.send(errorEnvelope(scrubbed))
    expect(sentry.transportSend).toHaveBeenCalledOnce()
  })

  it('starts the SDK and reports with the origin its caller gave', async () => {
    const reporter = startNodeSentryErrorReporter(reporterInput(() => true))
    const error = new Error('boom')

    reporter.captureException(error, 'application')
    await reporter.flush(10)

    expect(sentry.init).toHaveBeenCalledOnce()
    expect(sentry.captureException).toHaveBeenCalledWith(error, {
      data: { openwaggleReportedOrigin: 'application' },
    })
    expect(sentry.flush).toHaveBeenCalledWith(10)
  })
})
