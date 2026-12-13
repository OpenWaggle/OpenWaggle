// The config of the reused-worker fixtures (reused-worker-isolation.integration.test.ts), copied
// beside them into a scratch directory and run there. The test passes its choices in the
// environment: the setup files (JSON), the test environment, and the repository root, whose files
// the jsdom run loads through the Vite server, which serves only allowed directories.
const setupFiles: unknown = JSON.parse(process.env.REUSED_WORKER_SETUP_FILES ?? '[]')
const repositoryRoot = process.env.REUSED_WORKER_REPOSITORY_ROOT ?? ''

export default {
  server: { fs: { allow: [process.cwd(), repositoryRoot] } },
  test: {
    globals: true,
    isolate: false,
    maxWorkers: 1,
    setupFiles: Array.isArray(setupFiles) ? setupFiles : [],
    environment: process.env.REUSED_WORKER_ENVIRONMENT === 'jsdom' ? 'jsdom' : 'node',
  },
}
