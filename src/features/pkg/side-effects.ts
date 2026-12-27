import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { up as findPackage } from 'empathic/package'
import { RE_CSS, RE_DTS, RE_NODE_MODULES } from 'rolldown-plugin-dts/internal'
import { parseSync } from 'rolldown/utils'
import { glob } from 'tinyglobby'
import { fsExists } from '../../utils/fs.ts'
import { slash, typeAssert } from '../../utils/general.ts'
import type { ResolvedConfig } from '../../config/types.ts'
import type { ChunksByFormat } from '../../utils/chunks.ts'
import type { Logger } from '../../utils/logger.ts'
import type { PackageJsonWithPath } from '../../utils/package.ts'
import type { ExportsOptions } from './exports.ts'
import type { ModuleInfo, OutputChunk, Plugin } from 'rolldown'

const RE_QUERY = /\?.*$/s

type Imports = [file: string, imports: string[]]

/** The `exports.sideEffects` option, shared by all configs of a package. */
export interface SideEffects {
  patterns: string[]
  cwd: string
  logger: Logger
  /** Files that each pattern matches */
  matches?: Promise<Map<string, string[]>>
  /** Messages that were already shown, e.g. for another format */
  warned: Set<string>
  /** Source files to list for `devExports` */
  sources: Set<string>
}

// Not a field of the config, as `ResolvedConfig` is public. `config.exports`
// can't be used, because it's `false` if `exports` is disabled in the current
// environment (e.g. `ci-only`), while the build must behave the same.
const sideEffectsByConfig = new WeakMap<ResolvedConfig, SideEffects>()

export function getSideEffects(
  config: ResolvedConfig,
): SideEffects | undefined {
  return sideEffectsByConfig.get(config)
}

export function setSideEffects(
  configs: ResolvedConfig[],
  value: ExportsOptions['sideEffects'],
): void {
  if (value === undefined) return
  for (const config of configs) {
    sideEffectsByConfig.set(
      config,
      createSideEffects(value, config.cwd, config.logger),
    )
  }
}

export function createSideEffects(
  value: false | string[],
  cwd: string,
  logger: Logger,
): SideEffects {
  return {
    patterns: value || [],
    cwd,
    logger,
    warned: new Set(),
    sources: new Set(),
  }
}

/**
 * Applies the option to all configs of the same package. Those without it
 * would read the generated `sideEffects` field, which has no source files, and
 * drop code.
 */
export function shareSideEffects(configs: ResolvedConfig[]): void {
  const byPkg = new Map<string, SideEffects>()
  for (const config of configs) {
    const current = getSideEffects(config)
    if (!config.pkg || !current) continue

    const { packageJsonPath } = config.pkg
    const existing = byPkg.get(packageJsonPath)
    if (!existing) {
      byPkg.set(packageJsonPath, current)
    } else if (
      !isDeepStrictEqual(existing.patterns, current.patterns) ||
      (current.patterns.length && existing.cwd !== current.cwd)
    ) {
      throw new Error(
        `Conflicting \`exports.sideEffects\` options for package at ${packageJsonPath}. Please use the same list in all configs, or set it in only one of them.`,
      )
    }
  }

  for (const config of configs) {
    const shared = config.pkg && byPkg.get(config.pkg.packageJsonPath)
    if (shared) sideEffectsByConfig.set(config, shared)
  }
}

/**
 * Applies `exports.sideEffects` to the package's own modules in the build, and
 * collects the source files to list for `devExports`. Without `apply`, it only
 * does the latter.
 */
