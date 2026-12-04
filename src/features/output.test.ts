import path from 'node:path'
import { describe, expect, test } from 'vitest'
import { getModuleIdsHash } from './output.ts'

describe('getModuleIdsHash', () => {
  const posixHash = getModuleIdsHash(
    ['/home/user/project/src/b.ts', '/home/user/project/src/a.ts'],
    '/home/user/project',
    undefined,
    path.posix,
  )

  test('ignores project location and module order', () => {
    expect(
      getModuleIdsHash(
        ['/tmp/other/src/a.ts', '/tmp/other/src/b.ts'],
        '/tmp/other',
        undefined,
        path.posix,
      ),
    ).toBe(posixHash)
  })

  test('normalizes Windows paths', () => {
    expect(
      getModuleIdsHash(
        [String.raw`C:\project\src\a.ts`, String.raw`C:\project\src\b.ts`],
        String.raw`C:\project`,
        undefined,
        path.win32,
      ),
    ).toBe(posixHash)
  })

  test('keeps virtual ids as is', () => {
    const virtual = '\0rolldown/runtime.js'
    expect(getModuleIdsHash([virtual], '/a', undefined, path.posix)).toBe(
      getModuleIdsHash([virtual], '/b', undefined, path.posix),
    )
    expect(getModuleIdsHash([virtual], '/a')).not.toBe(
      getModuleIdsHash(['/a/rolldown/runtime.js'], '/a'),
    )
  })

  test('depends on module ids', () => {
    expect(
      getModuleIdsHash(
        ['/home/user/project/src/a.ts'],
        '/home/user/project',
        undefined,
        path.posix,
      ),
    ).not.toBe(posixHash)
  })

  test('hash characters', () => {
    const ids = ['/project/src/a.ts']
    expect(getModuleIdsHash(ids, '/project')).toMatch(/^[\w-]{8}$/)
    expect(getModuleIdsHash(ids, '/project', 'base64')).toBe(
      getModuleIdsHash(ids, '/project'),
    )
    expect(getModuleIdsHash(ids, '/project', 'base36')).toMatch(/^[\da-z]{8}$/)
    expect(getModuleIdsHash(ids, '/project', 'hex')).toMatch(/^[\da-f]{8}$/)
  })
})
