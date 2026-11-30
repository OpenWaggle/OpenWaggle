/**
 * Pierre's diff worker, started through this module rather than from its own URL.
 *
 * `@pierre/diffs` 1.6's worker loads its Shiki highlighter chunk on demand, and that chunk imports
 * `worker.js` back. Started directly, the dev server serves the worker's own script at
 * `worker.js?worker_file&type=module` and the chunk's import at `worker.js?v=…`, so the module ran
 * twice: the second copy never got `initialize` and answered every request again with an error
 * ("Theme "pierre-dark" has not been resolved"). Imported from here, both resolve to one module, in
 * development as in the production build.
 */
import '@pierre/diffs/worker/worker.js'
