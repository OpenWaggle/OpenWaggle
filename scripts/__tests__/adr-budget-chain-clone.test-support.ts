/** The budget changes of the repository clone work (#702 story 67), after the newest ADRs. */
export const CLONE_BUDGET_STEPS: readonly { name: string; from: number; to: number }[] = [
  // Clone a repository (#702 story 67): the background clone store and its Host event sync run at
  // startup (4.9 KB on main's 2,054,500), since the sidebar banner, the composer send gate and the
  // new session picker read them before any dialog opens; the dialog and banners stay lazy.
  { name: 'renderer.initial.bytes', from: 2_056_192, to: 2_064_384 },
]
