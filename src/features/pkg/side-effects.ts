import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { up as findPackage } from 'empathic/package'
import { RE_DTS } from 'rolldown-plugin-dts/internal'
import { glob } from 'tinyglobby'
import { slash } from '../../utils/general.ts'
import type { ResolvedConfig, UserConfig } from '../../config/types.ts'
import type {
  ChunksByFormat,
  RolldownChunk,
  RolldownCodeChunk,
  TsdownBundle,
} from '../../utils/chunks.ts'
import type { PackageJsonWithPath } from '../../utils/package.ts'
import type { Plugin } from 'rolldown'

const RE_QUERY = /\?.*$/s
// Also matches Vue style blocks (`App.vue?vue&type=style&lang.css`)
const RE_CSS = /\.(?:css|scss|sass|less|styl|stylus)(?:$|\?)/

type Imports = [file: string, imports: string[]]

/**
 * Returns the patterns relative to the package root, so that configs with a
 * different `cwd` can share them.
 */
export function resolveSideEffects(
  exports: UserConfig['exports'],
  cwd: string,
  pkg: PackageJsonWithPath | undefined,
): string[] | undefined {
  if (typeof exports !== 'object' || exports.sideEffects === undefined || !pkg)
    return

  const base = slash(path.relative(path.dirname(pkg.packageJsonPath), cwd))
  return (exports.sideEffects || []).map((pattern) =>
    pattern[0] === '!'
      ? `!${path.posix.join(base, pattern.slice(1))}`
      : path.posix.join(base, pattern),
  )
}

/**
 * Applies the list to all configs of the same package. Those without it would
 * read the generated `sideEffects` field, which has no source files, and drop
 * code.
 */
export function shareSideEffects(configs: ResolvedConfig[]): void {
  const groups = Map.groupBy(configs, (config) => config.pkg?.packageJsonPath)
  for (const [packageJsonPath, group] of groups) {
    const [list, ...others] = group
      .map((config) => config.sideEffects)
      .filter((list) => list !== undefined)
    if (others.some((other) => !isDeepStrictEqual(other, list))) {
      throw new Error(
        `Conflicting \`exports.sideEffects\` options for package at ${packageJsonPath}. Please use the same list in all configs, or set it in only one of them.`,
      )
    }
    for (const config of group) config.sideEffects = list
  }
}

/**
 * Applies `exports.sideEffects` to the package's own modules in the build, and
 * collects the source files to list for `devExports`.
 */
export function SideEffectsPlugin(
  patterns: string[],
  { packageJsonPath }: PackageJsonWithPath,
  bundle: TsdownBundle,
): Plugin {
  let isSetByUser = false

  return {
    name: 'tsdown:side-effects',
    options({ treeshake }) {
      // `true` is Rolldown's default, which reads the generated field
      isSetByUser =
        typeof treeshake === 'object' &&
        (treeshake.moduleSideEffects ?? true) !== true
    },
    // The module graph is complete here, and Rolldown hasn't used
    // `moduleSideEffects` yet.
    async buildEnd(error) {
      if (error) return

      const modules = Array.from(this.getModuleIds(), (id) =>
        this.getModuleInfo(id)!,
      )
      const imports = modules.map(({ id, importedIds }): Imports => [
        cleanId(id),
        importedIds.map(cleanId),
      ])
      const ownModules = modules.filter(({ id, code }) => {
        const file = cleanId(id)
        return (
          code != null && // external
          path.isAbsolute(file) && // virtual
          !RE_DTS.test(file) &&
          // Like Rolldown does to find the `sideEffects` field of a module.
          // This leaves out dependencies and nested workspace packages.
          findPackage({ cwd: path.dirname(file) }) === packageJsonPath
        )
      })

      const listed = await globFiles(patterns, packageJsonPath)
      const listedOrImporter = withImporters(listed, imports)
      bundle.sideEffectSources = ownModules
        .map(({ id }) => cleanId(id))
        .filter((file) => RE_CSS.test(file) || listedOrImporter.has(file))

      if (isSetByUser) return

      // Skipping a module also skips its imports, so the importers of CSS have
      // to stay too.
      const css = modules.map(({ id }) => id).filter((id) => RE_CSS.test(id))
      const kept = withImporters([...listed, ...css.map(cleanId)], imports)
      // Only static imports can be unneeded. `import()` keeps the code by
      // itself, so the importers don't have to stay.
      for (const { dynamicallyImportedIds } of modules) {
        for (const id of dynamicallyImportedIds) kept.add(cleanId(id))
      }

      for (const module of ownModules) {
        if (module.moduleSideEffects !== 'no-treeshake') {
          // With `true`, Rolldown still checks the statements of the module
          module.moduleSideEffects = kept.has(cleanId(module.id))
        }
      }
    },
  }
}

