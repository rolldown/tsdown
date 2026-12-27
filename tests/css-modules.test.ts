import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import { testBuild } from './utils.ts'

async function readOutputFiles(
  outputDir: string,
): Promise<{ outputFiles: string[]; fileMap: Record<string, string> }> {
  const outputFiles = (await readdir(outputDir)).toSorted()
  const entries = await Promise.all(
    outputFiles.map(async (file) => [
      file,
      await readFile(path.join(outputDir, file), 'utf8'),
    ]),
  )
  return { outputFiles, fileMap: Object.fromEntries(entries) }
}

const animationCss = `
  :root { --fade-animation: fade-out 2s ease-in-out }
  .fade { animation: var(--fade-animation) }
  @keyframes fade-out {
    from { opacity: 1 }
    to { opacity: 0 }
  }
`

describe('lightningcss css modules options', () => {
  test.for([
    { extension: 'css', minify: false },
    { extension: 'css', minify: true },
    { extension: 'scss', minify: false },
    { extension: 'scss', minify: true },
  ])(
    'preserves animation names with $extension and minify=$minify',
    async ({ extension, minify }, context) => {
      const { fileMap } = await testBuild({
        context,
        files: {
          'index.ts': `import './global.css'\nexport { default as styles } from './app.module.${extension}'`,
          [`app.module.${extension}`]: animationCss,
          'global.css': '.global { color: red }',
        },
        options: {
          css: {
            minify,
            lightningcss: {
              cssModules: { animation: false, pattern: 'scoped_[local]' },
            },
          },
        },
      })

      const css = fileMap['style.css']
      expect(css).toContain('@keyframes fade-out')
      expect(css).toMatch(/--fade-animation:\s*fade-out 2s ease-in-out/)
      expect(css).toContain('var(--fade-animation)')
      expect(css).toContain('.scoped_fade')
      expect(css).toContain('.global')
      expect(css).not.toContain('scoped_global')
      expect(css).not.toContain('scoped_scoped_')
      expect(fileMap['index.mjs']).toContain('"scoped_fade"')
    },
  )

  test.for([
    {
      modules: { generateScopedName: 'custom_[local]' },
      className: 'custom_fade',
    },
    { modules: { scopeBehaviour: 'global' as const }, className: 'fade' },
  ])(
    'prefers tsdown modules options for $className',
    async ({ modules, className }, context) => {
      const { fileMap } = await testBuild({
        context,
        files: {
          'index.ts': `export { default as styles } from './app.module.css'`,
          'app.module.css': animationCss,
        },
        options: {
          css: {
            modules,
            lightningcss: {
              cssModules: { animation: false, pattern: 'lightning_[local]' },
            },
          },
        },
      })

      expect(fileMap['style.css']).toContain('@keyframes fade-out')
      expect(fileMap['style.css']).toContain(`.${className}`)
      expect(fileMap['style.css']).not.toContain('lightning_')
      expect(fileMap['index.mjs']).toContain(`"${className}"`)
    },
  )

  test.for([
    { filename: 'app.css', modules: undefined },
    { filename: 'app.module.css', modules: false as const },
  ])(
    'does not scope $filename with modules=$modules',
    async ({ filename, modules }, context) => {
      const { fileMap } = await testBuild({
        context,
        files: {
          'index.ts': `import './${filename}'`,
          [filename]: animationCss,
        },
        options: {
          css: {
            modules,
            minify: true,
            lightningcss: {
              cssModules: { animation: false, pattern: 'scoped_[local]' },
            },
          },
        },
      })

      expect(fileMap['style.css']).toContain('.fade')
      expect(fileMap['style.css']).toContain('@keyframes fade-out')
      expect(fileMap['style.css']).not.toContain('scoped_')
    },
  )
})

