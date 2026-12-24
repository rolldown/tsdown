import { readFile } from 'node:fs/promises'
import { isBuiltin } from 'node:module'
import path from 'node:path'
import { createDebug } from 'obug'
import { RE_DTS, RE_NODE_MODULES } from 'rolldown-plugin-dts/internal'
import { and, id, importerId, include } from 'rolldown/filter'
import { parse, Visitor, type ESTree } from 'rolldown/utils'
import {
  matchPattern,
  resolveRegex,
  slash,
  toArray,
  typeAssert,
} from '../utils/general.ts'
import { styleText } from '../utils/style.ts'
import { shimFile } from './shims.ts'
import type { ResolvedConfig, UserConfig } from '../config/types.ts'
import type { TsdownBundle } from '../utils/chunks.ts'
import type { Logger } from '../utils/logger.ts'
import type { Arrayable } from '../utils/types.ts'
import type { PackageJson } from 'pkg-types'
import type { ExternalOption, Plugin, ResolvedId } from 'rolldown'

const debug = createDebug('tsdown:deps')

/**
 * Matches specifiers that follow npm package naming conventions,
 * e.g. `pkg`, `pkg/subpath`, `@scope/pkg/subpath`.
 */
const RE_PACKAGE_SPECIFIER =
  /^(?:@[a-z0-9-][a-z0-9-._]*\/)?[a-z0-9-][a-z0-9-._]*(?:\/|$)/

/**
 * `?inline` CSS is embedded as a string, so it can't stay an external import.
 */
const RE_CSS_INLINE = /\.(?:css|less|sass|scss|styl|stylus)\?(?:.*&)?inline\b/

const RE_BARE_SPECIFIER = /^[^.]/
const RE_ANY = /./
const RE_LEADING_AT = /^@/

type ResolveFn = () => Promise<ResolvedId | null>
type PkgJsonCache = Map<string, Promise<Record<string, any> | undefined>>

export type NoExternalFn = (
  id: string,
  importer: string | undefined,
) => boolean | null | undefined | void

export interface DepsConfig {
  /**
   * Mark dependencies as external (not bundled).
   * Accepts strings, regular expressions, or Rolldown's
   * {@linkcode ExternalOption}.
   *
   * Set to `true` to externalize **all** dependencies: every import that
   * follows npm package naming conventions is marked as external as written,
   * without resolving it. Other non-relative imports (e.g. `#` subpath
   * imports and path aliases like `~/`) are resolved, and kept external
   * only if they resolve into `node_modules`; otherwise the resolved local
   * file is bundled.
   *
   * Use {@linkcode alwaysBundle} to opt specific imports back into the bundle.
   */
  neverBundle?: true | ExternalOption
  /**
   * Force dependencies to be bundled, even if they are in `dependencies`, `peerDependencies`, or `optionalDependencies`.
   */
  alwaysBundle?: Arrayable<string | RegExp> | NoExternalFn
  /**
   * Whitelist of dependencies allowed to be bundled from `node_modules`.
   * Throws an error if any unlisted dependency is bundled.
   *
   * - `undefined` (default): Log an info-level hint if any `node_modules`
   *   dependencies are bundled.
   * - `false`: Disable the hint and all checks about bundled dependencies.
   *
   * Note: Be sure to include all required sub-dependencies as well.
   */
  onlyBundle?: Arrayable<string | RegExp> | false
  /**
   * Whitelist of packages that the emitted output is allowed to import.
   * Matched against the package name, so subpath imports (e.g. `cac/deno`)
   * are covered by listing the package (e.g. `cac`).
   * Node built-in modules are always allowed to be imported
   * when `platform` is `node`.
   *
   * Note: ES imports and dynamic import expressions are checked. CJS
   * `require` calls are not detected.
   */
  onlyImport?: Arrayable<string | RegExp>
  /**
   * Resolve dependency subpath imports to their actual package-relative paths
   * when externalizing packages without an `exports` field.
   *
   * @default false
   */
  resolveDepSubpath?: boolean

