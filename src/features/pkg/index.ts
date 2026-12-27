import { mkdtemp, readdir, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { formatWithOptions, isDeepStrictEqual } from 'node:util'
import { createDebug } from 'obug'
import { x } from 'tinyexec'
import { fsRemove } from '../../utils/fs.ts'
import { attw } from './attw.ts'
import { writeExports } from './exports.ts'
import { publint } from './publint.ts'
import type { ResolvedConfig } from '../../config/types.ts'
import type { ChunksByFormat, TsdownBundle } from '../../utils/chunks.ts'
import type { Buffer } from 'node:buffer'
import type { DetectResult } from 'package-manager-detector'

const debug = createDebug('tsdown:pkg')

export interface BundleByPkg {
  [pkgPath: string]: {
    promise: Promise<void>
    resolve: () => void
    count: number
    formats: Set<string>
    bundles: TsdownBundle[]
  }
}

export function initBundleByPkg(configs: ResolvedConfig[]): BundleByPkg {
  const map: BundleByPkg = {}

  for (const config of configs) {
    const pkgJson = config.pkg?.packageJsonPath
    if (!pkgJson) continue

    if (!map[pkgJson]) {
      const { promise, resolve } = Promise.withResolvers<void>()
      map[pkgJson] = {
        promise,
        resolve,
        count: 0,
        formats: new Set<string>(),
        bundles: [],
      }
    }

    map[pkgJson].count++
    map[pkgJson].formats.add(config.format)
  }

  return map
}

export async function bundleDone(
  bundleByPkg: BundleByPkg,
  bundle: TsdownBundle,
): Promise<void> {
  const pkg = bundle.config.pkg
  if (!pkg) return

  const ctx = bundleByPkg[pkg.packageJsonPath]
  ctx.bundles.push(bundle)

  if (ctx.bundles.length < ctx.count) {
    return ctx.promise
  }

  const configs = ctx.bundles.map(({ config }) => config)

  const exportsConfigs = dedupeConfigs(configs, 'exports')
  if (exportsConfigs.length) {
    if (exportsConfigs.length > 1) {
      throw new Error(
        `Conflicting exports options for package at ${pkg.packageJsonPath}. Please merge them:\n${exportsConfigs
          .map(
            (config) =>
              `- ${formatWithOptions({ colors: true }, config.exports)}`,
          )
          .join('\n')}`,
      )
    }

    const chunks: ChunksByFormat = {}
    const exportsBundles = ctx.bundles.filter((bundle) => bundle.config.exports)
    const inlinedDeps = mergeInlinedDeps(exportsBundles)
    for (const bundle of exportsBundles) {
      chunks[bundle.config.format] ||= []
      chunks[bundle.config.format]!.push(...bundle.chunks)
    }

    await writeExports(exportsConfigs[0], chunks, inlinedDeps)
  }

  const publintConfigs = dedupeConfigs(configs, 'publint')
  const attwConfigs = dedupeConfigs(configs, 'attw')

  const duplicate = publintConfigs[1] || attwConfigs[1]
  if (duplicate) {
    duplicate.logger.warn(
      `Multiple publint or attw configurations found for package at ${pkg.packageJsonPath}. Consider merging them for better consistency and performance.`,
    )
  }

  try {
    if (publintConfigs.length || attwConfigs.length) {
      const tarball = await packTarball(pkg.packageJsonPath)
      await Promise.all([
        ...publintConfigs.map((config) => publint(config, tarball)),
        ...attwConfigs.map((config) => attw(config, tarball)),
      ])
    }
  } catch (error) {
    configs[0].logger.error('Pack failed:', error)
    debug('Pack failed for %s: %O', pkg.packageJsonPath, error)
  }

  ctx.resolve()
}

export async function packTarball(
  packageJsonPath: string,
): Promise<Buffer<ArrayBuffer>> {
  const pkgDir = path.dirname(packageJsonPath)
  const destination = await mkdtemp(path.join(tmpdir(), 'tsdown-pack-'))
  const { detect } = await import('package-manager-detector/detect')

  try {
    const detected = await detect({ cwd: pkgDir })
    debug('Detected package manager: %o', detected)
    if (detected?.name === 'deno') {
      throw new Error(`Cannot pack tarball for Deno projects at ${pkgDir}`)
    }
    const tarballPath = await pack(pkgDir, detected, destination, true)
    debug('Packed tarball at %s', tarballPath)

    return await readFile(tarballPath)
  } finally {
    if (debug.enabled) {
      debug('Preserving pack directory for debugging: %s', destination)
    } else {
      await fsRemove(destination)
    }
  }
}

function dedupeConfigs<K extends 'publint' | 'attw' | 'exports'>(
  configs: Array<ResolvedConfig>,
  key: K,
): ResolvedConfig[] {
  const filtered = configs.filter((config) => config[key])
  if (!filtered.length) return []

  const seen = new Set<ResolvedConfig[K]>()
  const results: ResolvedConfig[] = []
  for (const config of filtered) {
    const options = config[key]
    if (seen.has(options) || !Object.keys(options).length) continue
    seen.add(options)

    if (
      key === 'exports' &&
      results.some(
        ({ exports }) =>
          exports &&
          config.exports &&
          // Deep equality ignores key order, but an earlier `default` shadows `import`.
          exports.customExports === config.exports.customExports &&
          isDeepStrictEqual(exports, config.exports),
      )
    ) {
      continue
    }
    results.push(config)
  }

  if (results.length === 0) {
    return [filtered[0]]
  }
  return results
}

function mergeInlinedDeps(
  bundles: TsdownBundle[],
): Record<string, string | string[]> | undefined {
  const merged = new Map<string, Set<string>>()
  for (const bundle of bundles) {
    for (const [pkgName, versions] of bundle.inlinedDeps) {
      if (!merged.has(pkgName)) {
        merged.set(pkgName, new Set())
      }
      for (const v of versions) {
        merged.get(pkgName)!.add(v)
      }
    }
  }
  if (!merged.size) return

  const sorted = [...merged].toSorted(([a], [b]) => a.localeCompare(b))

  const result: Record<string, string | string[]> = {}
  for (const [pkgName, versions] of sorted) {
    result[pkgName] =
      versions.size === 1 ? [...versions][0] : [...versions].toSorted()
  }
  return result
}

// Copy from publint: https://github.com/publint/publint/blob/master/packages/pack/src/node/pack.js
// MIT License
async function pack(
  dir: string,
  pm: DetectResult | null,
  destination: string,
  ignoreScripts?: boolean,
) {
  pm ||= { name: 'npm', agent: 'npm' }

  if (pm.name === 'deno') {
    throw new Error(`Cannot pack tarball for Deno projects at ${dir}`)
  }

  const command: string = pm.name
  const args: string[] = ['pack']

  if (pm.name === 'bun') {
    args.unshift('pm')
  }

  // Handle tarball output
  const outFile = path.join(destination, 'package.tgz')
  if (destination) {
    switch (pm.agent) {
      case 'yarn':
        args.push('-f', outFile)
        break
      case 'yarn@berry':
        args.push('-o', outFile)
        break
      case 'bun':
        args.push('--destination', destination)
        break
      default:
        args.push('--pack-destination', destination)
        break
    }
  }

  // Handle ignore-scripts
  if (ignoreScripts) {
    switch (pm.agent) {
      case 'pnpm':
        args.push('--config.ignore-scripts=true')
        break
      case 'yarn@berry':
        // yarn berry does not support ignoring scripts
        break
      default:
        args.push('--ignore-scripts')
        break
    }
  }

  const output = await x(command, args, {
    nodePath: false,
    nodeOptions: {
      cwd: dir,
      // `npm publish --dry-run` exports `npm_config_dry_run=true` to lifecycle scripts,
      // which would make this nested pack print a file name without writing it.
      env: { npm_config_dry_run: undefined },
    },
  })

  // Get first file that ends with `.tgz` in the pack destination.
  // Also double-check against stdout as usually the package manager also prints
  // the tarball file name there, in case the directory has existing tarballs.
  const tarballFile = await readdir(destination).then((files) =>
    files.find((file) => file.endsWith('.tgz')),
  )
  if (!tarballFile) {
    throw new Error(
      `Failed to find packed tarball file in ${destination}. Command output:\n${JSON.stringify(output, null, 2)}`,
    )
  }

  return path.join(destination, tarballFile)
}
