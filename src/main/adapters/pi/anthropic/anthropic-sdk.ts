/**
 * `@anthropic-ai/sdk` in the main bundle: the main build resolves Pi's imports of it here
 * (scripts/vite/anthropic-bedrock-lazy-modules.ts), so the bundle holds no Anthropic SDK. Pi
 * imports it only from its Anthropic Messages module, which it loads with `import()` on the first
 * request to such a model, so this module, and the file it requires, load then and never at
 * startup. That module subclasses the class at its top level (`class PiAnthropic extends
 * Anthropic`), which reads the class's `prototype` there, so a class that loaded the file on its
 * first use would load it at the same moment: the export is the SDK's own class, and subclassing,
 * its statics (`Anthropic.APIError` for `instanceof`) and its instances are the package's.
 *
 * It exports what Pi imports (ANTHROPIC_SDK_IMPORTS): an import of any other name fails the main
 * build.
 */
import { loadAnthropicModule } from './anthropic-module'

const { default: Anthropic } = loadAnthropicModule()

export default Anthropic
