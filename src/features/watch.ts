import path from 'node:path'
import { addOutDirToChunks } from '../utils/chunks.ts'
import { resolveComma, toArray } from '../utils/general.ts'
import { resolveCopyEntries } from './copy.ts'
import type { ResolvedConfig, TsdownBundle } from '../config/types.ts'
import type { Plugin } from 'rolldown'

export const endsWithConfig: RegExp =
  /[\\/](?:tsdown\.config.*|package\.json|tsconfig\.json)$/

export function WatchPlugin(
  configDeps: Set<string>,
  { config, chunks }: TsdownBundle,
): Plugin {
  return {
    name: 'tsdown:watch',
    options: config.ignoreWatch.length
      ? (inputOptions) => {
          inputOptions.watch ||= {}
          inputOptions.watch.exclude = toArray(inputOptions.watch.exclude)
          inputOptions.watch.exclude.push(...config.ignoreWatch)
        }
      : undefined,
    async buildStart() {
      config.tsconfig && this.addWatchFile(config.tsconfig)
      for (const file of configDeps) {
        this.addWatchFile(file)
      }
      if (typeof config.watch !== 'boolean') {
        for (const file of resolveComma(toArray(config.watch))) {
          this.addWatchFile(file)
        }
      }
      if (config.pkg) {
        this.addWatchFile(config.pkg.packageJsonPath)
      }

      // Watch copy source files
      if (config.copy) {
        const resolvedEntries = await resolveCopyEntries(config)

        for (const entry of resolvedEntries) {
          this.addWatchFile(entry.from)
        }
      }
    },
    generateBundle: {
      order: 'post',
      handler(outputOptions, bundle) {
        chunks.push(...addOutDirToChunks(Object.values(bundle), config.outDir))
      },
    },
  }
}

function isSubPath(parent: string, child: string): boolean {
  return !path.relative(parent, child).startsWith('..')
}

const DEP_FIELDS = [
  'dependencies',
  'devDependencies',
  'peerDependencies',
  'optionalDependencies',
] as const

/**
 * Resolves the configs of the other packages that each watched config depends
 * on, and watches their output so that it is rebuilt after them.
 */
export function resolveWatchDeps(
  configs: ResolvedConfig[],
): Map<ResolvedConfig, ResolvedConfig[]> {
  const pkgDeps = new Map<string, Set<string>>()
  for (const { pkg, watch } of configs) {
    if (!watch || !pkg?.name) continue
    pkgDeps.set(
      pkg.name,
      new Set(DEP_FIELDS.flatMap((field) => Object.keys(pkg[field] || {}))),
    )
  }

  const dependsOn = (name: string, dep: string, seen = new Set<string>()) => {
    if (seen.has(name)) return false
    seen.add(name)
    for (const direct of pkgDeps.get(name) || []) {
      if (direct === dep || dependsOn(direct, dep, seen)) return true
    }
    return false
  }

  const watchDeps = new Map<ResolvedConfig, ResolvedConfig[]>()
  for (const config of configs) {
    const name = config.watch && config.pkg?.name
    if (!name) continue

    const deps = configs.filter((dep) => {
      const depName = dep.watch && dep.pkg?.name
      return (
        depName &&
        depName !== name &&
        pkgDeps.get(name)?.has(depName) &&
        // packages that depend on each other would rebuild forever
        !dependsOn(depName, name) &&
        // and so could a directory that another package also writes to
        configs.every(({ pkg, watch, outDir }) => {
          return (
            !watch ||
            pkg?.name === depName ||
            (!isSubPath(dep.outDir, outDir) && !isSubPath(outDir, dep.outDir))
          )
        })
      )
    })
    if (!deps.length) continue

    watchDeps.set(config, deps)
    config.watch = [
      ...(typeof config.watch === 'boolean' ? [] : toArray(config.watch)),
      ...new Set(deps.map((dep) => dep.outDir)),
    ]
  }
  return watchDeps
}
