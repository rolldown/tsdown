import path from 'node:path'
import { describe, expect, test } from 'vitest'
import { getModuleIdsHash, resolveChunkFilename } from './output.ts'
import type { ResolvedConfig } from '../config/types.ts'
import type { PreRenderedChunk } from 'rolldown'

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
    expect(getModuleIdsHash(ids, '/project')).toMatch(/^[\da-f]{8}$/)
    expect(getModuleIdsHash(ids, '/project', 'hex')).toBe(
      getModuleIdsHash(ids, '/project'),
    )
    expect(getModuleIdsHash(ids, '/project', 'base36')).toMatch(/^[\da-z]{8}$/)
    expect(getModuleIdsHash(ids, '/project', 'base64')).toMatch(/^[\w-]{8}$/)
  })
})

test('chunks without modules fall back to the content hash', () => {
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
  const config = {
    hash: true,
    cwd: '/project',
    fixedExtension: true,
  } as ResolvedConfig
  const [, chunkFileNames] = resolveChunkFilename(config, {}, 'es', false)
  const name = (moduleIds: string[]) =>
    typeof chunkFileNames === 'function'
      ? chunkFileNames({
          name: 'add',
          moduleIds,
        } as unknown as PreRenderedChunk)
      : chunkFileNames
  expect(name([])).toBe('[name]-[hash].mjs')
  expect(name(['/project/src/add.ts'])).toMatch(/^\[name\]-[0-9a-f]{8}\.mjs$/)
})
