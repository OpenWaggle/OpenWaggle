/**
 * Turns one completed UTC day of observations into the events the endpoint accepts. Everything a
 * report needs to say about the Install over time (first report, install age, first active day of
 * the week or month) comes from these locally kept markers, never from an identifier (ADR 0044).
 */
import {
  USAGE_STATISTICS_FEATURE_FLAGS,
  type UsageStatisticsEvent,
  type UsageStatisticsHeardFrom,
  type UsageStatisticsValue,
} from '@shared/usage-statistics/contract'
import { usageStatisticsEpochDay } from '@shared/usage-statistics/validation'
import type { UsageStatisticsInstallState } from './usage-statistics-host-state'
import type {
  UsageStatisticsDay,
  UsageStatisticsMemoryState,
} from './usage-statistics-observations'

const DAYS_PER_WEEK = 7
const INSTALL_AGE_FIRST_WEEK_MAX_DAYS = 7
const INSTALL_AGE_FIRST_MONTH_MAX_DAYS = 30
const INSTALL_AGE_FIRST_QUARTER_MAX_DAYS = 90
const INSTALL_AGE_FIRST_YEAR_MAX_DAYS = 365
const EXTENSIONS_SMALL_BUCKET_MAX = 5
const MEMORY_COUNT_FEW_MAX = 5
const MEMORY_COUNT_SOME_MAX = 20
const MEMORY_COUNT_MANY_MAX = 100
const UNDONE_SMALL_BUCKET_MAX = 5
const MONDAY_OFFSET_FROM_EPOCH = 3
const MONTH_KEY_LENGTH = 7

function epochDayOrThrow(day: string) {
  const epochDay = usageStatisticsEpochDay(day)
  if (epochDay === undefined) throw new Error(`Invalid Usage statistics day: ${day}`)
  return epochDay
}

export function usageStatisticsInstallAge(firstSeenDay: string, day: string) {
  const age = Math.max(0, epochDayOrThrow(day) - epochDayOrThrow(firstSeenDay))
  if (age <= INSTALL_AGE_FIRST_WEEK_MAX_DAYS) return '0-7d' as const
  if (age <= INSTALL_AGE_FIRST_MONTH_MAX_DAYS) return '8-30d' as const
  if (age <= INSTALL_AGE_FIRST_QUARTER_MAX_DAYS) return '31-90d' as const
  if (age <= INSTALL_AGE_FIRST_YEAR_MAX_DAYS) return '91-365d' as const
  return '>365d' as const
}

export function usageStatisticsExtensionsBucket(count: number) {
  if (count <= 0) return '0' as const
  if (count === 1) return '1' as const
  return count <= EXTENSIONS_SMALL_BUCKET_MAX ? ('2-5' as const) : ('>5' as const)
}

/** The range of a Memory count: Personal notes, or saves in the last 30 days. */
export function usageStatisticsMemoryCountBucket(count: number) {
  if (count <= 0) return '0' as const
  if (count <= MEMORY_COUNT_FEW_MAX) return '1-5' as const
  if (count <= MEMORY_COUNT_SOME_MAX) return '6-20' as const
  return count <= MEMORY_COUNT_MANY_MAX ? ('21-100' as const) : ('>100' as const)
}

export function usageStatisticsMemoryUndoneBucket(count: number) {
  if (count <= 0) return '0' as const
  if (count === 1) return '1' as const
  return count <= UNDONE_SMALL_BUCKET_MAX ? ('2-5' as const) : ('>5' as const)
}

/** Memory's `install.active` fields (#622 decision 18); a count that was not read is left out. */
function memoryProperties(memory: UsageStatisticsMemoryState | undefined) {
  if (!memory) return {}
  return {
    memory_chats: memory.notesInChats,
    memory_projects: memory.personalNotesInProjects,
    memory_provider: memory.provider,
    ...(memory.notes === undefined
      ? {}
      : { memory_notes: usageStatisticsMemoryCountBucket(memory.notes) }),
    ...(memory.saves === undefined
      ? {}
      : { memory_saves: usageStatisticsMemoryCountBucket(memory.saves) }),
    ...(memory.savesUndone === undefined
      ? {}
      : { memory_saves_undone: usageStatisticsMemoryUndoneBucket(memory.savesUndone) }),
  }
}

/** The ISO (Monday-based) week of a UTC day, as the epoch day of that week's Monday. */
function isoWeekKey(day: string) {
  const epochDay = epochDayOrThrow(day)
  const daysSinceMonday =
    (((epochDay + MONDAY_OFFSET_FROM_EPOCH) % DAYS_PER_WEEK) + DAYS_PER_WEEK) % DAYS_PER_WEEK
  return epochDay - daysSinceMonday
}

