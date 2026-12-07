import { hostHandle } from './typed-ipc'

export function registerSkillsHandlers() {
  // A project's AGENTS.md files are read where the project lives (ADR 0079).
  hostHandle('standards:get-status')

  hostHandle('standards:get-effective-agents')

  hostHandle('skills:list')

  hostHandle('skills:set-enabled')

  hostHandle('skills:get-preview')
}
