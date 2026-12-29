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
import type { CSSModulesConfig, Targets } from 'lightningcss'
import type { Logger } from 'tsdown/internal'

const encoder = new TextEncoder()
const decoder = new TextDecoder()

const RE_URL = /^(?:[a-z]+:)?\/\//i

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
        if (code != null && filePath === filename) return hoistImports(code)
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
          return hoistImports(preprocessed.code)
        }
        return hoistImports(fileCode)
      },
      resolve(specifier: string, from: string) {
        if (
          RE_URL.test(specifier) ||
          matchSpecifier(specifier, options.neverBundle)
        ) {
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
  }).catch((err) => {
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
  })

  return {
    code: decoder.decode(result.code),
    deps,
    map: result.map ? decoder.decode(result.map) : undefined,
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

const RE_PREAMBLE_AT_RULE =
  /^(\s*(?:\/\*[\s\S]*?\*\/\s*)*)@([\w-]+)(?:[^;{]|\([^)]*\))*;/

/**
 * Lightning CSS only inlines `@import` rules that precede all other rules
 * (except `@charset` and `@layer`), per the CSS spec. Tool-specific
 * at-rules such as Tailwind's `@source` are commonly written before local
 * `@import`s, which would otherwise be left in the output pointing at a
 * file that is not emitted. Hoist `@import`s within the leading at-rule
 * preamble above those at-rules so they can be inlined. Imports after a
 * style rule or a block at-rule are left untouched.
 */
function hoistImports(code: string): string {
  if (!code.includes('@import')) return code

  const statements: { name: string; text: string }[] = []
  let rest = code
  let match: RegExpExecArray | null
  while ((match = RE_PREAMBLE_AT_RULE.exec(rest))) {
    statements.push({ name: match[2].toLowerCase(), text: match[0].trim() })
    rest = rest.slice(match[0].length)
  }

  const firstOther = statements.findIndex(
    ({ name }) => name !== 'charset' && name !== 'layer' && name !== 'import',
  )
  const hasLateImport =
    firstOther !== -1 &&
    statements.some(
      ({ name }, index) => name === 'import' && index > firstOther,
    )
  if (!hasLateImport) return code

  const rank = (name: string): number =>
    name === 'charset' ? 0 : name === 'layer' ? 1 : name === 'import' ? 2 : 3
  const sorted = [...statements].sort((a, b) => rank(a.name) - rank(b.name))
  return `${sorted.map(({ text }) => text).join('\n')}\n${rest.trimStart()}`
}
