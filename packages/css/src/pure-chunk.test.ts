import { describe, expect, test } from 'vitest'
import { removePureCssChunks } from './pure-chunk.ts'
import type { InternalModuleFormat, OutputAsset, OutputChunk } from 'rolldown'

function createChunk(
  fileName: string,
  code: string,
  options: {
    imports?: string[]
    moduleIds?: string[]
    exports?: string[]
    isEntry?: boolean
  } = {},
): OutputChunk {
  const moduleIds = options.moduleIds ?? []
  return {
    type: 'chunk',
    fileName,
    name: fileName,
    code,
    imports: options.imports ?? [],
    dynamicImports: [],
    exports: options.exports ?? [],
    moduleIds,
    modules: Object.fromEntries(
      moduleIds.map((id) => [id, { renderedLength: code.length }]),
    ),
    isEntry: options.isEntry ?? false,
    isDynamicEntry: false,
    facadeModuleId: null,
    map: null,
    preliminaryFileName: fileName,
    sourcemapFileName: null,
  } as unknown as OutputChunk
}

function runRemove(
  importerFile: string,
  code: string,
  pureCssFiles: string[],
  otherImports: string[],
  format: InternalModuleFormat,
): string {
  const styles = new Map<string, string>()
  const bundle: Record<string, OutputChunk | OutputAsset> = {}

  for (const cssChunkFile of pureCssFiles) {
    const cssId = `/project/src/${cssChunkFile}.css`
    styles.set(cssId, '.a { color: red }')
    bundle[cssChunkFile] = createChunk(cssChunkFile, '', {
      moduleIds: [cssId],
    })
  }

  for (const jsFile of otherImports) {
    bundle[jsFile] = createChunk(jsFile, 'export const x = 1;\n', {
      moduleIds: [`/project/src/${jsFile}.ts`],
      exports: ['x'],
    })
  }

  bundle[importerFile] = createChunk(importerFile, code, {
    imports: [...pureCssFiles, ...otherImports],
    moduleIds: [`/project/src/${importerFile}.ts`],
    exports: ['main'],
    isEntry: true,
  })

  removePureCssChunks(bundle, styles, format)

  for (const cssChunkFile of pureCssFiles) {
    expect(bundle[cssChunkFile]).toBeUndefined()
  }

  return (bundle[importerFile] as OutputChunk).code
}

describe('removePureCssChunks', () => {
  test('does not strip sibling JS imports whose filename ends with the pure CSS chunk name (ESM & CJS)', () => {
    const esCode = 'import "./style.mjs";\nimport "./use-style.mjs";\n'
    const esOut = runRemove(
      'index.mjs',
      esCode,
      ['style.mjs'],
      ['use-style.mjs'],
      'es',
    )
    expect(esOut).toContain('import "./use-style.mjs";')
    expect(esOut).not.toContain('./style.mjs')
    expect(esOut).toHaveLength(esCode.length)

    const cjsCode = 'require("./style.cjs");\nrequire("./use-style.cjs");\n'
    const cjsOut = runRemove(
      'index.cjs',
      cjsCode,
      ['style.cjs'],
      ['use-style.cjs'],
      'cjs',
    )
    expect(cjsOut).toContain('require("./use-style.cjs");')
    expect(cjsOut).not.toContain('./style.cjs')
    expect(cjsOut).toHaveLength(cjsCode.length)
  })

  test('does not strip nested JS imports in another directory sharing the same basename', () => {
    const esCode = 'import "./Button/index.mjs";\nimport "./Modal/index.mjs";\n'
    const esOut = runRemove(
      'index.mjs',
      esCode,
      ['Button/index.mjs'],
      ['Modal/index.mjs'],
      'es',
    )
    expect(esOut).toContain('import "./Modal/index.mjs";')
    expect(esOut).not.toContain('./Button/index.mjs')
    expect(esOut).toHaveLength(esCode.length)

    const nestedImporterCode =
      'import "../Button/index.mjs";\nimport "../Modal/index.mjs";\n'
    const nestedOut = runRemove(
      'Card/index.mjs',
      nestedImporterCode,
      ['Button/index.mjs'],
      ['Modal/index.mjs'],
      'es',
    )
    expect(nestedOut).toContain('import "../Modal/index.mjs";')
    expect(nestedOut).not.toContain('../Button/index.mjs')
    expect(nestedOut).toHaveLength(nestedImporterCode.length)
  })

  test.each([
    [
      'statement followed by two pure CSS requires in a comma chain',
      'init(),require("./a.cjs"),require("./b.cjs");',
    ],
    [
      'pure CSS requires at start, middle, and end of comma chain',
      'require("./a.cjs"),init(),require("./b.cjs");',
    ],
    ['short-circuit expression', 'cond&&require("./a.cjs");'],
    [
      'block end without trailing semicolon (minified)',
      'function load(){init(),require("./a.cjs")}',
    ],
    [
      'template literal specifier emitted by minifier',
      'init(),require(`./a.cjs`),require(`./b.cjs`);',
    ],
    [
      'standalone multi-line CJS statements',
      '"use strict";\nrequire("./a.cjs");\nexports.ok = true;\n',
    ],
  ])(
    'preserves valid CJS syntax and exact byte length: %s',
    (_label, input) => {
      const out = runRemove('index.cjs', input, ['a.cjs', 'b.cjs'], [], 'cjs')
      expect(out).not.toContain('require(')
      expect(out).toHaveLength(input.length)
      expect(() => new Function('init', 'cond', 'exports', out)).not.toThrow()
    },
  )

  test('does not touch member calls like obj.require(...) or obj.import(...)', () => {
    const cjsInput = 'loader.require("./a.cjs");\nrequire("./a.cjs");\n'
    const cjsOut = runRemove('index.cjs', cjsInput, ['a.cjs'], [], 'cjs')
    expect(cjsOut).toContain('loader.require("./a.cjs");')
    expect(cjsOut).toHaveLength(cjsInput.length)
    expect(() => new Function('loader', cjsOut)).not.toThrow()

    const esInput = 'loader.import("./a.mjs");\nimport "./a.mjs";\n'
    const esOut = runRemove('index.mjs', esInput, ['a.mjs'], [], 'es')
    expect(esOut).toContain('loader.import("./a.mjs");')
    expect(esOut).toHaveLength(esInput.length)
  })
})
