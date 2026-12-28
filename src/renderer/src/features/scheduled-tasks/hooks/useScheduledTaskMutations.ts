import type { ScheduledTaskInput, ScheduledTaskPatch } from '@shared/types/scheduled-task'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { executeScheduledTasksCommand, scheduledTasksQueryKeys } from '@/queries/scheduled-tasks'
import { ipcErrorMessage } from '@/shared/lib/ipc-error-message'
import { useUIStore } from '@/shell/ui-store'
import {
  scheduledTaskDeletions,
  scheduledTaskEnabledChanges,
} from '../state/scheduled-task-changes'

function useInvalidateScheduledTasks() {
  const queryClient = useQueryClient()
  return () => queryClient.invalidateQueries({ queryKey: scheduledTasksQueryKeys.all })
}

/** Rejects when the tasks could not be read, so a pending change waits for a read that works. */
function useRereadScheduledTasks() {
  const queryClient = useQueryClient()
  return () =>
    queryClient.invalidateQueries({ queryKey: scheduledTasksQueryKeys.all }, { throwOnError: true })
}

function showFailure(action: string, error: unknown) {
  useUIStore.getState().showToast(`Could not ${action}: ${ipcErrorMessage(error)}`, 'error')
}

/** A retried create must not schedule the same work twice, so each submit carries its own key. */
export function useCreateScheduledTask() {
  const invalidate = useInvalidateScheduledTasks()
  return useMutation({
    mutationFn: async (input: ScheduledTaskInput) => {
      const outcome = await executeScheduledTasksCommand(
        { operation: 'create', input },
        crypto.randomUUID(),
      )
      if (outcome.effect !== 'created') throw new Error('The Session Host did not create the task.')
      return outcome.task
    },
    onSettled: invalidate,
  })
}

export function useUpdateScheduledTask() {
  const invalidate = useInvalidateScheduledTasks()
  return useMutation({
    mutationFn: async (variables: {
      readonly taskId: string
      readonly patch: ScheduledTaskPatch
    }) => {
      const outcome = await executeScheduledTasksCommand({ operation: 'update', ...variables })
      if (outcome.effect !== 'updated') throw new Error('The Session Host did not update the task.')
      return outcome.task
    },
    onSettled: invalidate,
  })
}

/**
 * Delete, after its confirmation: the task leaves every list at the click, and the caller closes
 * what showed it. A refusal brings the row back with a toast, and the reader stays where they are.
 */
export function useDeleteScheduledTask() {
  const reread = useRereadScheduledTasks()
  return (taskId: string) => {
    void scheduledTaskDeletions.change(taskId, true, {
      send: () => executeScheduledTasksCommand({ operation: 'delete', taskId }),
      reread,
      onFailure: (error) => showFailure('delete the task', error),
    })
  }
}

export function useRunScheduledTaskNow() {
  const invalidate = useInvalidateScheduledTasks()
  return useMutation({
    mutationFn: async (taskId: string) => {
      const outcome = await executeScheduledTasksCommand({ operation: 'run-now', taskId })
      if (outcome.effect !== 'run-requested') {
        throw new Error('The Session Host did not run the task.')
      }
      return outcome.task
    },
    onSettled: invalidate,
  })
}

async function sendEnabled(taskId: string, enabled: boolean) {
  const outcome = await executeScheduledTasksCommand({
    operation: 'update',
    taskId,
    patch: { enabled },
  })
  if (outcome.effect !== 'updated') throw new Error('The Session Host did not update the task.')
}

/**
 * Pause or resume: the enabled switch, the list row, and the Summary menu all share this. Every
 * list shows the new position at the click (`useShownScheduledTasks`); a refusal puts back only
 * that task, with a toast and this caller's inline error.
 */
export function useSetScheduledTaskEnabled() {
  const reread = useRereadScheduledTasks()
  const [error, setError] = useState<unknown>(null)
  return {
    setEnabled: (taskId: string, enabled: boolean) => {
      setError(null)
      void scheduledTaskEnabledChanges.change(taskId, enabled, {
        send: () => sendEnabled(taskId, enabled),
        reread,
        onFailure: (failure) => {
          setError(failure)
          showFailure(enabled ? 'resume the task' : 'pause the task', failure)
        },
      })
    },
    error,
  }
}

/** The user approves the exact Wake check command shown, which releases a held Heartbeat. */
export function useApproveWakeCheck() {
  const invalidate = useInvalidateScheduledTasks()
  return useMutation({
    mutationFn: async (variables: { readonly taskId: string; readonly command: string }) => {
      const outcome = await executeScheduledTasksCommand({
        operation: 'approve-wake-check',
        ...variables,
      })
      if (outcome.effect !== 'updated') {
        throw new Error('The Session Host did not approve the Wake check.')
      }
      return outcome.task
    },
    onSettled: invalidate,
  })
}
