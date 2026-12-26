import { createHash } from 'node:crypto'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import {
  RUNTIME_MODULE_ID,
  type AddonFunction,
  type InputOptions,
  type OutputOptions,
  type PreRenderedChunk,
  type RenderedChunk,
} from 'rolldown'
import { RE_CSS, RE_DTS, RE_JS } from 'rolldown-plugin-dts/internal'
import { slash } from '../utils/general.ts'
import { getPackageType, type PackageType } from '../utils/package.ts'
import type {
  Format,
  NormalizedFormat,
  ResolvedConfig,
} from '../config/index.ts'
import type { TsdownBundle } from '../utils/chunks.ts'

export interface OutExtensionContext {
  options: InputOptions
  format: NormalizedFormat
  /**
   * `"type"` field in project's `package.json`.
   */
  pkgType?: PackageType
}
export interface OutExtensionObject {
  js?: string
  dts?: string
}
export type OutExtensionFactory = (
  context: OutExtensionContext,
) => OutExtensionObject | undefined

function resolveJsOutputExtension(
  packageType: PackageType,
  format: NormalizedFormat,
  fixedExtension?: boolean,
): 'cjs' | 'js' | 'mjs' {
  switch (format) {
    case 'es':
      return !fixedExtension && packageType === 'module' ? 'js' : 'mjs'
    case 'cjs':
      return fixedExtension || packageType === 'module' ? 'cjs' : 'js'
    default:
      return 'js'
  }
}

type HashCharacters = NonNullable<OutputOptions['hashCharacters']>

export function resolveChunkFilename(
  { outExtensions, fixedExtension, pkg, hash, dts, cwd }: ResolvedConfig,
  inputOptions: InputOptions,
  format: NormalizedFormat,
  cjsDts: boolean,
  // Read lazily, as user output options are merged afterwards.
  getHashCharacters: () => HashCharacters | undefined = () => undefined,
): [entry: ChunkFileName, chunk: ChunkFileName] {
  const packageType = getPackageType(pkg)

  let jsExtension: string | undefined
  let dtsExtension: string | undefined

  if (outExtensions) {
    const { js, dts } =
      outExtensions({
        options: inputOptions,
        format,
        pkgType: packageType,
      }) || {}
    jsExtension = js
    dtsExtension = dts
  }

  jsExtension ??= `.${resolveJsOutputExtension(packageType, format, fixedExtension)}`

  // Every chunk is a declaration in dts-only builds, but entry chunk names no
  // longer end with `.d`, so the extension can't be inferred from the name.
  // User dts-only options only apply to the ESM pass, which has the dts plugin.
  const dtsOnly =
    cjsDts ||
    (format === 'es' &&
      !!dts &&
      !!(dts.dtsOnly || dts.emitDtsOnly || dts.dtsInput))

  const suffix = format === 'iife' || format === 'umd' ? `.${format}` : ''
  let chunkBasename: string | ((chunk: PreRenderedChunk) => string)
  if (hash === true) {
    // TODO: switch to Rolldown's built-in placeholder once it lands.
    // https://github.com/rolldown/rolldown/issues/12122
    chunkBasename = (chunk) =>
      // Chunks without modules would all get the same hash. The runtime's
      // code depends on the platform and format, not on its module id.
      chunk.moduleIds.length && !chunk.moduleIds.includes(RUNTIME_MODULE_ID)
        ? `[name]${suffix}-${getModuleIdsHash(chunk.moduleIds, cwd, getHashCharacters())}`
        : `[name]${suffix}-[hash]`
  } else {
    chunkBasename = `[name]${suffix}${hash === 'content' ? '-[hash]' : ''}`
  }

  return [
    createChunkFilename(`[name]${suffix}`, jsExtension, dtsExtension, dtsOnly),
    createChunkFilename(chunkBasename, jsExtension, dtsExtension, dtsOnly),
  ]
}

type ChunkFileName = string | ((chunk: PreRenderedChunk) => string)
function createChunkFilename(
  basename: string | ((chunk: PreRenderedChunk) => string),
  jsExtension: string,
  dtsExtension?: string,
  dtsOnly?: boolean,
): ChunkFileName {
  if (typeof basename === 'string') {
    if (dtsExtension === undefined) return `${basename}${jsExtension}`
    if (dtsOnly) return `${basename}${dtsExtension}`
  }
  return (chunk: PreRenderedChunk) => {
    const extension =
      dtsExtension !== undefined && (dtsOnly || chunk.name.endsWith('.d'))
        ? dtsExtension
        : jsExtension
    const name = typeof basename === 'string' ? basename : basename(chunk)
    return `${name}${extension}`
  }
}

