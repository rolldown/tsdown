import { describe, expect, test } from 'vitest'
import { testBuild } from './utils.ts'
import type { Plugin } from 'rolldown'

describe('moduleSideEffects from other plugins', () => {
  // `dep` becomes unused by tree shaking, not by the TypeScript transform
  const files = {
    'index.ts': `export { b } from './mod'`,
    'mod.ts': `import { x } from 'dep'
      export const unused = () => x
      export const b = 1`,
    'node_modules/dep/index.js': `globalThis.dep = 1
      export const x = 1`,
  }
  const depPkg = (sideEffects?: boolean) => ({
    'node_modules/dep/package.json': JSON.stringify({
      name: 'dep',
      version: '1.0.0',
      type: 'module',
      main: 'index.js',
      sideEffects,
    }),
  })
  const sideEffectsPlugin = (moduleSideEffects: boolean): Plugin => ({
    name: 'side-effects',
    async resolveId(id, importer, options) {
      if (id !== 'dep') return
      const resolved = await this.resolve(id, importer, options)
      return resolved && { ...resolved, moduleSideEffects }
    },
  })

  test('false drops an unused bundled dependency', async (context) => {
    const { snapshot } = await testBuild({
      context,
      files: { ...files, ...depPkg() },
      options: {
        deps: { alwaysBundle: ['dep'], onlyBundle: false },
        plugins: [sideEffectsPlugin(false)],
      },
    })
    expect(snapshot).not.toContain('globalThis.dep')
  })

  test('true keeps a bundled dependency with sideEffects: false', async (context) => {
    const { snapshot } = await testBuild({
      context,
      files: { ...files, ...depPkg(false) },
      options: {
        deps: { alwaysBundle: ['dep'], onlyBundle: false },
        plugins: [sideEffectsPlugin(true)],
      },
    })
    expect(snapshot).toContain('globalThis.dep')
  })

  test('false drops an unused import that the plugin externalizes', async (context) => {
    const { snapshot } = await testBuild({
      context,
      files,
      options: {
        plugins: [
          {
            name: 'external',
            resolveId(id) {
              if (id !== 'dep') return
              return { id, external: true, moduleSideEffects: false }
            },
          },
        ],
      },
    })
    expect(snapshot).not.toContain('import "dep"')
  })

  test('external dependency with sideEffects: false is kept without a plugin', async (context) => {
    const { snapshot } = await testBuild({
      context,
      files: {
        ...files,
        ...depPkg(false),
        'index.ts': `import 'dep'
          export type { T } from 'dep'
          export { b } from './mod'`,
        'node_modules/dep/index.d.ts': `export type T = 1
          export declare const x: number`,
        'package.json': JSON.stringify({
          name: 'pkg',
          dependencies: { dep: '1.0.0' },
        }),
      },
      options: { dts: true },
    })
    expect(snapshot).toContain('import "dep"')
  })
})
