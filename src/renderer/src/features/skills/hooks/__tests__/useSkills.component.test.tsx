import type { SkillCatalogResult } from '@shared/types/standards'
import { act, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useUIStore } from '@/shell/ui-store'
import { renderHookWithQueryClient } from '@/test-utils/query-test-utils'
import { useSkills } from '../useSkills'

const { getSkillPreviewMock, getStandardsStatusMock, listSkillsMock, setSkillEnabledMock } =
  vi.hoisted(() => ({
    getSkillPreviewMock: vi.fn(),
    getStandardsStatusMock: vi.fn(),
    listSkillsMock: vi.fn(),
    setSkillEnabledMock: vi.fn(),
  }))

vi.mock('@/shared/lib/ipc', () => ({
  api: {
    getStandardsStatus: getStandardsStatusMock,
    listSkills: listSkillsMock,
    getSkillPreview: getSkillPreviewMock,
    setSkillEnabled: setSkillEnabledMock,
  },
}))

function createCatalog(skills: SkillCatalogResult['skills']) {
  return {
    projectPath: '/tmp/project',
    skills,
  }
}

const SKILL_ONE = {
  id: 'skill-one',
  name: 'Skill One',
  description: 'First skill',
  folderPath: '/tmp/project/.openwaggle/skills/skill-one',
  skillPath: '/tmp/project/.openwaggle/skills/skill-one/SKILL.md',
  hasScripts: false,
  enabled: true,
  loadStatus: 'ok',
} satisfies SkillCatalogResult['skills'][number]

function skillAt(catalog: SkillCatalogResult, index: number) {
  const skill = catalog.skills[index]
  if (!skill) {
    throw new Error(`Expected skill at index ${String(index)}`)
  }
  return skill
}

