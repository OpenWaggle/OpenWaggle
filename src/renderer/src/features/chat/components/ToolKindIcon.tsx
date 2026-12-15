import {
  ArrowRightLeft,
  Binoculars,
  Bookmark,
  Box,
  CirclePlay,
  CodeXml,
  FilePenLine,
  FileText,
  FolderOpen,
  GitPullRequest,
  Globe,
  Goal,
  MousePointerClick,
  PencilLine,
  Pickaxe,
  ScanSearch,
  Terminal,
} from 'lucide-react'
import type { ComponentPropsWithoutRef, ComponentType } from 'react'
import type { ToolKind } from '@/features/chat/lib/tool-kind'
import { McpIcon } from '@/shared/ui/icons/McpIcon'

type ToolKindIconComponent = ComponentType<ComponentPropsWithoutRef<'svg'>>

const TOOL_KIND_ICONS: Record<ToolKind, ToolKindIconComponent> = {
  workers: Pickaxe,
  mcp: McpIcon,
  script: CodeXml,
  shell: Terminal,
  read: FileText,
  edit: FilePenLine,
  write: PencilLine,
  grep: ScanSearch,
  find: Binoculars,
  ls: FolderOpen,
  browser: MousePointerClick,
  actions: CirclePlay,
  scm: GitPullRequest,
  goals: Goal,
  waggle: ArrowRightLeft,
  web: Globe,
  memory: Bookmark,
  other: Box,
}

/** The icon of a tool row's kind. Decorative: the row's text says what the tool did. */
export function ToolKindIcon({
  kind,
  className,
}: {
  readonly kind: ToolKind
  readonly className?: string
}) {
  const Icon = TOOL_KIND_ICONS[kind]
  return <Icon data-tool-kind={kind} className={className} />
}
