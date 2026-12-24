import { skillCommandText } from '@shared/utils/skill-id'
import { Sparkles } from 'lucide-react'
import { cn } from '@/shared/lib/cn'

const ICON_SIZE = 12

interface SkillMentionChipProps {
  skillId: string
  skillName: string
}

export function SkillMentionChip({ skillId, skillName }: SkillMentionChipProps) {
  return (
    <span
      className={cn(
        'bg-accent-fill/10 text-accent rounded px-1.5 py-0.5 text-sm',
        'inline-flex items-center gap-1',
        'select-none cursor-default',
      )}
      title={skillCommandText(skillId)}
    >
      <Sparkles size={ICON_SIZE} className="shrink-0" />
      <span className="max-w-50 truncate">{skillName}</span>
    </span>
  )
}
