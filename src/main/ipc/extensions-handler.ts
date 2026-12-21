import { hostHandle } from './typed-ipc'

export function registerExtensionsHandlers() {
  hostHandle('extensions:list-packages')

  hostHandle('extensions:list-contributions')

  hostHandle('extensions:propose-package-write')

  hostHandle('extensions:apply-package-write')

  hostHandle('extensions:propose-package-remove')

  hostHandle('extensions:apply-package-remove')

  hostHandle('extensions:set-enabled')

  hostHandle('extensions:set-project-disabled')

  hostHandle('extensions:install')

  hostHandle('extensions:update')

  hostHandle('extensions:uninstall')

  hostHandle('extensions:list-installed')
}