function monthKey(day: string) {
  return day.slice(0, MONTH_KEY_LENGTH)
}

function installActiveProperties(
  day: string,
  observations: UsageStatisticsDay,
  install: UsageStatisticsInstallState,
) {
  const last = install.lastActiveDay
  const properties: Record<string, UsageStatisticsValue> = {
    first_this_week: last === null || isoWeekKey(last) !== isoWeekKey(day),
    first_this_month: last === null || monthKey(last) !== monthKey(day),
    install_age: usageStatisticsInstallAge(install.firstSeenDay ?? day, day),
    entry_points: [...observations.entryPoints].sort(),
    extensions_enabled: usageStatisticsExtensionsBucket(observations.extensionsEnabled ?? 0),
  }
  for (const flag of USAGE_STATISTICS_FEATURE_FLAGS) {
    if (observations.features.includes(flag)) properties[flag] = true
  }
  return {
    ...properties,
    ...(observations.mcpServers.length > 0
      ? { mcp_servers: [...observations.mcpServers].sort() }
      : {}),
    ...(observations.skills.length > 0 ? { skills: [...observations.skills].sort() } : {}),
    ...memoryProperties(observations.memory),
  }
}

/**
 * Onboarding steps of the Install's first day, where every later step implies the earlier ones,
 * and the answer to "How did you hear about OpenWaggle?" when one was chosen.
 */
function onboardingProperties(
  firstDay: UsageStatisticsDay,
  heardFrom: UsageStatisticsHeardFrom | undefined,
) {
  return {
    provider_within_first_day: firstDay.providerConnected || firstDay.ranRun,
    run_within_first_day: firstDay.ranRun,
    project_within_first_day: firstDay.projectOpened || firstDay.ranRun,
    ...(heardFrom === undefined ? {} : { heard_from: heardFrom }),
  }
}

/** Whether the day has an event of its own, besides the Install's markers. */
function hasOwnEvents(observations: UsageStatisticsDay) {
  return (
    observations.ranRun ||
    observations.appOpened > 0 ||
    observations.updates.length > 0 ||
    observations.events.length > 0 ||
    (observations.visualizations?.length ?? 0) > 0
  )
}

/** The Run events, then the visualizations, of a day. */
function observedEvents(day: string, observations: UsageStatisticsDay) {
  return [
    // The copy is a plain object type, which a report's string-keyed properties accept; the
    // event's interface has no index signature.
    ...observations.events.map((event) => ({
      name: event.name,
      day,
      properties: { ...event.properties },
    })),
    ...(observations.visualizations ?? []).map((properties) => ({
      name: 'visualization.shown' as const,
      day,
      properties: { ...properties },
    })),
  ] satisfies UsageStatisticsEvent[]
}

export interface UsageStatisticsDayReport {
  readonly events: readonly UsageStatisticsEvent[]
  readonly includesInstallNew: boolean
  readonly includesOnboarding: boolean
  readonly includesActive: boolean
}

/** Every event one completed day sends, in a stable order. Empty when there is nothing to say. */
export function buildUsageStatisticsDayReport(input: {
  readonly day: string
  readonly observations: UsageStatisticsDay
  readonly install: UsageStatisticsInstallState
  /** The onboarding answer; only `install.onboarding` carries it. */
  readonly heardFrom?: UsageStatisticsHeardFrom
}) {
  const { day, observations, install } = input
  const events: UsageStatisticsEvent[] = []
  const includesOnboarding = !install.onboardingReported && day === install.firstSeenDay
  const includesInstallNew =
    !install.newReported && (hasOwnEvents(observations) || includesOnboarding)
  if (includesInstallNew) events.push({ name: 'install.new', day, properties: {} })
  if (includesOnboarding) {
    events.push({
      name: 'install.onboarding',
      day,
      properties: onboardingProperties(observations, input.heardFrom),
    })
  }
  if (observations.ranRun) {
    events.push({
      name: 'install.active',
      day,
      properties: installActiveProperties(day, observations, install),
    })
  }
  for (let opened = 0; opened < observations.appOpened; opened += 1) {
    events.push({ name: 'app.opened', day, properties: {} })
  }
  for (const previousVersion of observations.updates) {
    events.push({
      name: 'update.installed',
      day,
      properties: { previous_version: previousVersion },
    })
  }
  events.push(...observedEvents(day, observations))
  return { events, includesInstallNew, includesOnboarding, includesActive: observations.ranRun }
}