/**
 * Generates the `sideEffects` field. Returns `undefined` if the option is unset.
 */
export async function generateSideEffects(
  { packageJsonPath }: PackageJsonWithPath,
  chunksByFormat: ChunksByFormat,
  {
    exports,
    sideEffects: patterns,
    logger,
  }: Pick<ResolvedConfig, 'exports' | 'sideEffects' | 'logger'>,
  sources: string[] = [],
): Promise<false | string[] | undefined> {
  // `patterns` can come from another config, whose `exports` is disabled
  if (!exports || exports.sideEffects === undefined || !patterns) return

  const chunks = [
    ...(chunksByFormat.es || []),
    ...(chunksByFormat.cjs || []),
  ].filter(
    (chunk): chunk is RolldownCodeChunk =>
      chunk.type === 'chunk' && !RE_DTS.test(chunk.fileName),
  )
  const getFile = ({ outDir, fileName }: RolldownChunk) =>
    path.join(outDir, fileName)

  const listed: string[] = []
  const negated = patterns.filter((pattern) => pattern[0] === '!')
  // One glob per pattern, to know which of them match nothing
  for (const pattern of patterns) {
    if (pattern[0] === '!') continue

    const files = await globFiles([pattern, ...negated], packageJsonPath)
    const matched = chunks.filter((chunk) =>
      chunk.moduleIds.some((id) => files.includes(cleanId(id))),
    )
    if (!matched.length) {
      logger.warn(
        `Could not find ${files.length ? 'output chunk' : 'files'} for side effects pattern "${pattern}"`,
      )
    }
    listed.push(...matched.map(getFile))
  }

  const outputs = withImporters(
    listed,
    chunks.map((chunk) => [
      getFile(chunk),
      chunk.imports.map((fileName) => path.join(chunk.outDir, fileName)),
    ]),
  )
  const css = Object.values(chunksByFormat)
    .flat()
    .filter((chunk) => chunk.type === 'asset' && RE_CSS.test(chunk.fileName))
    .map(getFile)

  const files = new Set([
    ...outputs,
    ...css,
    // `publishConfig` can't override `sideEffects`, so the sources that
    // `exports` points to during development are always listed as well.
    ...(exports.devExports ? sources : []),
  ])
  if (!files.size) return false

  const pkgRoot = path.dirname(packageJsonPath)
  return Array.from(
    files,
    (file) => `./${slash(path.relative(pkgRoot, file))}`,
  ).toSorted()
}

async function globFiles(
  patterns: string[],
  packageJsonPath: string,
): Promise<string[]> {
  const files = await glob(patterns, {
    cwd: path.dirname(packageJsonPath),
    absolute: true,
    expandDirectories: false,
  })
  // Module IDs have native path separators
  return files.map((file) => path.resolve(file))
}

/**
 * Adds the files that import the given ones, directly or through others: a
 * bundler that skips an importer never reaches the file it imports.
 */
function withImporters(files: string[], imports: Imports[]): Set<string> {
  const result = new Set(files)
  let size: number
  do {
    size = result.size
    for (const [file, ids] of imports) {
      if (ids.some((id) => result.has(id))) result.add(file)
    }
  } while (result.size > size)
  return result
}

/** Module IDs can have a query, e.g. `App.vue?vue&type=script`. */
function cleanId(id: string): string {
  return id.replace(RE_QUERY, '')
}
