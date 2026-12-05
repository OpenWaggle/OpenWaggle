// A Pi extension in TypeScript-only syntax (an interface, a type alias, annotations and a generic),
// which Pi can load only through jiti's Babel transform. It registers `typescript_tool`, which
// answers `typescript-tool greets <name>`. The Pi main bundle smoke loads it from a file inside a
// bundled session (scripts/support/pi-main-bundle-extension-file-smoke.ts).
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent'
import { Type } from 'typebox'

interface Greeting {
  readonly verb: string
}

type Named<Value> = Value & { readonly name: string }

const GREETING: Greeting = { verb: 'greets' }

function greet<Value extends Greeting>(greeting: Named<Value>) {
  return `typescript-tool ${greeting.verb} ${greeting.name}`
}

export default function typescriptTool(pi: ExtensionAPI) {
  pi.registerTool({
    name: 'typescript_tool',
    label: 'TypeScript tool',
    description: 'Greets the name it is given.',
    parameters: Type.Object({ name: Type.String() }),
    execute: (_toolCallId: string, params) =>
      Promise.resolve({
        content: [{ type: 'text', text: greet({ ...GREETING, name: params.name }) }],
        details: {},
      }),
  })
}