  /**
   * Override dependency bundling options for declaration file generation.
   */
  dts?: Pick<DepsConfig, 'alwaysBundle' | 'neverBundle'>
}

export interface ResolvedDepsConfig extends Pick<
  DepsConfig,
  'neverBundle' | 'resolveDepSubpath'
> {
  alwaysBundle?: NoExternalFn
  onlyBundle?: Array<string | RegExp> | false
  onlyImport?: Array<string | RegExp>

  /**
   * Override dependency bundling options for declaration file generation.
   */
  dts: Pick<ResolvedDepsConfig, 'alwaysBundle' | 'neverBundle'>
}

export function resolveDepsConfig(
  config: UserConfig,
  logger?: Logger,
): ResolvedDepsConfig {
  let { neverBundle, alwaysBundle, onlyBundle, onlyImport, resolveDepSubpath } =
    config.deps || {}

  if (config.external != null) {
    if (neverBundle != null) {
      throw new TypeError(
        '`external` is deprecated. Cannot be used with `deps.neverBundle`.',
      )
    }
    logger?.warn('`external` is deprecated. Use `deps.neverBundle` instead.')
    neverBundle = config.external
  }
  if (config.noExternal != null) {
    if (alwaysBundle != null) {
      throw new TypeError(
        '`noExternal` is deprecated. Cannot be used with `deps.alwaysBundle`.',
      )
    }
    logger?.warn('`noExternal` is deprecated. Use `deps.alwaysBundle` instead.')
    alwaysBundle = config.noExternal
  }
  if (onlyBundle != null && onlyBundle !== false) {
    onlyBundle = toArray(onlyBundle)
  }

  if (onlyImport != null) {
    onlyImport = toArray(onlyImport)
  }

  return {
    ...normalizeDepsOptions(alwaysBundle, neverBundle),
    onlyBundle,
    onlyImport,
    resolveDepSubpath,
    dts: normalizeDepsOptions(
      config.deps?.dts?.alwaysBundle,
      config.deps?.dts?.neverBundle,
    ),
  }
}

function normalizeDepsOptions(
  alwaysBundle?: DepsConfig['alwaysBundle'],
  neverBundle?: DepsConfig['neverBundle'],
): Pick<ResolvedDepsConfig, 'alwaysBundle' | 'neverBundle'> {
  if (alwaysBundle != null && typeof alwaysBundle !== 'function') {
    const alwaysBundlePatterns = toArray(alwaysBundle)
    alwaysBundle = (id) => matchPattern(id, alwaysBundlePatterns)
  }

  return {
    alwaysBundle,
    neverBundle: resolveRegex(neverBundle),
  }
}

