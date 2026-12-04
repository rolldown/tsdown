import path from 'node:path'
import * as tinyglobby from 'tinyglobby'
import { describe, expect, test, vi } from 'vitest'
import { writeFixtures } from '../../tests/utils.ts'
import { slash } from '../utils/general.ts'
import { toObjectEntry } from './entry.ts'

describe('toObjectEntry', () => {
  test('string entry', async (context) => {
    const { testDir } = await writeFixtures(context, {
      'index.ts': '',
    })
    const [result] = await toObjectEntry('index.ts', testDir)
    expect(result).toEqual({
      index: 'index.ts',
    })
  })

  test('array entry', async (context) => {
    const { testDir } = await writeFixtures(context, {
      'foo.ts': '',
      'bar.ts': '',
    })
    const [result] = await toObjectEntry(
      ['foo.ts', 'bar.ts', 'nonexistent'],
      testDir,
    )
    expect(result).toEqual({
      foo: 'foo.ts',
      bar: 'bar.ts',
      nonexistent: 'nonexistent',
    })
    expect(Object.keys(result)).toEqual(['foo', 'bar', 'nonexistent'])
  })

  test('object entry', async (context) => {
    const { testDir } = await writeFixtures(context, {
      'index.ts': '',
    })
    const [result] = await toObjectEntry(
      { nonexistent: 'nonexistent', main: 'index.ts' },
      testDir,
    )
    expect(result).toEqual({
      main: 'index.ts',
      nonexistent: 'nonexistent',
    })
    expect(Object.keys(result)).toEqual(['nonexistent', 'main'])
  })

  test('glob entry order is independent of filesystem traversal order', async (context) => {
    const { testDir } = await writeFixtures(context, {
      'src/a/index.ts': '',
      'src/b/index.ts': '',
    })
    const a = path.join(testDir, 'src/a/index.ts')
    const b = path.join(testDir, 'src/b/index.ts')
    const glob = vi
      .spyOn(tinyglobby, 'glob')
      .mockResolvedValueOnce([b, a])
      .mockResolvedValueOnce([a, b])
    context.onTestFinished(() => glob.mockRestore())

    const [first] = await toObjectEntry('src/**/*.ts', testDir)
    const [second] = await toObjectEntry('src/**/*.ts', testDir)

    expect(Object.entries(first)).toEqual(Object.entries(second))
    expect(Object.keys(first)).toEqual(['a/index', 'b/index'])
  })

  test('object glob entries are sorted within each key', async (context) => {
    const { testDir } = await writeFixtures(context, {
      'src/a/index.ts': '',
      'src/b/index.ts': '',
    })
    const glob = vi
      .spyOn(tinyglobby, 'glob')
      .mockResolvedValueOnce(['src/b/index.ts', 'src/a/index.ts'])
      .mockResolvedValueOnce(['src/a/index.ts', 'src/b/index.ts'])
    context.onTestFinished(() => glob.mockRestore())

    const entry = {
      z: 'z.ts',
      'lib/*': 'src/**/*.ts',
      a: 'a.ts',
    }
    const [first] = await toObjectEntry(entry, testDir)
    const [second] = await toObjectEntry(entry, testDir)

    expect(Object.entries(first)).toEqual(Object.entries(second))
    expect(Object.keys(first)).toEqual(['z', 'lib/a/index', 'lib/b/index', 'a'])
  })

  test('object glob entries preserve dollar signs in filenames', async (context) => {
    const { testDir } = await writeFixtures(context, {
      'src/$$store.ts': '',
      'src/$store.ts': '',
      'src/nested/cash$&carry.ts': '',
    })
    const [result] = await toObjectEntry({ 'lib/*': 'src/**/*.ts' }, testDir)
    expect(result).toEqual({
      'lib/$$store': path.join(testDir, 'src/$$store.ts'),
      'lib/$store': path.join(testDir, 'src/$store.ts'),
      'lib/nested/cash$&carry': path.join(testDir, 'src/nested/cash$&carry.ts'),
    })
  })

  test('object entry with globs', async (context) => {
    const { testDir } = await writeFixtures(context, {
      'index.ts': '',
      'src/foo.ts': '',
      'src/bar.ts': '',
      'test/test.ts': '',
      'nested/a/b/c.ts': '',
    })
    const [result] = await toObjectEntry(
      {
        '*.min': '*.ts',
        'lib/*': 'src/*.ts',
        test: 'test/test.ts',
        test2: 'test/*.ts',
        'nested/*': 'nested/**/*.ts',
      },
      testDir,
    )
    expect(result).toEqual({
      'index.min': path.join(testDir, 'index.ts'),
      'lib/foo': path.join(testDir, 'src/foo.ts'),
      'lib/bar': path.join(testDir, 'src/bar.ts'),
      test: 'test/test.ts',
      test2: 'test/*.ts',
      'nested/a/b/c': path.join(testDir, 'nested/a/b/c.ts'),
    })
  })

  test('object entry with absolute glob patterns', async (context) => {
    const { testDir } = await writeFixtures(context, {
      'src/foo.ts': '',
      'src/nested/bar.ts': '',
    })
    const [result] = await toObjectEntry(
      { 'lib/*': `${slash(testDir)}/src/**/*.ts` },
      testDir,
    )
    expect(result).toEqual({
      'lib/foo': path.join(testDir, 'src/foo.ts'),
      'lib/nested/bar': path.join(testDir, 'src/nested/bar.ts'),
    })
  })

  // `/*.ts` on POSIX, `C:/*.ts` on Windows (where picomatch scans base `C:`)
  test('object entry with glob pattern at filesystem root', async (context) => {
    const { testDir } = await writeFixtures(context, {})
    const root = path.parse(testDir).root
    const file = path.join(root, 'foo.ts')
    // avoid touching the real filesystem root
    const glob = vi
      .spyOn(tinyglobby, 'glob')
      .mockResolvedValueOnce([slash(path.relative(testDir, file))])
    context.onTestFinished(() => glob.mockRestore())

    const [result] = await toObjectEntry(
      { 'lib/*': `${slash(root)}*.ts` },
      testDir,
    )
    expect(result).toEqual({ 'lib/foo': file })
  })

  test('glob pattern', async (context) => {
    const { testDir } = await writeFixtures(context, {
      'src/foo.ts': '',
      'src/bar.ts': '',
    })
    const [result] = await toObjectEntry(['src/*.ts', 'nonexistent'], testDir)
    expect(result).not.include.keys('nonexistent')
    expect(result).toEqual({
      foo: path.join(testDir, 'src/foo.ts'),
      bar: path.join(testDir, 'src/bar.ts'),
    })
  })

  test('nested directory structure', async (context) => {
    const { testDir } = await writeFixtures(context, {
      'src/index.ts': '',
      'src/utils/helper.ts': '',
    })
    const [result] = await toObjectEntry(
      ['src/index.ts', 'src/utils/helper.ts'],
      testDir,
    )
    expect(result).toEqual({
      index: 'src/index.ts',
      'utils/helper': 'src/utils/helper.ts',
    })
  })

  test('mixed glob and direct paths', async (context) => {
    const { testDir } = await writeFixtures(context, {
      'index.ts': '',
      'src/foo.ts': '',
      'src/bar.ts': '',
    })
    const [result] = await toObjectEntry(['index.ts', 'src/*.ts'], testDir)
    expect(result).toEqual({
      index: path.join(testDir, 'index.ts'),
      'src/foo': path.join(testDir, 'src/foo.ts'),
      'src/bar': path.join(testDir, 'src/bar.ts'),
    })
  })

  // #660
  test('object entry with glob negation pattern', async (context) => {
    const { testDir } = await writeFixtures(context, {
      'src/hooks/index.ts': '',
      'src/hooks/useAuth.ts': '',
      'src/hooks/useUser.ts': '',
    })
    const [result] = await toObjectEntry(
      {
        'hooks/*': ['src/hooks/*.ts', '!src/hooks/index.ts'],
      },
      testDir,
    )
    expect(result).toEqual({
      'hooks/useAuth': path.join(testDir, 'src/hooks/useAuth.ts'),
      'hooks/useUser': path.join(testDir, 'src/hooks/useUser.ts'),
    })
    expect(Object.keys(result)).not.toContain('hooks/index')
  })

  test('object entry with multiple patterns', async (context) => {
    const { testDir } = await writeFixtures(context, {
      'src/utils/index.ts': '',
      'src/utils/tsx.tsx': '',
      'src/utils/internal.ts': '',
      'src/utils/helper.ts': '',
      'src/utils/format.ts': '',
    })
    const [result] = await toObjectEntry(
      {
        'utils/*': [
          'src/utils/*.ts',
          'src/utils/*.tsx',
          '!src/utils/index.ts',
          '!src/utils/internal.ts',
        ],
      },
      testDir,
    )
    expect(result).toEqual({
      'utils/tsx': path.join(testDir, 'src/utils/tsx.tsx'),
      'utils/helper': path.join(testDir, 'src/utils/helper.ts'),
      'utils/format': path.join(testDir, 'src/utils/format.ts'),
    })
  })

  test('object entry with different patterns base should throw', async (context) => {
    const { testDir } = await writeFixtures(context, {
      'src/hooks/useAuth.ts': '',
      'src/utils/helper.ts': '',
    })
    await expect(
      toObjectEntry(
        {
          'lib/*': ['src/hooks/*.ts', 'src/utils/*.ts'],
        },
        testDir,
      ),
    ).rejects.toThrow(
      'all value glob patterns must have the same base directory',
    )
  })

  test('object entry with relative and absolute patterns of the same base', async (context) => {
    const { testDir } = await writeFixtures(context, {
      'src/foo.ts': '',
      'src/bar.tsx': '',
    })
    const [result] = await toObjectEntry(
      { 'lib/*': ['src/*.ts', `${slash(testDir)}/src/*.tsx`] },
      testDir,
    )
    expect(result).toEqual({
      'lib/bar': path.join(testDir, 'src/bar.tsx'),
      'lib/foo': path.join(testDir, 'src/foo.ts'),
    })
  })

  test('object entry with no positive pattern should throw', async (context) => {
    const { testDir } = await writeFixtures(context, {
      'src/hooks/useAuth.ts': '',
    })
    await expect(
      toObjectEntry(
        {
          'hooks/*': ['!src/hooks/index.ts'],
        },
        testDir,
      ),
    ).rejects.toThrow('Cannot find files')
  })

  test('mixed object and array entry', async (context) => {
    const { testDir } = await writeFixtures(context, {
      'index.ts': '',
      'src/foo.ts': '',
      'src/bar.ts': '',
    })
    const [result] = await toObjectEntry(
      [
        'src/*',
        '!src/foo.ts',

        { main: 'index.ts' },
        { 'lib/*': ['src/*.ts', '!src/bar.ts'] },
        { bar: 'override by object' },
      ],
      testDir,
    )
    expect(result).toEqual({
      main: 'index.ts',
      bar: 'override by object',
      'lib/foo': path.join(testDir, 'src/foo.ts'),
    })
  })

  test('array entry with custom root', async (context) => {
    const { testDir } = await writeFixtures(context, {
      'src/index.ts': '',
      'src/utils/helper.ts': '',
    })
    const root = testDir
    const [result, resolvedRoot] = await toObjectEntry(
      ['src/index.ts', 'src/utils/helper.ts'],
      testDir,
      root,
    )
    expect(resolvedRoot).toBe(root)
    expect(result).toEqual({
      'src/index': 'src/index.ts',
      'src/utils/helper': 'src/utils/helper.ts',
    })
  })

  test('glob entry with custom root', async (context) => {
    const { testDir } = await writeFixtures(context, {
      'src/index.ts': '',
      'src/utils/helper.ts': '',
    })
    const root = testDir
    const [result, resolvedRoot] = await toObjectEntry(
      ['src/**/*.ts'],
      testDir,
      root,
    )
    expect(resolvedRoot).toBe(root)
    expect(result).toEqual({
      'src/index': path.join(testDir, 'src/index.ts'),
      'src/utils/helper': path.join(testDir, 'src/utils/helper.ts'),
    })
  })

  test('object entry with custom root', async (context) => {
    const { testDir } = await writeFixtures(context, {
      'src/index.ts': '',
      'src/utils/helper.ts': '',
    })
    const root = testDir
    const [result, resolvedRoot] = await toObjectEntry(
      { main: 'src/index.ts', helper: 'src/utils/helper.ts' },
      testDir,
      root,
    )
    expect(resolvedRoot).toBe(root)
    // Object entry keys are user-provided, so the root must not rename them.
    expect(result).toEqual({
      main: 'src/index.ts',
      helper: 'src/utils/helper.ts',
    })
  })

  test('object entry with glob key and custom root', async (context) => {
    const { testDir } = await writeFixtures(context, {
      'src/index.ts': '',
      'src/utils/helper.ts': '',
    })
    const root = testDir
    const [result, resolvedRoot] = await toObjectEntry(
      { 'lib/*': 'src/**/*.ts' },
      testDir,
      root,
    )
    expect(resolvedRoot).toBe(root)
    expect(result).toEqual({
      'lib/index': path.join(testDir, 'src/index.ts'),
      'lib/utils/helper': path.join(testDir, 'src/utils/helper.ts'),
    })
  })

  test('object entry without custom root', async (context) => {
    const { testDir } = await writeFixtures(context, {
      'src/index.ts': '',
      'src/utils/helper.ts': '',
    })
    const [, resolvedRoot] = await toObjectEntry(
      { main: 'src/index.ts', helper: 'src/utils/helper.ts' },
      testDir,
    )
    expect(resolvedRoot).toBe('src')
  })
})