export function SideEffectsPlugin(
  config: Pick<ResolvedConfig, 'pkg' | 'exports'>,
  sideEffects: SideEffects,
  apply: boolean,
): Plugin {
  /** IDs of own modules that are treated as free of side effects */
  let dropped = new Set<string>()

  return {
    name: 'tsdown:side-effects',
    watchChange() {
      sideEffects.matches = undefined
    },
    // The module graph is complete here, and Rolldown hasn't used
    // `moduleSideEffects` yet.
    async buildEnd(error) {
      if (error) return
      typeAssert(config.pkg)

      const modules = Array.from(this.getModuleIds(), (id) =>
        this.getModuleInfo(id)!,
      )
      const imports = modules.map(({ id, importedIds }): Imports => [
        cleanId(id),
        importedIds.map(cleanId),
      ])

      const isOwnFile = createOwnFileFilter(config.pkg.packageJsonPath)
      const ownModules: typeof modules = []
      for (const module of modules) {
        const file = cleanId(module.id)
        // External modules have no code
        if (module.code == null || RE_DTS.test(file)) continue
        if (await isOwnFile(file)) ownModules.push(module)
      }

      const matches = await matchFiles(sideEffects)
      const listed = [...matches.values()].flat()

      if (config.exports) {
        const listedOrImporter = withImporters(listed, imports)
        for (const { id } of ownModules) {
          const file = cleanId(id)
          if (RE_CSS.test(file) || listedOrImporter.has(file)) {
            sideEffects.sources.add(file)
          }
        }
      }

      if (!apply) return

      // Skipping a module also skips its imports, so the modules that lead to
      // CSS, or to a module that a plugin wants to keep, have to stay too.
      const css = modules
        .flatMap(({ id, importedIds }) => [id, ...importedIds])
        .filter(isCss)
      const pinned = modules
        .filter((module) => module.moduleSideEffects === 'no-treeshake')
        .map(({ id }) => id)
      const kept = withImporters(
        [...listed, ...[...css, ...pinned].map(cleanId)],
        imports,
      )
      // The option only removes unneeded static imports. The
      // importers don't have to stay: `import()` keeps the code by itself.
      for (const { dynamicallyImportedIds } of modules) {
        for (const id of dynamicallyImportedIds) kept.add(cleanId(id))
      }

      for (const module of ownModules) {
        if (module.moduleSideEffects !== 'no-treeshake') {
          // With `true`, Rolldown still checks the statements of the module
          module.moduleSideEffects = kept.has(cleanId(module.id))
        }
      }
      dropped = new Set(
        ownModules
          .filter((module) => module.moduleSideEffects === false)
          .map(({ id }) => id),
      )
    },
    generateBundle: {
      // Other plugins can still remove chunks or add imports of CSS files
      order: 'post',
      async handler(_options, bundle) {
        for (const chunk of Object.values(bundle)) {
          if (chunk.type !== 'chunk' || !isEmptyEntry(chunk)) continue

          const entry = chunk.facadeModuleId!
          const sources = getSideEffectImports(this.getModuleInfo(entry))
          const targets = await Promise.all(
            sources.map((source) => this.resolve(source, entry)),
          )
          if (targets.every((target) => !target || !dropped.has(target.id))) {
            continue
          }

          const message = `Entry "${slash(path.relative(sideEffects.cwd, entry))}" is empty, because it only imports files that are not listed in \`exports.sideEffects\`. If they have side effects, add them to the list.`
          if (sideEffects.warned.has(message)) continue
          sideEffects.warned.add(message)
          sideEffects.logger.warn(message)
        }
      },
    },
  }
}

function isEmptyEntry(chunk: OutputChunk): boolean {
  return (
    chunk.isEntry &&
    !!chunk.facadeModuleId &&
    !RE_DTS.test(chunk.fileName) &&
    !chunk.imports.length &&
    !chunk.dynamicImports.length &&
    !chunk.exports.length &&
    Object.values(chunk.modules).every((module) => !module.renderedLength)
  )
}

/** Returns the sources of imports like `import './main'`. */
function getSideEffectImports(info: ModuleInfo | null): string[] {
  if (info?.code == null) return []
  return parseSync(cleanId(info.id), info.code).program.body.flatMap((node) =>
    node.type === 'ImportDeclaration' && !node.specifiers.length
      ? node.source.value
      : [],
  )
}

/**
 * Generates the `sideEffects` field. Returns `undefined` if the option is unset.
 */
