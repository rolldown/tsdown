import { readFileSync } from 'node:fs'
import path from 'node:path'
import { extractLightningCssModuleExports } from './modules.ts'
import { compilePreprocessor, getPreprocessorLang } from './preprocessors.ts'
import { getCssResolver, resolveWithResolver } from './resolve.ts'
import { matchSpecifier } from './utils.ts'
import type {
  LightningCSSOptions,
  PreprocessorOptions,
  ResolvedCssOptions,
} from './options.ts'
import type { ComposedCssModules } from './post.ts'
import type {
  CSSModuleExports,
  CSSModuleReferences,
  CSSModulesConfig,
  Targets,
} from 'lightningcss'
import type { Logger } from 'tsdown/internal'

const encoder = new TextEncoder()
const decoder = new TextDecoder()

const RE_URL = /^(?:[a-z]+:)?\/\//i
const RE_AT_IMPORT = /@import\b/i

export interface RawLightningCssModule {
  code: string
  map?: string
  exports: CSSModuleExports
  references: CSSModuleReferences
  deps: string[]
}

export interface CompileCssModuleOptions extends BundleCssOptions {
  id: string
  composed: ComposedCssModules
  cache: Map<string, Promise<RawLightningCssModule>>
}

export interface TransformCssOptions {
  target?: string[]
  lightningcss?: LightningCSSOptions
  minify?: boolean
  cssModules?: boolean | CSSModulesConfig
  sourceMap?: boolean
  inputSourceMap?: string
}

export interface TransformCssResult {
  code: string
  map?: string
  modules?: Record<string, string>
}

export interface BundleCssOptions {
  target?: string[]
  lightningcss?: LightningCSSOptions
  minify?: boolean
  cssModules?: boolean | CSSModulesConfig
  preprocessorOptions?: PreprocessorOptions
  sourceMap?: boolean
  logger: Logger
  neverBundle?: ResolvedCssOptions['neverBundle']
}

export interface BundleCssResult {
  code: string
  deps: string[]
  map?: string
  modules?: Record<string, string>
}

export async function transformWithLightningCSS(
  code: string,
  filename: string,
  options: TransformCssOptions,
): Promise<TransformCssResult> {
  const targets =
    options.lightningcss?.targets ??
    (options.target ? esbuildTargetToLightningCSS(options.target) : undefined)
  if (
    !targets &&
    !options.lightningcss &&
    !options.minify &&
    !options.cssModules
  ) {
    return { code }
  }

  const { transform } = await import('lightningcss')
  const result = transform({
    filename,
    code: encoder.encode(code),
    ...options.lightningcss,
    targets,
    minify: options.minify,
    cssModules: options.cssModules,
    sourceMap: options.sourceMap,
    inputSourceMap: options.inputSourceMap,
  })

  return {
    code: decoder.decode(result.code),
    map: result.map ? decoder.decode(result.map) : undefined,
    modules: result.exports
      ? extractLightningCssModuleExports(result.exports)
      : undefined,
  }
}

function wrapSyntaxError(err: unknown): never {
  if (err instanceof SyntaxError && 'fileName' in err) {
    // Rolldown always sets `id` to the module being transformed. Make it
    // read-only, so that the error points to the file with the syntax error.
    Object.defineProperty(err, 'id', {
      value: err.fileName,
      writable: false,
      enumerable: true,
      configurable: true,
    })
  }
  throw err
}

function resolveCssSpecifier(
  specifier: string,
  from: string,
  logger: Logger,
): string {
  const resolved = resolveWithResolver(getCssResolver(), specifier, from)
  if (!resolved) {
    logger.warn(
      `[@tsdown/css] Failed to resolve import '${specifier}' from '${from}'`,
    )
    return path.resolve(path.dirname(from), specifier)
  }
  return resolved
}

export async function bundleWithLightningCSS(
  filename: string,
  options: BundleCssOptions,
  code?: string,
): Promise<BundleCssResult> {
  const targets =
    options.lightningcss?.targets ??
    (options.target ? esbuildTargetToLightningCSS(options.target) : undefined)

  const deps: string[] = []

  const { bundleAsync } = await import('lightningcss')
  const result = await bundleAsync({
    filename,
    ...options.lightningcss,
    targets,
    minify: options.minify,
    cssModules: options.cssModules,
    sourceMap: options.sourceMap,
    resolver: {
      async read(filePath: string) {
        if (filePath !== filename) {
          deps.push(filePath)
        }
        // The supplied source is already preprocessed.
        if (code != null && filePath === filename) return code
        // Note: LightningCSS explicitly recommends using `readFileSync` instead
        // of `readFile` for better performance.
        const fileCode = readFileSync(filePath, 'utf8')
        const lang = getPreprocessorLang(filePath)
        if (lang) {
          const preprocessed = await compilePreprocessor(
            lang,
            fileCode,
            filePath,
            options.preprocessorOptions,
          )
          deps.push(...preprocessed.deps)
          return preprocessed.code
        }
        return fileCode
      },
      resolve(specifier: string, from: string) {
        if (
          RE_URL.test(specifier) ||
          matchSpecifier(specifier, options.neverBundle)
        ) {
          return { external: specifier }
        }
        return resolveCssSpecifier(specifier, from, options.logger)
      },
    },
  }).catch((err) => wrapSyntaxError(err))

  return {
    code: decoder.decode(result.code),
    deps,
    map: result.map ? decoder.decode(result.map) : undefined,
    modules: result.exports
      ? extractLightningCssModuleExports(result.exports)
      : undefined,
  }
}