export function DepsPlugin(
  {
    pkg,
    deps: {
      neverBundle,
      alwaysBundle: jsAlwaysBundle,
      onlyBundle,
      onlyImport,
      resolveDepSubpath: shouldResolveDepSubpath,
      dts,
    },
    logger,
    nameLabel,
    platform,
  }: ResolvedConfig,
  tsdownBundle: TsdownBundle,
): Plugin {
  const deps = pkg && Array.from(getProductionDeps(pkg))
  const pkgJsonCache: PkgJsonCache = new Map()

  return {
    name: 'tsdown:deps',
    buildStart() {
      pkgJsonCache.clear()
    },
    resolveId: {
      filter: [include(and(id(RE_BARE_SPECIFIER), importerId(RE_ANY)))],
      async handler(id, importer, extraOptions) {
        if (extraOptions.isEntry) return
        typeAssert(importer)

        let resolveResult: Promise<ResolvedId | null> | undefined
        const resolve: ResolveFn = () =>
          (resolveResult ??= this.resolve(id, importer, {
            ...extraOptions,
            skipSelf: true,
          }))

        let shouldExternal = await externalStrategy(id, importer, resolve)
        if (Array.isArray(shouldExternal)) {
          debug('custom resolved id for %o -> %o', id, shouldExternal[1])
          id = shouldExternal[1]
          shouldExternal = shouldExternal[0]
        }
        const nodeBuiltinModule = isBuiltin(id)
        const moduleSideEffects = nodeBuiltinModule ? false : undefined

        debug('shouldExternal: %o = %o', id, shouldExternal)

        if (shouldExternal === true || shouldExternal === 'absolute') {
          return {
            id,
            external: shouldExternal,
            moduleSideEffects,
          }
        }

        const resolved = await resolve()
        if (resolved) {
          return {
            ...resolved,
            moduleSideEffects,
          }
        }
      },
    },

    generateBundle: {
      order: 'post',
      async handler(options, bundle) {
        const deps = new Set<string>()
        const importers = new Map<string, Set<string>>()
        const errors: string[] = []
        const chunks = Object.values(bundle).filter(
          (chunk) => chunk.type === 'chunk',
        )
        const importableIds: string[] = []
        if (onlyImport) {
          const bundledFiles = new Set(
            chunks
              .flatMap((chunk) => chunk.moduleIds)
              .filter((id) => path.isAbsolute(id)),
          )
          for (const id of this.getModuleIds()) {
            // bundled files are never imported by their absolute path
            if (bundledFiles.has(id)) continue
            if (platform !== 'node' || !isBuiltin(id)) importableIds.push(id)
          }
        }

        for (const chunk of chunks) {
          // externalized deps
          if (
            onlyImport &&
            chunk.code &&
            // fast check to avoid parsing all chunks
            importableIds.some((id) => chunk.code.includes(id))
          ) {
            const { program } = await parse(chunk.fileName, chunk.code)
            for (const source of collectImportSources(program)) {
              // relative imports of sibling chunks emitted by code splitting
              if (source[0] === '.') continue
              if (platform === 'node' && isBuiltin(source)) continue
              if (matchPattern(parsePackageSpecifier(source)[0], onlyImport)) {
                continue
              }
              if (
                RE_DTS.test(chunk.fileName) &&
                !source.startsWith('@types/')
              ) {
                const typesName = getTypesPackageName(source)
                if (typesName && matchPattern(typesName, onlyImport)) continue
              }

              errors.push(
                `${styleText.yellow(source)} is imported in ${styleText.blue(
                  chunk.fileName,
                )} but is not included in ${styleText.blue(`deps.onlyImport`)} option.\n` +
                  `To fix this, either add it to ${styleText.blue(`deps.onlyImport`)} or bundle it manually by adding it to ${styleText.blue(`deps.alwaysBundle`)} option.`,
              )
            }
          }
          // inlined deps
          for (const id of chunk.moduleIds) {
            if (id === shimFile) continue
            const parsed = await readBundledDepInfo(id, pkgJsonCache)
            if (!parsed) continue

            deps.add(parsed.name)

            if (!tsdownBundle.inlinedDeps.has(parsed.pkgName)) {
              tsdownBundle.inlinedDeps.set(parsed.pkgName, new Set())
            }
            tsdownBundle.inlinedDeps.get(parsed.pkgName)!.add(parsed.version)

            const module = this.getModuleInfo(id)
            if (module) {
              importers.set(
                parsed.name,
                new Set([
                  ...module.importers,
                  ...(importers.get(parsed.name) || []),
                ]),
              )
            }
          }
        }

        debug('found deps in bundle: %o', deps)

        if (onlyBundle) {
          errors.push(
            ...Array.from(deps)
              .filter((dep) => !matchPattern(dep, onlyBundle))
              .map(
                (dep) =>
                  `${styleText.yellow(dep)} is located in ${styleText.blue(`node_modules`)} but is not included in ${styleText.blue(`deps.onlyBundle`)} option.\n` +
                  `To fix this, either add it to ${styleText.blue(`deps.onlyBundle`)}, declare it as a production or peer dependency in your package.json, or externalize it manually.\n` +
                  `Imported by\n${[...(importers.get(dep) || [])]
                    .map((s) => `- ${styleText.underline(s)}`)
                    .join('\n')}`,
              ),
          )
        }

        if (errors.length) {
          this.error(errors.join('\n\n'))
        }

        if (onlyBundle) {
          const unusedPatterns = onlyBundle.filter((pattern) =>
            Array.from(deps).every((dep) => !matchPattern(dep, [pattern])),
          )
          if (unusedPatterns.length) {
            logger.info(
              nameLabel,
              `The following entries in ${styleText.blue(`deps.onlyBundle`)} are not used in the bundle:\n${unusedPatterns
                .map((pattern) => `- ${styleText.yellow(String(pattern))}`)
                .join(
                  '\n',
                )}\nConsider removing them to keep your configuration clean.`,
            )
          }
        } else if (onlyBundle == null && deps.size) {
          logger.info(
            nameLabel,
            `Hint: consider adding ${styleText.blue(`deps.onlyBundle`)} option to avoid unintended bundling of dependencies, or set ${styleText.blue(`deps.onlyBundle: false`)} to disable this hint.\n` +
              `See more at ${styleText.underline(`https://tsdown.dev/options/dependencies#deps-onlybundle`)}\n` +
              `Detected dependencies in bundle:\n${Array.from(
                deps,
                (dep) => `- ${styleText.blue(dep)}`,
              ).join('\n')}`,
          )
        }
      },
    },
  }

  /**
   * - `true`: always external
   * - `[true, resolvedId]`: external with custom resolved ID
   * - `false`: skip, let other plugins handle it
   * - `'absolute'`: external as absolute path
   * - `'no-external'`: skip, but mark as non-external for onlyBundle check
   */
  async function externalStrategy(
    id: string,
    importer: string,
    resolve: ResolveFn,
  ): Promise<boolean | [true, string] | 'absolute' | 'no-external'> {
    if (id === shimFile) return false

    const isDts = RE_DTS.test(importer)
    const alwaysBundle = (isDts && dts?.alwaysBundle) || jsAlwaysBundle
    if (alwaysBundle?.(id, importer)) {
      return 'no-external'
    }
    if (RE_CSS_INLINE.test(id)) return false

    // `neverBundle: true`: imports that follow npm package naming
    // conventions are externalized as written, without resolving them
    // unless `resolveDepSubpath` rewrites the subpath.
    // Anything else (`#` subpath imports, path aliases like `~/` or `@/`)
    // may map to local files, so it is resolved and kept external only if
    // it lands in `node_modules`.
    const neverBundleAll =
      (isDts && dts?.neverBundle != null ? dts.neverBundle : neverBundle) ===
      true
    if (neverBundleAll) {
      // absolute paths and virtual modules are not dependencies
      if (id[0] === '\0' || id.startsWith('data:') || path.isAbsolute(id)) {
        return false
      }
      if (isBuiltin(id)) {
        return true
      }
      if (RE_PACKAGE_SPECIFIER.test(id)) {
        const resolvedDep =
          shouldResolveDepSubpath &&
          (await resolveDepSubpath(id, resolve, pkgJsonCache))
        return resolvedDep ? [true, resolvedDep] : true
      }
      const resolved = await resolve()
      return (
        !!resolved && (!!resolved.external || RE_NODE_MODULES.test(resolved.id))
      )
    }

    if (deps) {
      if (deps.includes(id) || deps.some((dep) => id.startsWith(`${dep}/`))) {
        const resolvedDep =
          shouldResolveDepSubpath &&
          (await resolveDepSubpath(id, resolve, pkgJsonCache))
        return resolvedDep ? [true, resolvedDep] : true
      }

      if (isDts && !id.startsWith('@types/')) {
        const typesName = getTypesPackageName(id)
        if (typesName && deps.includes(typesName)) {
          return true
        }
      }
    }

    return false
  }
}

