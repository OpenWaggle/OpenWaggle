import { ChevronDown, FolderGit2, FolderOpen } from 'lucide-react'
import { useState } from 'react'
// The startup frame's inlined mark, already decoded, so the launch screen's mark never blinks.
import openwaggleMark from '@/assets/openwaggle-mark.png?inline'
import { FirstRunOnboarding } from '@/features/onboarding'
import { useProjectCloneStore } from '@/features/repository-clone/state'
import { projectName } from '@/shared/lib/format'
import { Button } from '@/shared/ui/Button'
import { Popover } from '@/shared/ui/Popover'

interface WelcomeScreenProps {
  projectPath: string | null
  hasProject: boolean
  recentProjects: readonly string[]
  onOpenProject?: () => void
  onSelectProjectPath?: (path: string) => Promise<void> | void
  /** Sends a first prompt as a new Session's first message, as a typed one would be. */
  onSendPrompt: (prompt: string) => Promise<void>
}

const WELCOME_KICKER_CLASS = 'text-2xl font-normal tracking-tight text-text-secondary'
const WELCOME_PROJECT_CLASS =
  'text-2xl font-light tracking-tight text-text-primary transition-colors hover:text-text-primary'

export function WelcomeScreen({
  projectPath,
  hasProject,
  recentProjects,
  onOpenProject,
  onSelectProjectPath,
  onSendPrompt,
}: WelcomeScreenProps) {
  const [projectMenuOpen, setProjectMenuOpen] = useState(false)

  function handleChooseProject(path: string) {
    setProjectMenuOpen(false)
    void onSelectProjectPath?.(path)
  }

  // `items-center-safe`: centred while it fits, from its top once it is taller than the chat (a
  // short window), so its overflow is all below, where scrolling reaches.
  return (
    <section
      aria-label="Welcome"
      className="mx-auto flex min-h-full w-full max-w-180 flex-1 items-center-safe justify-center px-5 py-10"
    >
      <div className="flex flex-col items-center text-center">
        <img src={openwaggleMark} alt="OpenWaggle logo" className="size-20 object-contain" />
        {hasProject ? (
          <div className="mt-5 flex max-w-full items-center justify-center gap-2">
            <h2 className={`${WELCOME_KICKER_CLASS} shrink-0 whitespace-nowrap`}>
              Let&apos;s build
            </h2>
            <div className="min-w-0">
              <Popover
                open={projectMenuOpen}
                onOpenChange={setProjectMenuOpen}
                placement="bottom-start"
                className="left-1/2 mt-2 w-85 -translate-x-1/2 p-2"
                trigger={
                  <Button
                    variant="unstyled"
                    type="button"
                    onClick={() => setProjectMenuOpen((prev) => !prev)}
                    className={`inline-flex max-w-full min-w-0 items-center justify-center gap-1.5 pb-0.5 ${WELCOME_PROJECT_CLASS}`}
                    title="Open project picker"
                  >
                    <span className="min-w-0 truncate">{projectName(projectPath)}</span>
                    <ChevronDown className="pointer-events-none size-5 shrink-0" />
                  </Button>
                }
              >
                <Button
                  variant="unstyled"
                  type="button"
                  onClick={() => {
                    setProjectMenuOpen(false)
                    onOpenProject?.()
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm text-text-secondary transition-colors hover:bg-bg-hover"
                >
                  <FolderOpen className="size-3.5 shrink-0" />
                  Select folder…
                </Button>
                <Button
                  variant="unstyled"
                  type="button"
                  onClick={() => {
                    setProjectMenuOpen(false)
                    useProjectCloneStore.getState().openDialog()
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm text-text-secondary transition-colors hover:bg-bg-hover"
                >
                  <FolderGit2 className="size-3.5 shrink-0" />
                  Clone a repository…
                </Button>

                {recentProjects.length > 0 && (
                  <div className="mt-1 border-t border-border pt-1">
                    <div className="px-2.5 py-1 text-xs uppercase tracking-wide text-text-muted">
                      Recent projects
                    </div>
                    {recentProjects.map((path) => (
                      <Button
                        variant="unstyled"
                        key={path}
                        type="button"
                        onClick={() => handleChooseProject(path)}
                        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm text-text-secondary transition-colors hover:bg-bg-hover"
                      >
                        <FolderOpen className="size-3.5 shrink-0 text-text-tertiary" />
                        <span className="min-w-0 flex-1 truncate">{projectName(path)}</span>
                        {path === projectPath && (
                          <span className="text-xs text-text-muted">Current</span>
                        )}
                      </Button>
                    ))}
                  </div>
                )}
              </Popover>
            </div>
          </div>
        ) : (
          // With no project the draft is a new Chat, which asks for no folder (ADR 0076).
          <h2 className={`mt-5 ${WELCOME_KICKER_CLASS}`}>What can I help with?</h2>
        )}
        <FirstRunOnboarding
          projectPath={projectPath}
          recentProjects={recentProjects}
          onOpenProject={() => onOpenProject?.()}
          onSelectProjectPath={(path) => onSelectProjectPath?.(path)}
          onSendPrompt={onSendPrompt}
        />
      </div>
    </section>
  )
}