describe('useSkills', () => {
  beforeEach(() => {
    getSkillPreviewMock.mockReset()
    getStandardsStatusMock.mockReset()
    listSkillsMock.mockReset()
    setSkillEnabledMock.mockReset()
  })

  it('does not load when no project path is selected', () => {
    const { result } = renderHookWithQueryClient(() => useSkills(null))

    expect(result.current.catalog).toBeNull()
    expect(result.current.selectedSkillId).toBeNull()
    expect(result.current.previewMarkdown).toBe('')
    expect(getStandardsStatusMock).not.toHaveBeenCalled()
    expect(listSkillsMock).not.toHaveBeenCalled()
    expect(getSkillPreviewMock).not.toHaveBeenCalled()
  })

  it('does not show a failed toggle from another project', async () => {
    getStandardsStatusMock.mockResolvedValue({ agents: 'missing', agentsPath: null })
    listSkillsMock.mockImplementation(async (projectPath: string) => ({
      projectPath,
      skills: [],
    }))
    setSkillEnabledMock.mockRejectedValue(new Error('Could not update alpha'))

    const { result, rerender } = renderHookWithQueryClient(
      ({ projectPath }: { projectPath: string }) => useSkills(projectPath),
      { initialProps: { projectPath: '/tmp/alpha' } },
    )
    await waitFor(() => expect(listSkillsMock).toHaveBeenCalledWith('/tmp/alpha'))

    await act(async () => result.current.toggleSkill('example', false))
    await waitFor(() => expect(result.current.error).toBe('Could not update alpha'))

    rerender({ projectPath: '/tmp/beta' })
    await waitFor(() => expect(listSkillsMock).toHaveBeenCalledWith('/tmp/beta'))
    await waitFor(() => expect(result.current.error).toBeNull())
  })

  it('moves the switch at the click and keeps it there while the Host answers', async () => {
    getStandardsStatusMock.mockResolvedValue({ agents: 'missing', agentsPath: null })
    listSkillsMock.mockResolvedValue(createCatalog([SKILL_ONE]))
    getSkillPreviewMock.mockResolvedValue({ markdown: '# Skill One' })
    let answer: () => void = () => undefined
    setSkillEnabledMock.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          answer = resolve
        }),
    )
    const { result } = renderHookWithQueryClient(() => useSkills('/tmp/project'))
    await waitFor(() => expect(result.current.catalog?.skills[0]?.enabled).toBe(true))

    let toggled: Promise<void> = Promise.resolve()
    act(() => {
      toggled = result.current.toggleSkill('skill-one', false)
    })
    expect(result.current.catalog?.skills[0]?.enabled).toBe(false)

    listSkillsMock.mockResolvedValue(createCatalog([{ ...SKILL_ONE, enabled: false }]))
    await act(async () => {
      answer()
      await toggled
    })
    expect(result.current.catalog?.skills[0]?.enabled).toBe(false)
    expect(listSkillsMock).toHaveBeenCalledTimes(2)
  })

  it('puts a refused switch back, with the reason inline and in a toast', async () => {
    getStandardsStatusMock.mockResolvedValue({ agents: 'missing', agentsPath: null })
    listSkillsMock.mockResolvedValue(createCatalog([SKILL_ONE]))
    getSkillPreviewMock.mockResolvedValue({ markdown: '# Skill One' })
    let refuse: () => void = () => undefined
    setSkillEnabledMock.mockImplementation(
      () =>
        new Promise<void>((_resolve, reject) => {
          refuse = () => reject(new Error('Settings file is read-only'))
        }),
    )
    const { result } = renderHookWithQueryClient(() => useSkills('/tmp/project'))
    await waitFor(() => expect(result.current.catalog?.skills[0]?.enabled).toBe(true))

    let toggled: Promise<void> = Promise.resolve()
    act(() => {
      toggled = result.current.toggleSkill('skill-one', false)
    })
    expect(result.current.catalog?.skills[0]?.enabled).toBe(false)

    await act(async () => {
      refuse()
      await toggled
    })
    expect(result.current.catalog?.skills[0]?.enabled).toBe(true)
    expect(result.current.error).toBe('Settings file is read-only')
    expect(useUIStore.getState().toastData).toEqual({
      message: 'Could not disable the skill: Settings file is read-only',
      variant: 'error',
    })
  })

  it('loads skills resources and preview for the selected skill', async () => {
    getStandardsStatusMock.mockResolvedValueOnce({
      agents: 'found',
      agentsPath: '/tmp/project/AGENTS.md',
    })
    listSkillsMock.mockResolvedValueOnce(
      createCatalog([
        {
          id: 'skill-one',
          name: 'Skill One',
          description: 'First skill',
          folderPath: '/tmp/project/.openwaggle/skills/skill-one',
          skillPath: '/tmp/project/.openwaggle/skills/skill-one/SKILL.md',
          hasScripts: false,
          enabled: true,
          loadStatus: 'ok',
        },
      ]),
    )
    getSkillPreviewMock.mockResolvedValueOnce({ markdown: '# Skill One' })

    const { result } = renderHookWithQueryClient(() => useSkills('/tmp/project'))

    await waitFor(() => {
      expect(result.current.standardsStatus?.agents).toBe('found')
      expect(result.current.selectedSkillId).toBe('skill-one')
      expect(result.current.previewMarkdown).toBe('# Skill One')
    })
  })

  it('skips preview loading for invalid skills', async () => {
    getStandardsStatusMock.mockResolvedValueOnce({
      agents: 'found',
      agentsPath: '/tmp/project/AGENTS.md',
    })
    listSkillsMock.mockResolvedValueOnce(
      createCatalog([
        {
          id: 'broken-skill',
          name: 'Broken Skill',
          description: 'Invalid skill file',
          folderPath: '/tmp/project/.openwaggle/skills/broken-skill',
          skillPath: '/tmp/project/.openwaggle/skills/broken-skill/SKILL.md',
          hasScripts: false,
          enabled: true,
          loadStatus: 'error',
          loadError: 'invalid frontmatter',
        },
      ]),
    )

    const { result } = renderHookWithQueryClient(() => useSkills('/tmp/project'))

    await waitFor(() => {
      expect(result.current.selectedSkillId).toBe('broken-skill')
      expect(result.current.previewMarkdown).toBe('')
    })
    expect(getSkillPreviewMock).not.toHaveBeenCalled()
  })

  it('invalidates the catalog and preserves the selected skill after toggling', async () => {
    const catalog = createCatalog([
      {
        id: 'skill-one',
        name: 'Skill One',
        description: 'First skill',
        folderPath: '/tmp/project/.openwaggle/skills/skill-one',
        skillPath: '/tmp/project/.openwaggle/skills/skill-one/SKILL.md',
        hasScripts: false,
        enabled: true,
        loadStatus: 'ok',
      },
      {
        id: 'skill-two',
        name: 'Skill Two',
        description: 'Second skill',
        folderPath: '/tmp/project/.openwaggle/skills/skill-two',
        skillPath: '/tmp/project/.openwaggle/skills/skill-two/SKILL.md',
        hasScripts: false,
        enabled: false,
        loadStatus: 'ok',
      },
    ])

    getStandardsStatusMock.mockResolvedValue({
      agents: 'found',
      agentsPath: '/tmp/project/AGENTS.md',
    })
    listSkillsMock.mockResolvedValue(catalog)
    getSkillPreviewMock
      .mockResolvedValueOnce({ markdown: '# Skill One' })
      .mockResolvedValueOnce({ markdown: '# Skill Two' })
      .mockResolvedValueOnce({ markdown: '# Skill Two' })
      .mockResolvedValue({ markdown: '# Skill Two' })
      .mockResolvedValueOnce({ markdown: '# Skill Two' })
    setSkillEnabledMock.mockResolvedValueOnce(undefined)

    const { result } = renderHookWithQueryClient(() => useSkills('/tmp/project'))

    await waitFor(() => {
      expect(result.current.selectedSkillId).toBe('skill-one')
    })

    act(() => {
      result.current.selectSkill('skill-two')
    })

    await waitFor(() => {
      expect(result.current.previewMarkdown).toBe('# Skill Two')
    })

    await act(async () => {
      await result.current.toggleSkill('skill-two', true)
    })

    await waitFor(() => {
      expect(setSkillEnabledMock).toHaveBeenCalledWith('/tmp/project', 'skill-two', true)
      expect(listSkillsMock).toHaveBeenCalledTimes(2)
      expect(result.current.selectedSkillId).toBe('skill-two')
    })
  })

  it('falls back to the first available skill when the selected one disappears after refresh', async () => {
    const initialCatalog = createCatalog([
      {
        id: 'skill-one',
        name: 'Skill One',
        description: 'First skill',
        folderPath: '/tmp/project/.openwaggle/skills/skill-one',
        skillPath: '/tmp/project/.openwaggle/skills/skill-one/SKILL.md',
        hasScripts: false,
        enabled: true,
        loadStatus: 'ok',
      },
      {
        id: 'skill-two',
        name: 'Skill Two',
        description: 'Second skill',
        folderPath: '/tmp/project/.openwaggle/skills/skill-two',
        skillPath: '/tmp/project/.openwaggle/skills/skill-two/SKILL.md',
        hasScripts: false,
        enabled: true,
        loadStatus: 'ok',
      },
    ])
    const refreshedCatalog = createCatalog([skillAt(initialCatalog, 0)])

    getStandardsStatusMock.mockResolvedValue({
      agents: 'found',
      agentsPath: '/tmp/project/AGENTS.md',
    })
    listSkillsMock.mockResolvedValueOnce(initialCatalog).mockResolvedValueOnce(refreshedCatalog)
    getSkillPreviewMock
      .mockResolvedValueOnce({ markdown: '# Skill One' })
      .mockResolvedValueOnce({ markdown: '# Skill Two' })

    const { result } = renderHookWithQueryClient(() => useSkills('/tmp/project'))

    await waitFor(() => {
      expect(result.current.selectedSkillId).toBe('skill-one')
    })

    act(() => {
      result.current.selectSkill('skill-two')
    })

    await waitFor(() => {
      expect(result.current.previewMarkdown).toBe('# Skill Two')
    })

    await act(async () => {
      await result.current.refresh()
    })

    await waitFor(() => {
      expect(listSkillsMock).toHaveBeenCalledTimes(2)
      expect(result.current.selectedSkillId).toBe('skill-one')
    })
  })
})