describe('css modules composes deduplication (#979)', () => {
  test.for([
    { transformer: 'lightningcss' as const, splitting: false, minify: false },
    { transformer: 'lightningcss' as const, splitting: false, minify: true },
    { transformer: 'lightningcss' as const, splitting: true, minify: false },
    { transformer: 'postcss' as const, splitting: false, minify: false },
    { transformer: 'postcss' as const, splitting: false, minify: true },
    { transformer: 'postcss' as const, splitting: true, minify: false },
  ])(
    'deduplicates shared composed module ($transformer, splitting=$splitting, minify=$minify)',
    async ({ transformer, splitting, minify }, context) => {
      const { outputDir } = await testBuild({
        context,
        snapshot: false,
        files: {
          'index.ts': [
            `export { default as button } from './button.module.css'`,
            `export { default as accordion } from './accordion.module.css'`,
          ].join('\n'),
          'common.module.css': `.clickable { cursor: pointer; }\n.other { opacity: 0.8; }`,
          'button.module.css': `.button { composes: clickable from './common.module.css'; color: blue; }`,
          'accordion.module.css': `.accordion { composes: clickable from './common.module.css'; color: green; }`,
        },
        options: {
          css: {
            transformer,
            splitting,
            minify,
            modules: { generateScopedName: 'mod_[local]' },
          },
        },
      })
      const { fileMap } = await readOutputFiles(outputDir)

      const js = fileMap['index.mjs']
      expect(js).toContain('mod_button mod_clickable')
      expect(js).toContain('mod_accordion mod_clickable')

      const css = fileMap[splitting ? 'index.css' : 'style.css']
      expect(css.match(/\.mod_clickable\b/g)).toHaveLength(1)
      expect(css.match(/\.mod_other\b/g)).toHaveLength(1)
      expect(css.match(/\.mod_button\b/g)).toHaveLength(1)
      expect(css.match(/\.mod_accordion\b/g)).toHaveLength(1)

      // Cascade order: composed base rules precede dependent consumers
      expect(css.indexOf('.mod_clickable')).toBeLessThan(
        css.indexOf('.mod_button'),
      )
      expect(css.indexOf('.mod_clickable')).toBeLessThan(
        css.indexOf('.mod_accordion'),
      )
    },
  )

  test.for(['lightningcss', 'postcss'] as const)(
    'deduplicates transitive and diamond composes (%s)',
    async (transformer, context) => {
      const { outputDir } = await testBuild({
        context,
        snapshot: false,
        files: {
          'index.ts': [
            `export { default as leafA } from './leafA.module.css'`,
            `export { default as leafB } from './leafB.module.css'`,
          ].join('\n'),
          'base.module.css': `.base { display: flex; color: black; }`,
          'mid.module.css': `.mid { composes: base from './base.module.css'; padding: 4px; color: gray; }`,
          'leafA.module.css': `.leafA { composes: mid from './mid.module.css'; color: blue; }`,
          'leafB.module.css': `.leafB { composes: mid from './mid.module.css'; composes: base from './base.module.css'; color: green; }`,
        },
        options: {
          css: {
            transformer,
            modules: { generateScopedName: 'mod_[local]' },
          },
        },
      })
      const { fileMap } = await readOutputFiles(outputDir)

      const js = fileMap['index.mjs']
      expect(js).toContain('mod_leafA mod_mid mod_base')
      expect(js).toContain('mod_leafB mod_mid mod_base')

      const css = fileMap['style.css']
      expect(css.match(/\.mod_base\b/g)).toHaveLength(1)
      expect(css.match(/\.mod_mid\b/g)).toHaveLength(1)
      expect(css.match(/\.mod_leafA\b/g)).toHaveLength(1)
      expect(css.match(/\.mod_leafB\b/g)).toHaveLength(1)

      // Cascade order: base -> mid -> leaves
      expect(css.indexOf('.mod_base')).toBeLessThan(css.indexOf('.mod_mid'))
      expect(css.indexOf('.mod_mid')).toBeLessThan(css.indexOf('.mod_leafA'))
      expect(css.indexOf('.mod_mid')).toBeLessThan(css.indexOf('.mod_leafB'))
    },
  )

  test.for([
    { transformer: 'lightningcss' as const, order: 'consumer-first' as const },
    { transformer: 'lightningcss' as const, order: 'common-first' as const },
    { transformer: 'postcss' as const, order: 'consumer-first' as const },
    { transformer: 'postcss' as const, order: 'common-first' as const },
  ])(
    'deduplicates direct import + composes ($transformer, $order)',
    async ({ transformer, order }, context) => {
      const imports =
        order === 'consumer-first'
          ? [
              `export { default as button } from './button.module.css'`,
              `export { default as common } from './common.module.css'`,
            ]
          : [
              `export { default as common } from './common.module.css'`,
              `export { default as button } from './button.module.css'`,
            ]

      const { outputDir } = await testBuild({
        context,
        snapshot: false,
        files: {
          'index.ts': imports.join('\n'),
          'common.module.css': `.clickable { cursor: pointer; color: red; }`,
          'button.module.css': `.button { composes: clickable from './common.module.css'; color: blue; }`,
        },
        options: {
          css: {
            transformer,
            modules: { generateScopedName: 'mod_[local]' },
          },
        },
      })
      const { fileMap } = await readOutputFiles(outputDir)

      const js = fileMap['index.mjs']
      expect(js).toContain('mod_button mod_clickable')
      expect(js).toContain('"mod_clickable"')

      const css = fileMap['style.css']
      expect(css.match(/\.mod_clickable\b/g)).toHaveLength(1)
      expect(css.match(/\.mod_button\b/g)).toHaveLength(1)
      expect(css.indexOf('.mod_clickable')).toBeLessThan(
        css.indexOf('.mod_button'),
      )
    },
  )

  test.for(['lightningcss', 'postcss'] as const)(
    'deduplicates across multiple entries with splitting=false and shared chunks with splitting=true (%s)',
    async (transformer, context) => {
      const files = {
        'a.ts': `export { default as a } from './a.module.css'\nexport { default as common } from './common.module.css'`,
        'b.ts': `export { default as b } from './b.module.css'\nexport { default as common } from './common.module.css'`,
        'common.module.css': `.clickable { cursor: pointer; }`,
        'a.module.css': `.a { composes: clickable from './common.module.css'; color: blue; }`,
        'b.module.css': `.b { composes: clickable from './common.module.css'; color: green; }`,
      }

      const mergedBuild = await testBuild({
        context,
        snapshot: false,
        files,
        options: {
          entry: ['a.ts', 'b.ts'],
          css: {
            transformer,
            splitting: false,
            modules: { generateScopedName: 'mod_[local]' },
          },
        },
      })
      const merged = await readOutputFiles(mergedBuild.outputDir)
      expect(
        merged.fileMap['style.css'].match(/\.mod_clickable\b/g),
      ).toHaveLength(1)
      expect(
        merged.fileMap['style.css'].indexOf('.mod_clickable'),
      ).toBeLessThan(merged.fileMap['style.css'].indexOf('.mod_a'))
      expect(
        merged.fileMap['style.css'].indexOf('.mod_clickable'),
      ).toBeLessThan(merged.fileMap['style.css'].indexOf('.mod_b'))

      const splitBuild = await testBuild({
        context,
        snapshot: false,
        files,
        options: {
          entry: ['a.ts', 'b.ts'],
          css: {
            transformer,
            splitting: true,
            modules: { generateScopedName: 'mod_[local]' },
          },
        },
      })
      const split = await readOutputFiles(splitBuild.outputDir)
      const sharedCssName = split.outputFiles.find(
        (f) => f.endsWith('.css') && f !== 'a.css' && f !== 'b.css',
      )
      expect(sharedCssName).toBeDefined()
      expect(split.fileMap[sharedCssName!]).toContain('.mod_clickable')
      expect(split.fileMap['a.css']).toContain('.mod_a')
      expect(split.fileMap['a.css']).not.toContain('.mod_clickable')
      expect(split.fileMap['b.css']).toContain('.mod_b')
      expect(split.fileMap['b.css']).not.toContain('.mod_clickable')
    },
  )

  test.for(['lightningcss', 'postcss'] as const)(
    'emits composed CSS when consumer has no own declarations (%s)',
    async (transformer, context) => {
      const { outputDir } = await testBuild({
        context,
        snapshot: false,
        files: {
          'index.ts': [
            `export { default as a } from './a.module.css'`,
            `export { default as b } from './b.module.css'`,
          ].join('\n'),
          'common.module.css': `.clickable { cursor: pointer; }`,
          'a.module.css': `.a { composes: clickable from './common.module.css'; }`,
          'b.module.css': `.b { composes: clickable from './common.module.css'; }`,
        },
        options: {
          css: {
            transformer,
            minify: true,
            inject: true,
            modules: { generateScopedName: 'mod_[local]' },
          },
        },
      })
      const { fileMap, outputFiles } = await readOutputFiles(outputDir)

      expect(outputFiles).toContain('style.css')
      expect(fileMap['index.mjs']).toContain('import "./style.css"')
      expect(fileMap['index.mjs']).toContain('mod_a mod_clickable')
      expect(fileMap['index.mjs']).toContain('mod_b mod_clickable')
      expect(fileMap['style.css'].match(/\.mod_clickable\b/g)).toHaveLength(1)
    },
  )

  test.for(['lightningcss', 'postcss'] as const)(
    'handles circular composes without duplicating or hanging (%s)',
    async (transformer, context) => {
      const { outputDir } = await testBuild({
        context,
        snapshot: false,
        files: {
          'index.ts': [
            `export { default as a } from './a.module.css'`,
            `export { default as b } from './b.module.css'`,
          ].join('\n'),
          'a.module.css': `.a { composes: b from './b.module.css'; color: red; }`,
          'b.module.css': `.b { composes: a from './a.module.css'; color: blue; }`,
        },
        options: {
          css: {
            transformer,
            modules: { generateScopedName: 'mod_[local]' },
          },
        },
      })
      const { fileMap } = await readOutputFiles(outputDir)

      expect(fileMap['index.mjs']).toContain('mod_a mod_b')
      expect(fileMap['index.mjs']).toContain('mod_b mod_a')
      expect(fileMap['style.css'].match(/\.mod_a\b/g)).toHaveLength(1)
      expect(fileMap['style.css'].match(/\.mod_b\b/g)).toHaveLength(1)
    },
  )

  test.for(['lightningcss', 'postcss'] as const)(
    'does not emit composed CSS for tree-shaken modules (%s)',
    async (transformer, context) => {
      const { outputDir } = await testBuild({
        context,
        snapshot: false,
        files: {
          'index.ts': [
            `import unused from './unused.module.css'`,
            `export { default as used } from './used.module.css'`,
            `void 0`,
          ].join('\n'),
          'secret.module.css': `.secret { display: none; }`,
          'unused.module.css': `.unused { composes: secret from './secret.module.css'; color: red; }`,
          'used.module.css': `.used { color: blue; }`,
        },
        options: {
          css: {
            transformer,
            modules: { generateScopedName: 'mod_[local]' },
          },
        },
      })
      const { fileMap } = await readOutputFiles(outputDir)

      expect(fileMap['style.css']).toContain('.mod_used')
      expect(fileMap['style.css']).not.toContain('.mod_unused')
      expect(fileMap['style.css']).not.toContain('.mod_secret')
    },
  )

  test.for(['lightningcss', 'postcss'] as const)(
    'supports localsConvention camelCaseOnly with hyphenated composes (%s)',
    async (transformer, context) => {
      const { outputDir } = await testBuild({
        context,
        snapshot: false,
        files: {
          'index.ts': [
            `export { default as a } from './a.module.css'`,
            `export { default as b } from './b.module.css'`,
          ].join('\n'),
          'common.module.css': `.my-clickable { cursor: pointer; }`,
          'a.module.css': `.btn-a { composes: my-clickable from './common.module.css'; color: blue; }`,
          'b.module.css': `.btn-b { composes: my-clickable from './common.module.css'; color: green; }`,
        },
        options: {
          css: {
            transformer,
            modules: {
              generateScopedName: 'mod_[local]',
              localsConvention: 'camelCaseOnly',
            },
          },
        },
      })
      const { fileMap } = await readOutputFiles(outputDir)

      const js = fileMap['index.mjs']
      expect(js).toContain('"btnA": "mod_btn-a mod_my-clickable"')
      expect(js).toContain('"btnB": "mod_btn-b mod_my-clickable"')
      expect(fileMap['style.css'].match(/\.mod_my-clickable\b/g)).toHaveLength(
        1,
      )
    },
  )

  test.for(['lightningcss', 'postcss'] as const)(
    'deduplicates composed Sass modules (%s)',
    async (transformer, context) => {
      const { outputDir } = await testBuild({
        context,
        snapshot: false,
        files: {
          'index.ts': [
            `export { default as a } from './a.module.scss'`,
            `export { default as b } from './b.module.scss'`,
          ].join('\n'),
          'common.module.scss': `$cursor: pointer;\n.clickable { cursor: $cursor; }`,
          'a.module.scss': `.a { composes: clickable from './common.module.scss'; color: blue; }`,
          'b.module.scss': `.b { composes: clickable from './common.module.scss'; color: green; }`,
        },
        options: {
          css: {
            transformer,
            modules: { generateScopedName: 'mod_[local]' },
          },
        },
      })
      const { fileMap } = await readOutputFiles(outputDir)

      expect(fileMap['index.mjs']).toContain('mod_a mod_clickable')
      expect(fileMap['index.mjs']).toContain('mod_b mod_clickable')
      expect(fileMap['style.css'].match(/\.mod_clickable\b/g)).toHaveLength(1)
    },
  )

  test.for(['lightningcss', 'postcss'] as const)(
    'handles composing from a non-module css file alongside global import (%s)',
    async (transformer, context) => {
      const { outputDir } = await testBuild({
        context,
        snapshot: false,
        files: {
          'index.ts': [
            `import './shared.css'`,
            `export { default as a } from './a.module.css'`,
            `export { default as b } from './b.module.css'`,
          ].join('\n'),
          'shared.css': `.shared { cursor: pointer; }`,
          'a.module.css': `.a { composes: shared from './shared.css'; color: blue; }`,
          'b.module.css': `.b { composes: shared from './shared.css'; color: green; }`,
        },
        options: {
          css: {
            transformer,
            modules: { generateScopedName: 'mod_[local]' },
          },
        },
      })
      const { fileMap } = await readOutputFiles(outputDir)

      const css = fileMap['style.css']
      expect(css.match(/(?<!_)\.shared\b/g)).toHaveLength(1)
      expect(css.match(/\.mod_shared\b/g)).toHaveLength(1)
      expect(fileMap['index.mjs']).toContain('mod_a mod_shared')
      expect(fileMap['index.mjs']).toContain('mod_b mod_shared')
    },
  )

  test.for(['lightningcss', 'postcss'] as const)(
    'keeps composed rules inside ?inline CSS modules (%s)',
    async (transformer, context) => {
      const { outputDir } = await testBuild({
        context,
        snapshot: false,
        files: {
          'index.ts': `export { default as css } from './a.module.css?inline'`,
          'common.module.css': `.clickable { cursor: pointer; }`,
          'a.module.css': `.a { composes: clickable from './common.module.css'; color: blue; }`,
        },
        options: {
          css: {
            transformer,
            modules: { generateScopedName: 'mod_[local]' },
          },
        },
      })
      const { fileMap, outputFiles } = await readOutputFiles(outputDir)

      expect(outputFiles).toEqual(['index.mjs'])
      expect(fileMap['index.mjs']).toContain('.mod_clickable')
      expect(fileMap['index.mjs']).toContain('.mod_a')
    },
  )

  test('deduplicates lightningcss dashedIdents references', async (context) => {
    const { outputDir } = await testBuild({
      context,
      snapshot: false,
      files: {
        'index.ts': [
          `export { default as a } from './a.module.css'`,
          `export { default as b } from './b.module.css'`,
        ].join('\n'),
        'vars.module.css': `:root { --brand: #123456; }`,
        'a.module.css': `.a { color: var(--brand from './vars.module.css'); }`,
        'b.module.css': `.b { background: var(--brand from './vars.module.css'); }`,
      },
      options: {
        css: {
          lightningcss: {
            cssModules: { dashedIdents: true, pattern: 'mod_[local]' },
          },
        },
      },
    })
    const { fileMap } = await readOutputFiles(outputDir)

    const css = fileMap['style.css']
    expect(css.match(/--mod_brand\s*:/g)).toHaveLength(1)
    expect(css).toContain('var(--mod_brand)')
    expect(css.indexOf('--mod_brand:')).toBeLessThan(css.indexOf('.mod_a'))
    expect(css.indexOf('--mod_brand:')).toBeLessThan(css.indexOf('.mod_b'))
  })
})
