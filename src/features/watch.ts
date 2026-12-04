import { unwatchFile, watchFile, type Stats } from 'node:fs'
import { addOutDirToChunks } from '../utils/chunks.ts'
import { matchPattern, resolveComma, slash, toArray } from '../utils/general.ts'
import { resolveCopyEntries } from './copy.ts'
import type { ResolvedConfig, TsdownBundle } from '../config/types.ts'
import type { Plugin } from 'rolldown'

export const endsWithConfig: RegExp =
  /[\\/](?:tsdown\.config.*|package\.json|tsconfig\.json)$/

// A reload replaces every bundle, so any of their config files can fix it.
export function watchConfigFiles(
  configs: ResolvedConfig[],
  configDeps: Set<string>,
  changedFile: string,
  onChange: () => void,
): () => void {
  const files = new Set<string>()
  for (const config of configs) {
    if (!config.watch) continue
    // A file excluded by one config may still be watched by another.
    const ignored = config.ignoreWatch.map((pattern) =>
      typeof pattern === 'string' ? slash(pattern) : pattern,
    )
    const add = (file: string) => {
      if (!matchPattern(slash(file), ignored)) files.add(file)
    }
    add(changedFile)
    configDeps.forEach(add)
    config.configDeps.forEach(add)
    if (config.tsconfig) add(config.tsconfig)
    if (config.pkg) add(config.pkg.packageJsonPath)
  }

  const retry = (current: Stats, previous: Stats) => {
    // Ignore files already missing at registration, but retry on deletion.
    if (!current.nlink && !previous.nlink) return
    onChange()
  }
  for (const file of files) watchFile(file, { interval: 200 }, retry)
  return () => {
    for (const file of files) unwatchFile(file, retry)
  }
}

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
      // eslint-disable-next-line unicorn/prefer-early-return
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