function collectImportSources(program: ESTree.Program): string[] {
  const sources: string[] = []

  new Visitor({
    ImportDeclaration(node) {
      sources.push(node.source.value)
    },
    ExportAllDeclaration(node) {
      sources.push(node.source.value)
    },
    ExportNamedDeclaration(node) {
      if (node.source) sources.push(node.source.value)
    },
    ImportExpression(node) {
      const source = getStaticString(node.source)
      if (source) sources.push(source)
    },
  }).visit(program)

  return sources
}

function getStaticString(value: ESTree.Expression): string | undefined {
  if (value.type === 'Literal' && typeof value.value === 'string') {
    return value.value
  }

  if (value.type !== 'TemplateLiteral') return
  if (value.expressions.length || value.quasis.length !== 1) return

  const { cooked, raw } = value.quasis[0].value
  return cooked ?? raw
}

export function parsePackageSpecifier(
  id: string,
): [name: string, subpath: string] {
  const [first, second] = id.split('/', 3)

  const name = first[0] === '@' && second ? `${first}/${second}` : first
  const subpath = id.slice(name.length)

  return [name, subpath]
}

const NODE_MODULES = '/node_modules/'
export function parseNodeModulesPath(
  id: string,
): [name: string, subpath: string, root: string] | undefined {
  const slashed = slash(id)
  const lastNmIdx = slashed.lastIndexOf(NODE_MODULES)
  if (lastNmIdx === -1) return

  const afterNm = slashed.slice(lastNmIdx + NODE_MODULES.length)

  const [name, subpath] = parsePackageSpecifier(afterNm)
  const root = slashed.slice(0, lastNmIdx + NODE_MODULES.length + name.length)

  return [name, subpath, root]
}

