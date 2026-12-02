import path from 'node:path'
import { afterEach, describe, expect, test, vi, type TestContext } from 'vitest'
import { writeFixtures } from '../../tests/utils.ts'
import { isInCI } from '../utils/ci.ts'
import { slash } from '../utils/general.ts'
import {
  resolveFeatureOption as _resolveFeatureOption,
  mergeConfig,
  resolveUserConfig,
} from './options.ts'
import type { TsdownPlugin } from '../features/plugin.ts'
import type { UserConfig } from './types.ts'

const defaultOption = { a: 1 }
interface DefaultOption {
  a?: number
}
const resolveFeatureOption = _resolveFeatureOption<DefaultOption>

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('isInCI', () => {
  test('detects CI from process.env.CI', () => {
    vi.stubEnv('CI', undefined)
    expect(isInCI()).toBe(false)

    vi.stubEnv('CI', '')
    expect(isInCI()).toBe(true)

    vi.stubEnv('CI', '0')
    expect(isInCI()).toBe(false)

    vi.stubEnv('CI', 'false')
    expect(isInCI()).toBe(false)

    vi.stubEnv('CI', 'FALSE')
    expect(isInCI()).toBe(false)

    vi.stubEnv('CI', '1')
    expect(isInCI()).toBe(true)

    vi.stubEnv('CI', 'true')
    expect(isInCI()).toBe(true)
  })
})

describe('resolveFeatureOption', () => {
  test('literal boolean', () => {
    expect(resolveFeatureOption(true, defaultOption)).toBe(defaultOption)
    expect(resolveFeatureOption(false, defaultOption)).toBe(false)
  })

  test('literal CI in CI', () => {
    vi.stubEnv('CI', 'true')

    expect(resolveFeatureOption('ci-only', defaultOption)).toBe(defaultOption)
    expect(resolveFeatureOption('local-only', defaultOption)).toBe(false)
  })

  test('literal CI locally', () => {
    vi.stubEnv('CI', undefined)

    expect(resolveFeatureOption('ci-only', defaultOption)).toBe(false)
    expect(resolveFeatureOption('local-only', defaultOption)).toBe(
      defaultOption,
    )
  })

  test('object with boolean enabled', () => {
    {
      const value = { a: 42 }
      expect(resolveFeatureOption(value, defaultOption)).toBe(value)
    }

    {
      const value = { enabled: true, a: 42 }
      expect(resolveFeatureOption(value, defaultOption)).toBe(value)
    }

    expect(resolveFeatureOption({ enabled: false, a: 42 }, defaultOption)).toBe(
      false,
    )
  })

  test('object with CI enabled', () => {
    vi.stubEnv('CI', 'true')

    {
      const value = { enabled: 'ci-only' as const, a: 42 }
      expect(resolveFeatureOption(value, defaultOption)).toBe(value)
    }

    {
      const value = { enabled: 'local-only' as const, a: 42 }
      expect(resolveFeatureOption(value, defaultOption)).toBe(false)
    }
  })
})

test('mergeConfig', () => {
  expect(
    mergeConfig(
      {
        a: 1,
        obj: { c: 2, d: 3 },
        arr: [1, 2, 3],
      } as any,
      {
        obj: { c: 42 },
        arr: [4, 5],
        e: 5,
      } as any,
    ),
  ).toMatchInlineSnapshot(`
    {
      "a": 1,
      "arr": [
        4,
        5,
      ],
      "e": 5,
      "obj": {
        "c": 42,
        "d": 3,
      },
    }
  `)
  expect(
    mergeConfig(
      {
        a: 1,
        plugins: ['a'],
        inputOptions: {
          plugins: 'b',
        },
      } as any,
      {
        a: 2,
        plugins: ['c'],
        inputOptions: {
          plugins: 'd',
        },
      } as any,
    ),
  ).toMatchInlineSnapshot(`
    {
      "a": 2,
      "inputOptions": {
        "plugins": [
          "b",
          "d",
        ],
      },
      "plugins": [
        "a",
        "c",
      ],
    }
  `)
})

describe('object-form format', () => {
  async function resolve(context: TestContext, config: UserConfig) {
    const { testDir } = await writeFixtures(context, { 'index.ts': '' })
    const configs = await resolveUserConfig(
      {
        entry: 'index.ts',
        cwd: testDir,
        logLevel: 'silent',
        tsconfig: false,
        dts: false,
        ...config,
      },
      {},
      new Set(),
    )
    return { configs, testDir }
  }

  test('resolves options depending on per-format options', async (context) => {
    const { configs, testDir } = await resolve(context, {
      format: {
        esm: { outDir: 'esm', platform: 'browser' },
        cjs: { outDir: 'cjs' },
      },
    })
    expect(configs.map((c) => c.format)).toEqual(['es', 'cjs'])

    const [esm, cjs] = configs
    expect(esm.outDir).toBe(path.resolve(testDir, 'esm'))
    expect(esm.clean).toEqual([slash(path.resolve(testDir, 'esm'))])
    expect(esm.platform).toBe('browser')
    expect(esm.fixedExtension).toBe(false)

    expect(cjs.outDir).toBe(path.resolve(testDir, 'cjs'))
    expect(cjs.clean).toEqual([slash(path.resolve(testDir, 'cjs'))])
    expect(cjs.platform).toBe('node')
    expect(cjs.fixedExtension).toBe(true)

    expect(esm.runBuild).toBe(cjs.runBuild)
  })

  test('deep-merges per-format options', async (context) => {
    const a: TsdownPlugin = { name: 'a' }
    const b: TsdownPlugin = { name: 'b' }
    const { configs } = await resolve(context, {
      dts: { sourcemap: true },
      plugins: [a],
      format: {
        esm: {},
        cjs: { dts: { emitDtsOnly: true }, plugins: [b] },
      },
    })
    const [esm, cjs] = configs
    expect(esm.dts).toEqual({ sourcemap: true })
    expect(esm.plugins).toEqual([a])
    expect(cjs.dts).toEqual({ sourcemap: true, emitDtsOnly: true })
    expect(cjs.plugins).toEqual([a, b])
  })

  test('dispatches `tsdownConfig` per format', async (context) => {
    const formats: unknown[] = []
    const plugin: TsdownPlugin = {
      name: 'per-format',
      tsdownConfig(config) {
        formats.push(config.format)
        if (config.format === 'cjs') return { sourcemap: true }
      },
    }
    const { configs } = await resolve(context, {
      plugins: [plugin],
      format: { esm: {}, cjs: {} },
    })
    expect(formats).toEqual(['esm', 'cjs'])
    expect(configs.map((c) => c.sourcemap)).toEqual([false, true])
  })

  test('runs inherited `copy` and `onSuccess` only once', async (context) => {
    const onSuccess = () => {}
    const cjsOnSuccess = () => {}
    const { configs } = await resolve(context, {
      copy: ['assets'],
      onSuccess,
      format: {
        esm: {},
        cjs: { onSuccess: cjsOnSuccess },
        iife: {},
      },
    })
    expect(configs.map((c) => c.copy)).toEqual([
      ['assets'],
      undefined,
      undefined,
    ])
    expect(configs.map((c) => c.onSuccess)).toEqual([
      onSuccess,
      cjsOnSuccess,
      undefined,
    ])
  })
})
