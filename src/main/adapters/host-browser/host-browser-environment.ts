import { getSafeChildEnv, readEnvironmentVariables } from '../../env'

/**
 * What the Host's browser children get besides the safe base, the downloader and the browser
 * alike: the proxy a server reaches the internet through, and on Windows the folders Node and
 * Chrome need. No other variable of the Host's environment, such as its keys, reaches them.
 */
const HOST_BROWSER_ENVIRONMENT_VARIABLES = [
  'HTTPS_PROXY',
  'https_proxy',
  'HTTP_PROXY',
  'http_proxy',
  'NO_PROXY',
  'no_proxy',
  'SystemRoot',
  'USERPROFILE',
  'LOCALAPPDATA',
  'APPDATA',
] as const

/**
 * The download mirror Playwright documents, how long it waits to connect, and the certificates a
 * TLS-inspecting proxy or a private mirror is trusted with: Node and Electron run as Node add the
 * ones `NODE_EXTRA_CA_CERTS` names. `SSL_CERT_FILE` is not passed: Node reads it only with
 * `--use-openssl-ca`, which the installer does not run with, so it would change nothing.
 */
const INSTALLER_ENVIRONMENT_VARIABLES = [
  'PLAYWRIGHT_DOWNLOAD_HOST',
  'PLAYWRIGHT_CHROMIUM_DOWNLOAD_HOST',
  'PLAYWRIGHT_DOWNLOAD_CONNECTION_TIMEOUT',
  'NODE_EXTRA_CA_CERTS',
] as const

/** The headless browser's environment (host-headless-browser-launch.ts). */
export function hostBrowserEnvironment() {
  return { ...getSafeChildEnv(), ...readEnvironmentVariables(HOST_BROWSER_ENVIRONMENT_VARIABLES) }
}

/** The installer child's environment: the browser's, and the download mirror settings. */
export function hostBrowserInstallerEnvironment() {
  return {
    ...hostBrowserEnvironment(),
    ...readEnvironmentVariables(INSTALLER_ENVIRONMENT_VARIABLES),
  }
}
