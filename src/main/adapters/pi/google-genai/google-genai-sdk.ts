/**
 * `@google/genai` in the main bundle: the main build resolves Pi's imports of it here
 * (scripts/vite/main-lazy-modules.ts), so the bundle holds no Google GenAI SDK. Pi imports it only
 * from its Gemini and Vertex AI modules, which it loads with `import()` on the first request to
 * such a model, and reads the enums as those modules load, so this module, and the file it
 * requires, load then and never at startup.
 *
 * It exports what Pi imports (GOOGLE_GENAI_SDK_IMPORTS): an import of any other name fails the
 * main build.
 */
import { loadGoogleGenAiModule } from './google-genai-module'

export const {
  GoogleGenAI,
  ResourceScope,
  FinishReason,
  FunctionCallingConfigMode,
  ThinkingLevel,
} = loadGoogleGenAiModule()
