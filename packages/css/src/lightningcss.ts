import { readFileSync } from 'node:fs'
import path from 'node:path'
import { extractLightningCssModuleExports } from './modules.ts'
import { compilePreprocessor, getPreprocessorLang } from './preprocessors.ts'
import { getCssResolver, resolveWithResolver } from './resolve.ts'
import { hoistNestedImports } from './utils.ts'
import type { LightningCSSOptions, PreprocessorOptions } from './options.ts'
import type { CSSModulesConfig, Targets } from 'lightningcss'
import type { Logger } from 'tsdown/internal'

const encoder = new TextEncoder()
const decoder = new TextDecoder()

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
  /** Keep the `@import` of a specifier as is instead of inlining it. */
  external?: (specifier: string, importer: string) => boolean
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

export async function bundleWithLightningCSS(
  filename: string,
  options: BundleCssOptions,
  code?: string,
): Promise<BundleCssResult> {
  const targets =
    options.lightningcss?.targets ??
    (options.target ? esbuildTargetToLightningCSS(options.target) : undefined)

  const deps: string[] = []
  let hasNestedExternal = false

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
        let fileCode: string
        if (code != null && filePath === filename) {
          fileCode = code
        } else {
          // Note: LightningCSS explicitly recommends using `readFileSync` instead
          // of `readFile` for better performance.
          fileCode = readFileSync(filePath, 'utf8')
        }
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
        if (options.external?.(specifier, filename)) {
          if (from !== filename) hasNestedExternal = true
          return { external: specifier }
        }
        const resolved = resolveWithResolver(getCssResolver(), specifier, from)
        if (!resolved) {
          options.logger.warn(
            `[@tsdown/css] Failed to resolve import '${specifier}' from '${from}'`,
          )
          return path.resolve(path.dirname(from), specifier)
        }
        return resolved
      },
    },
  })

  // Lightning CSS can emit a nested external import after a sibling's rules.
  const css = decoder.decode(result.code)
  const output = hasNestedExternal ? hoistNestedImports(css) : css
  return {
    code: output,
    deps,
    map: result.map && output === css ? decoder.decode(result.map) : undefined,
    modules: result.exports
      ? extractLightningCssModuleExports(result.exports)
      : undefined,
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