function collectDirectDepSpecifiers(raw: RawLightningCssModule): string[] {
  const specs: string[] = []
  const seen = new Set<string>()
  const add = (spec: string) => {
    if (!seen.has(spec)) {
      seen.add(spec)
      specs.push(spec)
    }
  }

  for (const [, value] of Object.entries(raw.exports).toSorted(([a], [b]) =>
    a.localeCompare(b),
  )) {
    for (const c of value.composes) {
      if (c.type === 'dependency') add(c.specifier)
    }
  }
  for (const [, ref] of Object.entries(raw.references).toSorted(([a], [b]) =>
    a.localeCompare(b),
  )) {
    add(ref.specifier)
  }

  return specs
}

function replaceModuleReferences(
  css: string,
  filePath: string,
  references: CSSModuleReferences,
  loadedModules: Map<string, RawLightningCssModule>,
  resolveSpec: (specifier: string, from: string) => string,
): string {
  for (const [placeholder, ref] of Object.entries(references)) {
    const depPath = resolveSpec(ref.specifier, filePath)
    const targetName = loadedModules.get(depPath)?.exports[ref.name]?.name
    if (targetName) {
      css = css.replaceAll(placeholder, targetName)
    }
  }
  return css
}

function flattenLightningCssExports(
  entryFile: string,
  entryExports: CSSModuleExports,
  loadedModules: Map<string, RawLightningCssModule>,
  resolveSpec: (specifier: string, from: string) => string,
): Record<string, string> {
  const modules: Record<string, string> = {}
  const sortedEntries = Object.entries(entryExports).toSorted(([a], [b]) =>
    a.localeCompare(b),
  )

  for (const [key] of sortedEntries) {
    const names: string[] = []
    const seenNames = new Set<string>()
    const seenExports = new Set<string>()

    const addName = (name: string) => {
      if (!seenNames.has(name)) {
        seenNames.add(name)
        names.push(name)
      }
    }

    const visitExport = (
      file: string,
      exportKey: string,
      exportsObj: CSSModuleExports,
    ) => {
      const visitId = `${file}\0${exportKey}`
      if (seenExports.has(visitId)) return
      seenExports.add(visitId)

      const exp = exportsObj[exportKey]
      if (!exp) return
      addName(exp.name)

      for (const c of exp.composes) {
        switch (c.type) {
          case 'global':
            addName(c.name)
            break
          case 'local': {
            addName(c.name)
            const localEntry = Object.entries(exportsObj).find(
              ([, v]) => v.name === c.name,
            )
            if (localEntry) {
              visitExport(file, localEntry[0], exportsObj)
            }
            break
          }
          case 'dependency': {
            const depPath = resolveSpec(c.specifier, file)
            const depRaw = loadedModules.get(depPath)
            if (depRaw) {
              visitExport(depPath, c.name, depRaw.exports)
            }
            break
          }
        }
      }
    }

    visitExport(entryFile, key, entryExports)
    modules[key] = names.join(' ')
  }

  return modules
}