export async function generateSideEffects(
  pkg: PackageJsonWithPath,
  chunks: ChunksByFormat,
  options: Pick<ResolvedConfig, 'exports'>,
  sideEffects: SideEffects | undefined,
): Promise<false | string[] | undefined> {
  typeAssert(options.exports)
  // Another config of the package can have the option
  if (!sideEffects || options.exports.sideEffects === undefined) return

  const pkgRoot = path.dirname(pkg.packageJsonPath)
  const cssFiles = Object.values(chunks)
    .flat()
    .filter((chunk) => chunk.type === 'asset' && RE_CSS.test(chunk.fileName))
    .map((chunk) => path.join(chunk.outDir, chunk.fileName))

  const outputs = new Map<string, Set<string>>()
  const outputImports: Imports[] = []
  for (const chunk of [...(chunks.es || []), ...(chunks.cjs || [])]) {
    if (chunk.type !== 'chunk' || RE_DTS.test(chunk.fileName)) continue
    const file = path.join(chunk.outDir, chunk.fileName)
    outputs.set(file, new Set(chunk.moduleIds.map(cleanId)))
    outputImports.push([
      file,
      chunk.imports.map((fileName) => path.join(chunk.outDir, fileName)),
    ])
  }

  const bundled = new Set([...outputs.values()].flatMap((ids) => [...ids]))
  const modules = new Set<string>()
  for (const [pattern, matched] of await matchFiles(sideEffects)) {
    const matchedModules = matched.filter((file) => bundled.has(file))
    // Patterns without any file are reported by `matchFiles`
    if (matched.length && !matchedModules.length) {
      sideEffects.logger.warn(
        `Could not find output chunk for side effects pattern "${pattern}"`,
      )
    }
    for (const file of matchedModules) modules.add(file)
  }

  const listedOutputs = [...outputs]
    .filter(([, ids]) => [...modules].some((id) => ids.has(id)))
    .map(([file]) => file)
  const files = [...cssFiles, ...withImporters(listedOutputs, outputImports)]

  // `publishConfig` can't override `sideEffects`, so the sources that
  // `exports` points to during development are always listed as well.
  if (options.exports.devExports) files.push(...sideEffects.sources)

  if (!files.length) return false
  return [
    ...new Set(files.map((file) => `./${slash(path.relative(pkgRoot, file))}`)),
  ].toSorted()
}

function matchFiles(sideEffects: SideEffects): Promise<Map<string, string[]>> {
  return (sideEffects.matches ??= globPatterns(sideEffects))
}

async function globPatterns({
  patterns,
  cwd,
  logger,
  warned,
}: SideEffects): Promise<Map<string, string[]>> {
  const ignore = patterns
    .filter((pattern) => pattern[0] === '!')
    .map((pattern) => pattern.slice(1))

  const matches = new Map<string, string[]>()
  // One glob per pattern, to know which of them match nothing
  for (const pattern of patterns) {
    if (pattern[0] === '!') continue

    const files = await glob(pattern, {
      cwd,
      ignore,
      absolute: true,
      expandDirectories: false,
    })
    matches.set(
      pattern,
      files.map((file) => path.resolve(file)),
    )
    const message = `Could not find files for side effects pattern "${pattern}"`
    if (!files.length && !warned.has(message)) {
      warned.add(message)
      logger.warn(message)
    }
  }
  return matches
}

/**
 * Adds the files that import the given ones, directly or through others: a
 * bundler that skips an importer never reaches the file it imports.
 */
function withImporters(files: Iterable<string>, imports: Imports[]) {
  const importers = new Map<string, string[]>()
  for (const [importer, ids] of imports) {
    for (const id of ids) {
      const list = importers.get(id)
      if (list) list.push(importer)
      else importers.set(id, [importer])
    }
  }

  const result = new Set(files)
  const queue = [...result]
  while (queue.length) {
    for (const importer of importers.get(queue.pop()!) || []) {
      if (result.has(importer)) continue
      result.add(importer)
      queue.push(importer)
    }
  }
  return result
}

/** Module IDs can have a query, e.g. `App.vue?vue&type=script`. */
function cleanId(id: string): string {
  return id.replace(RE_QUERY, '')
}

/** Vue style blocks only have the extension in the query (`&lang.css`). */
function isCss(id: string): boolean {
  return RE_CSS.test(id) || RE_CSS.test(cleanId(id))
}

/**
 * Own files are those whose closest `package.json` is the one of the package,
 * like Rolldown does for the `sideEffects` field. This leaves out workspace
 * packages in a subdirectory.
 */
export function createOwnFileFilter(
  packageJsonPath: string,
): (file: string) => Promise<boolean> {
  const pkgRoot = path.dirname(packageJsonPath)
  const ownDirs = new Map<string, boolean>()

  return async (file) => {
    // Virtual modules
    if (!path.isAbsolute(file) || !(await fsExists(file))) return false

    const dir = path.dirname(file)
    let isOwn = ownDirs.get(dir)
    if (isOwn === undefined) {
      isOwn =
        findPackage({ cwd: dir }) === packageJsonPath &&
        !RE_NODE_MODULES.test(file.slice(pkgRoot.length))
      ownDirs.set(dir, isOwn)
    }
    return isOwn
  }
}
