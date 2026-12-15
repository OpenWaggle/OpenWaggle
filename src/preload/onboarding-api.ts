import { invoke } from './electron-transport'

/**
 * The Welcome screen's onboarding: the optional "How did you hear about OpenWaggle?" question and
 * the first-run checklist. Kept beside api.ts for its line budget.
 */
export const onboardingApi = {
  getUsageStatisticsHeardFromQuestion: invoke('app:get-usage-statistics-heard-from-question'),
  answerUsageStatisticsHeardFrom: invoke('app:answer-usage-statistics-heard-from'),
  detectOllama: invoke('first-run:detect-ollama'),
  connectOllama: invoke('first-run:connect-ollama'),
  prepareSampleProject: invoke('first-run:prepare-sample-project'),
}
