import { screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderWithQueryClient as render } from '@/test-utils/query-test-utils'
import { ProjectIcon } from '../ProjectIcon'

const { apiMock } = vi.hoisted(() => ({ apiMock: { getProjectIcon: vi.fn() } }))

vi.mock('@/shared/lib/ipc', async () => ({
  api: (await import('@/test-utils/preload-api')).preloadApi(apiMock),
}))

const PNG_URL = 'data:image/png;base64,iVBORw0KGgo='
const SVG_URL = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciLz4='

function monogram(container: HTMLElement) {
  return container.querySelector('[data-project-icon="monogram"]')
}

describe('ProjectIcon', () => {
  beforeEach(() => {
    apiMock.getProjectIcon.mockReset()
  })

  it('shows the monogram while the image is on its way, then swaps the image in', async () => {
    let answer: (value: { kind: 'image'; dataUrl: string }) => void = () => {}
    apiMock.getProjectIcon.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve
      }),
    )
    const { container } = render(<ProjectIcon path="/work/OpenWaggle" name="OpenWaggle" />)

    expect(monogram(container)).toHaveTextContent('OW')
    expect(container.querySelector('img')).toBeNull()

    answer({ kind: 'image', dataUrl: PNG_URL })

    await waitFor(() => expect(container.querySelector('img')).toHaveAttribute('src', PNG_URL))
    expect(monogram(container)).toBeNull()
    expect(apiMock.getProjectIcon).toHaveBeenCalledWith('/work/OpenWaggle')
  })

  it('falls back to the monogram when no image is found', async () => {
    apiMock.getProjectIcon.mockResolvedValue({ kind: 'none' })
    const { container } = render(
      <ProjectIcon path="/work/club-pi-extensions" name="club-pi-extensions" />,
    )

    await waitFor(() => expect(apiMock.getProjectIcon).toHaveBeenCalledTimes(1))
    expect(monogram(container)).toHaveTextContent('CP')
    expect(container.querySelector('img')).toBeNull()
  })

  it('falls back to the monogram when the lookup fails', async () => {
    apiMock.getProjectIcon.mockRejectedValue(new Error('offline'))
    const { container } = render(<ProjectIcon path="/work/gosafe" name="gosafe" />)

    await waitFor(() => expect(apiMock.getProjectIcon).toHaveBeenCalledTimes(1))
    expect(monogram(container)).toHaveTextContent('GO')
  })

  it('falls back to the monogram when the answer is not an icon', async () => {
    apiMock.getProjectIcon.mockResolvedValue({
      kind: 'image',
      dataUrl: 'https://example.com/x.png',
    })
    const { container } = render(<ProjectIcon path="/work/gosafe" name="gosafe" />)

    await waitFor(() => expect(apiMock.getProjectIcon).toHaveBeenCalledTimes(1))
    expect(container.querySelector('img')).toBeNull()
    expect(monogram(container)).toHaveTextContent('GO')
  })

  it('names the project by its displayed name, not its folder', () => {
    apiMock.getProjectIcon.mockResolvedValue({ kind: 'none' })
    const { container } = render(<ProjectIcon path="/work/api" name="TC-mapping" />)

    expect(monogram(container)).toHaveTextContent('TC')
  })

  it('marks how much room its letters need, so wide pairs set smaller', () => {
    apiMock.getProjectIcon.mockResolvedValue({ kind: 'none' })
    const widths = ['alpha', 'my-cool-app', 'www-west'].map((name, index) =>
      monogram(render(<ProjectIcon path={`/work/${String(index)}`} name={name} />).container),
    )

    expect(widths.map((tile) => tile?.getAttribute('data-width'))).toEqual([
      'normal',
      'wide',
      'wider',
    ])
  })

  it('gives one project the same hue every time', () => {
    apiMock.getProjectIcon.mockResolvedValue({ kind: 'none' })
    const first = render(<ProjectIcon path="/work/api" name="api" />)
    const second = render(<ProjectIcon path="/work/api" name="api" />)

    expect(monogram(first.container)?.getAttribute('data-hue')).toBe(
      monogram(second.container)?.getAttribute('data-hue'),
    )
  })

  it('shows an SVG only as an image, never as markup', async () => {
    apiMock.getProjectIcon.mockResolvedValue({ kind: 'image', dataUrl: SVG_URL })
    const { container } = render(<ProjectIcon path="/work/logo" name="logo" />)

    await waitFor(() => expect(container.querySelector('img')).toHaveAttribute('src', SVG_URL))
    expect(container.querySelector('svg')).toBeNull()
  })

  it('goes back to the monogram when the image does not load', async () => {
    apiMock.getProjectIcon.mockResolvedValue({ kind: 'image', dataUrl: PNG_URL })
    const { container } = render(<ProjectIcon path="/work/logo" name="logo" />)
    await waitFor(() => expect(container.querySelector('img')).not.toBeNull())

    container.querySelector('img')?.dispatchEvent(new Event('error'))

    await waitFor(() => expect(monogram(container)).toHaveTextContent('LO'))
  })

  it('is 16px by default and 14px small, for the image and the monogram alike', async () => {
    apiMock.getProjectIcon.mockResolvedValue({ kind: 'image', dataUrl: PNG_URL })
    const small = render(<ProjectIcon path="/work/a" name="a" size="sm" />)
    const regular = render(<ProjectIcon path="/work/a" name="a" />)

    expect(monogram(small.container)).toHaveClass('size-3.5')
    expect(monogram(small.container)).not.toHaveClass('size-4')
    expect(monogram(regular.container)).toHaveClass('size-4')
    await waitFor(() => expect(small.container.querySelector('img')).toHaveClass('size-3.5'))
    expect(regular.container.querySelector('img')).toHaveClass('size-4')
  })

  it('is hidden from screen readers', () => {
    apiMock.getProjectIcon.mockResolvedValue({ kind: 'none' })
    render(<ProjectIcon path="/work/api" name="api" />)

    expect(screen.queryByRole('img')).toBeNull()
  })
})