export async function compileCssModuleWithLightningCSS(
  filename: string,
  options: CompileCssModuleOptions,
  code: string,
): Promise<BundleCssResult> {
  const targets =
    options.lightningcss?.targets ??
    (options.target ? esbuildTargetToLightningCSS(options.target) : undefined)
  const { transform } = await import('lightningcss')

  const transformSingle = async (
    filePath: string,
    fileCode: string,
    withSourceMap: boolean,
  ): Promise<RawLightningCssModule> => {
    let result
    try {
      result = transform({
        filename: filePath,
        code: encoder.encode(fileCode),
        ...options.lightningcss,
        targets,
        minify: options.minify,
        cssModules: options.cssModules,
        sourceMap: withSourceMap,
      })
    } catch (err) {
      wrapSyntaxError(err)
    }

    let cssCode = decoder.decode(result.code)
    let map = result.map ? decoder.decode(result.map) : undefined
    const fileDeps: string[] = []

    // Inline any `@import` rules without re-scoping this module's already
    // transformed selectors.
    if (RE_AT_IMPORT.test(cssCode)) {
      const bundled = await bundleWithLightningCSS(
        filePath,
        {
          ...options,
          cssModules: undefined,
          sourceMap: withSourceMap,
        },
        cssCode,
      )
      cssCode = bundled.code
      map = bundled.map ?? map
      fileDeps.push(...bundled.deps)
    }

    return {
      code: cssCode,
      map,
      exports: result.exports ?? {},
      references: result.references ?? {},
      deps: fileDeps,
    }
  }

  const loadDep = (depPath: string): Promise<RawLightningCssModule> => {
    const cached = options.cache.get(depPath)
    if (cached) return cached

    const promise = (async () => {
      let fileCode = readFileSync(depPath, 'utf8')
      const preDeps: string[] = []
      const lang = getPreprocessorLang(depPath)
      if (lang) {
        const preprocessed = await compilePreprocessor(
          lang,
          fileCode,
          depPath,
          options.preprocessorOptions,
        )
        fileCode = preprocessed.code
        preDeps.push(...preprocessed.deps)
      }
      const raw = await transformSingle(depPath, fileCode, false)
      if (preDeps.length) raw.deps.push(...preDeps)
      return raw
    })()

    options.cache.set(depPath, promise)
    return promise
  }

  const resolvedSpecs = new Map<string, string>()
  const resolveSpec = (specifier: string, from: string): string => {
    const cacheKey = `${from}\0${specifier}`
    let resolved = resolvedSpecs.get(cacheKey)
    if (!resolved) {
      resolved = resolveCssSpecifier(specifier, from, options.logger)
      resolvedSpecs.set(cacheKey, resolved)
    }
    return resolved
  }

  const entryRaw = await transformSingle(
    filename,
    code,
    Boolean(options.sourceMap),
  )
  const deps: string[] = [...entryRaw.deps]
  const loadedModules = new Map<string, RawLightningCssModule>([
    [filename, entryRaw],
  ])
  const walked = new Set<string>()

  const ensureDeps = async (
    moduleKey: string,
    filePath: string,
    raw: RawLightningCssModule,
  ) => {
    if (walked.has(moduleKey)) return
    walked.add(moduleKey)

    const directDeps: string[] = []
    for (const specifier of collectDirectDepSpecifiers(raw)) {
      const depPath = resolveSpec(specifier, filePath)
      if (!directDeps.includes(depPath)) {
        directDeps.push(depPath)
      }
      if (!deps.includes(depPath)) {
        deps.push(depPath)
      }
      let depRaw = loadedModules.get(depPath)
      if (!depRaw) {
        depRaw = await loadDep(depPath)
        loadedModules.set(depPath, depRaw)
        for (const nestedDep of depRaw.deps) {
          if (!deps.includes(nestedDep)) deps.push(nestedDep)
        }
      }
      await ensureDeps(depPath, depPath, depRaw)
    }

    if (directDeps.length) {
      options.composed.deps.set(moduleKey, directDeps)
    }
  }

  await ensureDeps(options.id, filename, entryRaw)

  for (const [depPath, depRaw] of loadedModules) {
    if (depPath === filename) continue
    let depCode = replaceModuleReferences(
      depRaw.code,
      depPath,
      depRaw.references,
      loadedModules,
      resolveSpec,
    )
    if (depCode.length && !depCode.endsWith('\n')) {
      depCode += '\n'
    }
    options.composed.styles.set(depPath, depCode)
  }

  const entryCode = replaceModuleReferences(
    entryRaw.code,
    filename,
    entryRaw.references,
    loadedModules,
    resolveSpec,
  )

  return {
    code: entryCode,
    deps,
    map: entryRaw.map,
    modules: flattenLightningCssExports(
      filename,
      entryRaw.exports,
      loadedModules,
      resolveSpec,
    ),
  }
}

const TARGET_REGEX = /([a-z]+)(\d+(?:\.\d+)*)/g

const ESBUILD_LIGHTNINGCSS_MAPPING: Record<string, keyof Targets> = {
  chrome: 'chrome',
  edge: 'edge',
  firefox: 'firefox',
  ie: 'ie',
  ios: 'ios_saf',
  opera: 'opera',
  safari: 'safari',
}

function parseVersion(version: string): number | null {
  const [major, minor = 0, patch = 0] = version
    .split('-', 1)[0]
    .split('.')
    .map((v) => +v)

  if (Number.isNaN(major) || Number.isNaN(minor) || Number.isNaN(patch)) {
    return null
  }

  return (major << 16) | (minor << 8) | patch
}

export function esbuildTargetToLightningCSS(
  target: string[],
): Targets | undefined {
  let targets: Targets | undefined

  const targetString = target.join(' ').toLowerCase()
  const matches = [...targetString.matchAll(TARGET_REGEX)]

  for (const match of matches) {
    const name = match[1]
    const browser = ESBUILD_LIGHTNINGCSS_MAPPING[name]
    if (!browser) {
      continue
    }

    const version = match[2]
    const versionInt = parseVersion(version)
    if (versionInt == null) {
      continue
    }

    targets = targets || {}
    targets[browser] = versionInt
  }

  return targets
}