const HASH_LENGTH = 8

/**
 * Hash of a chunk's module ids, so its file name stays the same when only
 * the content of its modules changes.
 *
 * Ids are made relative to `cwd` with forward slashes, so the hash doesn't
 * depend on where the project lives or on the OS.
 */
export function getModuleIdsHash(
  moduleIds: string[],
  cwd: string,
  hashCharacters: HashCharacters = 'hex',
  pathImpl: Pick<typeof path, 'isAbsolute' | 'relative'> = path,
): string {
  const input = moduleIds
    .map((id) =>
      pathImpl.isAbsolute(id) ? slash(pathImpl.relative(cwd, id)) : id,
    )
    .toSorted()
    .join('\n')
  const digest = createHash('sha256').update(input).digest()
  switch (hashCharacters) {
    case 'base64':
      // URL-safe, the same character set as Rolldown's base64
      return digest.toString('base64url').slice(0, HASH_LENGTH)
    case 'base36':
      return digest
        .readBigUInt64BE()
        .toString(36)
        .padStart(HASH_LENGTH, '0')
        .slice(-HASH_LENGTH)
    default:
      return digest.toString('hex').slice(0, HASH_LENGTH)
  }
}

export interface ChunkAddonObject {
  js?: string
  css?: string
  dts?: string
}
export type ChunkAddonFunction = (ctx: {
  format: Format
  fileName: string
}) => ChunkAddonObject | string | undefined
export type ChunkAddon = ChunkAddonObject | ChunkAddonFunction | string

export function resolveChunkAddon(
  chunkAddon: ChunkAddon | undefined,
  format: NormalizedFormat,
): AddonFunction | undefined {
  if (!chunkAddon) return

  return (chunk: RenderedChunk) => {
    const resolved =
      typeof chunkAddon === 'function'
        ? chunkAddon({
            format,
            fileName: chunk.fileName,
          })
        : chunkAddon

    if (typeof resolved === 'string') {
      return resolved
    }

    switch (true) {
      case RE_JS.test(chunk.fileName):
        return resolved?.js || ''
      case RE_CSS.test(chunk.fileName):
        return resolved?.css || ''
      case RE_DTS.test(chunk.fileName):
        return resolved?.dts || ''
      default:
        return ''
    }
  }
}

/**
 * Warn when configs write different content to the same file, e.g. two
 * configs sharing an `outDir` whose chunks get the same module-id hash.
 */
export function warnOutputConflicts(bundles: TsdownBundle[]): void {
  const written = new Map<
    string,
    { bundle: TsdownBundle; content: string | Uint8Array }
  >()
  // file -> whether its name can have a content hash
  const conflicts = new Map<TsdownBundle, Map<string, boolean>>()

  for (const bundle of bundles) {
    if (!bundle.config.write) continue
    for (const chunk of bundle.chunks) {
      const file = path.resolve(chunk.outDir, chunk.fileName)
      const content = chunk.type === 'chunk' ? chunk.code : chunk.source
      const prev = written.get(file)
      if (!prev) {
        written.set(file, { bundle, content })
      } else if (
        prev.bundle !== bundle &&
        !isDeepStrictEqual(prev.content, content)
      ) {
        let files = conflicts.get(bundle)
        if (!files) conflicts.set(bundle, (files = new Map()))
        files.set(
          file,
          chunk.type === 'chunk' && !chunk.isEntry && !bundle.config.unbundle,
        )
      }
    }
  }

  for (const [bundle, files] of conflicts) {
    const { logger, nameLabel, cwd } = bundle.config
    const list = [...files.keys()].map(
      (file) => `  - ${slash(path.relative(cwd, file))}`,
    )
    logger.warn(
      nameLabel,
      `Multiple configs write different content to the same file:\n${list.join('\n')}\n` +
        `Use a separate \`outDir\` for each config${[...files.values()].includes(true) ? ", or set `hash: 'content'`" : ''}.`,
    )
  }
}