function readPkgJson(
  pkgJsonPath: string,
  cache: PkgJsonCache,
): Promise<Record<string, any> | undefined> {
  let pkgJson = cache.get(pkgJsonPath)
  if (!pkgJson) {
    pkgJson = readFile(pkgJsonPath, 'utf8')
      .then((content) => JSON.parse(content))
      .catch(() => undefined)
    cache.set(pkgJsonPath, pkgJson)
  }
  return pkgJson
}

async function readBundledDepInfo(
  moduleId: string,
  pkgJsonCache: PkgJsonCache,
): Promise<{ name: string; pkgName: string; version: string } | undefined> {
  const parsed = parseNodeModulesPath(moduleId)
  if (!parsed) return

  const [name, , root] = parsed

  const json = await readPkgJson(path.join(root, 'package.json'), pkgJsonCache)
  return json && { name, pkgName: json.name, version: json.version }
}

export function getTypesPackageName(id: string): string | undefined {
  const name = parsePackageSpecifier(id)[0]
  if (!name) return

  return `@types/${name.replace(RE_LEADING_AT, '').replace('/', '__')}`
}

async function resolveDepSubpath(
  id: string,
  resolve: ResolveFn,
  pkgJsonCache: PkgJsonCache,
) {
  const parts = id.split('/')
  // ignore scope
  if (parts[0][0] === '@') parts.shift()
  // ignore no subpath or file imports
  if (parts.length === 1 || parts.at(-1)!.includes('.')) return

  const resolved = await resolve()
  if (!resolved?.packageJsonPath) return

  const pkgJson = await readPkgJson(resolved.packageJsonPath, pkgJsonCache)
  if (!pkgJson || pkgJson.exports) return

  const parsed = parseNodeModulesPath(resolved.id)
  if (!parsed) return

  const result = parsed[0] + parsed[1]
  if (result === id) return

  return result
}

/*
 * Production deps should be excluded from the bundle
 */
function getProductionDeps(pkg: PackageJson): Set<string> {
  return new Set([
    ...Object.keys(pkg.dependencies || {}),
    ...Object.keys(pkg.peerDependencies || {}),
    ...Object.keys(pkg.peerDependenciesMeta || {}),
    ...Object.keys(pkg.optionalDependencies || {}),
  ])
}
