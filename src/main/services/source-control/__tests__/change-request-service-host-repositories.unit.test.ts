import { describe, expect, it, vi } from 'vitest'
import { fakeDriver, ok, serviceWith } from './change-request-service-fixtures'

const TARGET = { provider: 'github', host: 'github.com' } as const

describe('listing the repositories of a host', () => {
  it('asks the driver that declares hostRepositoryList', async () => {
    const listRepositories = vi.fn(async () => ok([]))
    const { service } = serviceWith([
      fakeDriver({ listRepositories }, { hostRepositoryList: true }),
    ])

    await expect(service.listRepositories({ target: TARGET, query: ' wid ' })).resolves.toEqual({
      ok: true,
      value: [],
    })
    expect(listRepositories).toHaveBeenCalledWith({ target: TARGET, query: 'wid', limit: 100 })
  })

  it('answers unsupported, without asking the driver, when the flag is off', async () => {
    const listRepositories = vi.fn(async () => ok([]))
    const { service } = serviceWith([fakeDriver({ listRepositories }, {})])

    await expect(service.listRepositories({ target: TARGET })).resolves.toMatchObject({
      ok: false,
      code: 'unsupported',
    })
    expect(listRepositories).not.toHaveBeenCalled()
  })

  it('turns the flag off for a driver without the method', async () => {
    const { service } = serviceWith([fakeDriver({}, { hostRepositoryList: true })])

    expect(service.capabilities('github')?.hostRepositoryList).toBe(false)
  })
})
