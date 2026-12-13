// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { CODE_COPY_CLASS, enhanceDocsCodeCopy } from '../docs-code-copy'
import { INSTALL_COMMAND } from '../install-command'
import { browserBeaconEnvironment } from '../usage-beacon'

describe('copied install commands in the browser', () => {
  it('hands the code of the block whose Copy button was clicked to the beacon, and nothing else', () => {
    document.body.innerHTML = `<article class="prose-docs"><p>Run:</p><pre><code>${INSTALL_COMMAND}\n</code></pre></article>`
    enhanceDocsCodeCopy(document, { writeText: vi.fn(async () => undefined) })
    const copied: string[] = []
    browserBeaconEnvironment().onCodeCopied((code) => copied.push(code))

    document.querySelector('p')?.click()
    document.querySelector<HTMLButtonElement>(`.${CODE_COPY_CLASS}`)?.click()

    expect(copied).toEqual([INSTALL_COMMAND])
  })
})
