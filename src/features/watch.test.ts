import { describe, expect, test } from 'vitest'
import { resolveWatchDeps } from './watch.ts'
import type { ResolvedConfig } from '../config/types.ts'

function createConfig(
  name: string,
  dependencies: string[] = [],
  watch: ResolvedConfig['watch'] = true,
): ResolvedConfig {
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
  return {
    watch,
    outDir: `/${name}/dist`,
    pkg: {
      name,
      packageJsonPath: `/${name}/package.json`,
      dependencies: Object.fromEntries(
        dependencies.map((dep) => [dep, 'workspace:*']),
      ),
    },
  } as ResolvedConfig
}

describe('resolveWatchDeps', () => {
  test('watches the output of dependencies', () => {
    const a = createConfig('a')
    const b = createConfig('b', ['a'], 'src')
    const c = createConfig('c', ['a', 'b', 'unknown'])
    const deps = resolveWatchDeps([c, b, a])

    expect(deps).toEqual(
      new Map([
        [c, [b, a]],
        [b, [a]],
      ]),
    )
    expect(a.watch).toBe(true)
    expect(b.watch).toEqual(['src', '/a/dist'])
    expect(c.watch).toEqual(['/b/dist', '/a/dist'])
  })

  test('ignores configs of the same package', () => {
    const esm = createConfig('a', ['a'])
    const cjs = createConfig('a', ['a'])

    expect(resolveWatchDeps([esm, cjs]).size).toBe(0)
    expect(esm.watch).toBe(true)
  })

  test('ignores packages that depend on each other', () => {
    const a = createConfig('a', ['c'])
    const b = createConfig('b', ['a'])
    const c = createConfig('c', ['b'])
    const d = createConfig('d', ['c'])

    expect(resolveWatchDeps([a, b, c, d])).toEqual(new Map([[d, [c]]]))
    expect(a.watch).toBe(true)
  })

  test('ignores packages that share the output directory', () => {
    const a = createConfig('a')
    const b = createConfig('b', ['a'])
    const c = createConfig('c', ['a'])
    b.outDir = a.outDir
    c.outDir = `${a.outDir}/c`

    expect(resolveWatchDeps([a, b, c]).size).toBe(0)
  })

  test('ignores configs that are not watched', () => {
    const a = createConfig('a', [], false)
    const b = createConfig('b', ['a'])
    const c = createConfig('c', ['b'], false)

    expect(resolveWatchDeps([a, b, c]).size).toBe(0)
    expect(b.watch).toBe(true)
  })
})
