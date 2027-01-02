/** What a Host advertises at each Local Session protocol revision, numbered in its revisions file. */
export const LOCAL_SESSION_REVISION_2_CAPABILITIES = [
  'events:subscribe',
  'events:replay',
  'sessions:mutate-v2',
  'sessions:query-v2',
  'sessions:snapshot',
  'access:profiles-v1',
  'ui:mutate-v1',
] as const

export const LOCAL_SESSION_REVISION_3_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_2_CAPABILITIES,
  'waggle:run-v1',
  'waggle:cancel-v1',
] as const

export const LOCAL_SESSION_REVISION_4_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_3_CAPABILITIES,
  'ui:compact-v1',
] as const

export const LOCAL_SESSION_REVISION_5_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_4_CAPABILITIES,
  'host-ui:invoke-v1',
] as const

export const LOCAL_SESSION_REVISION_6_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_5_CAPABILITIES,
] as const

export const LOCAL_SESSION_REVISION_7_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_6_CAPABILITIES,
  'host-ui:mcp-auth-v2',
] as const

export const LOCAL_SESSION_REVISION_8_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_7_CAPABILITIES,
  'sessions:steer-receipt-v1',
] as const

export const LOCAL_SESSION_REVISION_9_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_8_CAPABILITIES,
  'host-ui:workspace-authorization-v1',
  'host-ui:visualization-source-v1',
] as const

export const LOCAL_SESSION_REVISION_10_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_9_CAPABILITIES,
  'host-ui:authorization-grants-v1',
] as const

export const LOCAL_SESSION_REVISION_11_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_10_CAPABILITIES,
  'desktop:services-v1',
] as const

export const LOCAL_SESSION_REVISION_12_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_11_CAPABILITIES,
  'host-ui:session-project-catalog-v1',
] as const

export const LOCAL_SESSION_REVISION_13_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_12_CAPABILITIES,
  'host-ui:turn-diff-files-v1',
] as const

export const LOCAL_SESSION_REVISION_14_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_13_CAPABILITIES,
  'updates:channel-v1',
] as const

export const LOCAL_SESSION_REVISION_15_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_14_CAPABILITIES,
  'events:worktree-launch-v1',
] as const

export const LOCAL_SESSION_REVISION_16_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_15_CAPABILITIES,
  'host-ui:session-resources-v1',
] as const

export const LOCAL_SESSION_REVISION_17_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_16_CAPABILITIES,
  'host-ui:native-actions-v1',
  'host-ui:project-model-persistence-v1',
] as const

export const LOCAL_SESSION_REVISION_18_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_17_CAPABILITIES,
  'events:launch-steps-v1',
] as const

export const LOCAL_SESSION_REVISION_19_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_18_CAPABILITIES,
  'host:stop-v1',
] as const

export const LOCAL_SESSION_REVISION_20_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_19_CAPABILITIES,
  'host-ui:session-title-regeneration-v1',
] as const

export const LOCAL_SESSION_REVISION_21_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_20_CAPABILITIES,
  'sessions:follow-up-edit-v1',
] as const

export const LOCAL_SESSION_REVISION_22_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_21_CAPABILITIES,
  'events:run-snapshot-content-v1',
] as const

export const LOCAL_SESSION_REVISION_23_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_22_CAPABILITIES,
  'host-ui:source-control-v1',
] as const

export const LOCAL_SESSION_REVISION_24_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_23_CAPABILITIES,
  'host-ui:mcp-configuration-v1',
] as const

export const LOCAL_SESSION_REVISION_25_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_24_CAPABILITIES,
  'host-ui:archived-items-v1',
] as const

export const LOCAL_SESSION_REVISION_26_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_25_CAPABILITIES,
  'scheduled-tasks:v1',
] as const

export const LOCAL_SESSION_REVISION_27_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_26_CAPABILITIES,
  'sessions:hive-defaults-v1',
] as const

export const LOCAL_SESSION_REVISION_28_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_27_CAPABILITIES,
  'scheduled-tasks:heartbeat-efficiency-v1',
] as const

export const LOCAL_SESSION_REVISION_29_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_28_CAPABILITIES,
  'host-ui:session-data-v1',
] as const

export const LOCAL_SESSION_REVISION_30_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_29_CAPABILITIES,
  'host-ui:worktree-inventory-v1',
] as const

export const LOCAL_SESSION_REVISION_31_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_30_CAPABILITIES,
  'host-ui:desktop-notifications-v1',
] as const

export const LOCAL_SESSION_REVISION_32_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_31_CAPABILITIES,
  'sessions:refusal-kinds-v1',
] as const

export const LOCAL_SESSION_REVISION_33_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_32_CAPABILITIES,
  'host-ui:chats-v1',
] as const

export const LOCAL_SESSION_REVISION_34_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_33_CAPABILITIES,
  'sessions:run-start-model-v1',
] as const

export const LOCAL_SESSION_REVISION_35_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_34_CAPABILITIES,
  'host:machine-work-v1',
] as const

export const LOCAL_SESSION_REVISION_36_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_35_CAPABILITIES,
  'sessions:refusal-messages-v1',
  'host-ui:pending-reports-v1',
] as const

export const LOCAL_SESSION_REVISION_37_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_36_CAPABILITIES,
  'sessions:memory-v1',
  'host-ui:first-run-v1',
] as const

export const LOCAL_SESSION_REVISION_38_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_37_CAPABILITIES,
  'sessions:kept-worktrees-v1',
] as const

export const LOCAL_SESSION_REVISION_39_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_38_CAPABILITIES,
  'extensions:install-v1',
  'sessions:report-wake-v1',
  'host-ui:parallel-waggle-v1',
] as const

export const LOCAL_SESSION_REVISION_40_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_39_CAPABILITIES,
  'memory:providers-v1',
  'sessions:parallel-waggle-v1',
] as const

export const LOCAL_SESSION_REVISION_41_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_40_CAPABILITIES,
  'host-ui:pull-requests-page-v1',
  'sessions:usage-limit-resume-v1',
  'host:restart-v1',
] as const

export const LOCAL_SESSION_REVISION_42_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_41_CAPABILITIES,
  'host-ui:issues-v1',
] as const

export const LOCAL_SESSION_REVISION_43_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_42_CAPABILITIES,
  'host-ui:repository-clone-v1',
] as const

export const LOCAL_SESSION_REVISION_44_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_43_CAPABILITIES,
  'host-ui:project-favorites-v1',
] as const

export const LOCAL_SESSION_REVISION_45_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_44_CAPABILITIES,
  'host-ui:repository-clone-background-v1',
] as const

export const LOCAL_SESSION_REVISION_46_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_45_CAPABILITIES,
  'host-ui:repository-publish-v1',
] as const

export const LOCAL_SESSION_REVISION_47_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_46_CAPABILITIES,
  'host-ui:git-review-v1',
] as const

export const LOCAL_SESSION_REVISION_48_CAPABILITIES = [
  ...LOCAL_SESSION_REVISION_47_CAPABILITIES,
  'host-ui:issue-work-on-v1',
] as const

export const LOCAL_SESSION_CAPABILITIES = LOCAL_SESSION_REVISION_48_CAPABILITIES
