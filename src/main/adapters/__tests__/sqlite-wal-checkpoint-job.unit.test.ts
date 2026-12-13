import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'
import {
  betterSqlitePathFrom,
  isWalCheckpointJob,
  walCheckpointReply,
} from '../sqlite-wal-checkpoint-job'

const JOB = {
  databasePath: '/data/host.sqlite',
  intervalMs: 1_000,
  betterSqlitePath: '/app/node_modules/better-sqlite3/lib/index.js',
}

describe('the WAL checkpoint job', () => {
  it('accepts the job the Host sends', () => {
    expect(isWalCheckpointJob(JOB)).toBe(true)
  })

  it.each([
    ['not an object', 'job'],
    ['null', null],
    ['an empty database path', { ...JOB, databasePath: '' }],
    ['no better-sqlite3 path', { databasePath: JOB.databasePath, intervalMs: JOB.intervalMs }],
    ['a better-sqlite3 path that is not text', { ...JOB, betterSqlitePath: 7 }],
    ['an interval of zero', { ...JOB, intervalMs: 0 }],
    ['a fractional interval', { ...JOB, intervalMs: 0.5 }],
    ['an interval that is not a number', { ...JOB, intervalMs: '1000' }],
  ])('refuses %s', (_case, value) => {
    expect(isWalCheckpointJob(value)).toBe(false)
  })

  it('names the better-sqlite3 module the calling file loads', () => {
    expect(betterSqlitePathFrom(__filename)).toBe(
      createRequire(__filename).resolve('better-sqlite3'),
    )
  })
})

describe('the WAL checkpoint reply', () => {
  it('reads a ready reply and a failure', () => {
    expect(walCheckpointReply({ type: 'ready', pages: 3, extra: true })).toEqual({
      type: 'ready',
      pages: 3,
    })
    expect(walCheckpointReply({ type: 'failed', error: 'disk I/O error' })).toEqual({
      type: 'failed',
      error: 'disk I/O error',
    })
  })

  it.each([
    ['a string', 'ready'],
    ['null', null],
    ['an unknown type', { type: 'done' }],
    ['a ready reply without pages', { type: 'ready' }],
    ['a failure without a reason', { type: 'failed', error: 1 }],
  ])('refuses %s', (_case, value) => {
    expect(walCheckpointReply(value)).toBeUndefined()
  })
})
