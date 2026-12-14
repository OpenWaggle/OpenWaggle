import { describe, expect, it, vi } from 'vitest'
import { HostShellUnboundError, hasFunctions, hostShellSlot } from '../host-shell-slot'

interface Greeter {
  readonly greet: () => string
}
const isGreeter = hasFunctions<Greeter>('greet')
const acceptsAnyObject = (_value: unknown): _value is object => true

describe('a Host shell slot (ADR 0084)', () => {
  it('throws until its composition root binds it', () => {
    const slot = hostShellSlot('greeter for the unbound case', isGreeter)

    expect(() => slot.current()).toThrow(HostShellUnboundError)
    expect(() => slot.current()).toThrow(
      /greeter for the unbound case was read before it was bound/,
    )

    slot.bind({ greet: () => 'hello' })
    expect(slot.current().greet()).toBe('hello')
  })

  it('reads a binding without the members it calls as unbound', () => {
    const slot = hostShellSlot('greeter for the shape case', isGreeter)
    // Another copy of the slot, such as an older one in a lazy module file, bound something else.
    hostShellSlot('greeter for the shape case', acceptsAnyObject).bind({})

    expect(() => slot.current()).toThrow(HostShellUnboundError)
  })

  it('keeps one binding per process across copies of the slot module', async () => {
    const first = await import('../app-lifecycle')
    first.bindHostAppLifecycle({
      version: () => '7.7.7-copy',
      isPackaged: () => true,
      commandLine: { hasSwitch: () => false, getSwitchValue: () => '' },
    })
    vi.resetModules()
    // A lazy module file or a reset test graph evaluates the slot module again.
    const second = await import('../app-lifecycle')

    expect(second).not.toBe(first)
    expect(second.appLifecycle.version()).toBe('7.7.7-copy')
    expect(second.appLifecycle.isPackaged()).toBe(true)
  })
})
