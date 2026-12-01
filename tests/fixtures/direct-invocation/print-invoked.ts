// Prints whether this script is the one the runtime was started with, as scripts decide it.
import { isInvokedDirectly } from '../../../scripts/support/direct-invocation.ts'

console.log(String(isInvokedDirectly(import.meta.url)))
