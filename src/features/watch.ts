import { unwatchFile, watchFile, type Stats } from 'node:fs'
import path from 'node:path'
import picomatch from 'picomatch'
import { addOutDirToChunks } from '../utils/chunks.ts'
import { matchPattern, resolveComma, slash, toArray } from '../utils/general.ts'
import { resolveCopyEntries } from './copy.ts'
import type { ResolvedConfig, TsdownBundle } from '../config/types.ts'
import type { Plugin, WatcherOptions } from 'rolldown'

export const endsWithConfig: RegExp =
  /[\\/](?:tsdown\.config.*|package\.json|tsconfig\.json)$/

// Rolldown resolves relative globs against its cwd and matches dotfiles.
function resolveWatchPatterns(
  patterns: WatcherOptions['exclude'],
  cwd: string,
): RegExp[] {
  return toArray(patterns).map((pattern) => {
    if (typeof pattern !== 'string') return pattern
    const glob = pattern.startsWith('**') ? pattern : path.resolve(cwd, pattern)
    return picomatch.makeRe(slash(glob), { dot: true })
  })
}

export function watchConfigFiles(
  files: Set<string>,
  onChange: () => void,
): () => void {
  function retry(current: Stats, previous: Stats) {
    // Ignore files already missing at registration, but retry on deletion.
    if (!current.nlink && !previous.nlink) return
    onChange()
  }
  for (const file of files) watchFile(file, { interval: 200 }, retry)
  return () => {
    for (const file of files) unwatchFile(file, retry)
  }
}

function configFiles(
  config: ResolvedConfig,
  configDeps: Set<string>,
): string[] {
  const files = [...configDeps]
  if (config.tsconfig) files.push(config.tsconfig)
  if (config.pkg) files.push(config.pkg.packageJsonPath)
  return files
}

function explicitWatchFiles(watch: ResolvedConfig['watch']): string[] {
  return typeof watch === 'boolean' ? [] : resolveComma(toArray(watch))
}

// Run after the other options hooks, including WatchPlugin, so recovery sees
// the same filters as Rolldown. A file can be watched by any of the builds.
export function TrackConfigFilesPlugin(
  config: ResolvedConfig,
  configDeps: Set<string>,
  recoveryFiles: Set<string>,
): Plugin {
  return {
    name: 'tsdown:track-config-files',
    options: {
      order: 'post',
      handler({ watch, cwd = config.cwd }) {
        if (watch === false) return
        const include = resolveWatchPatterns(watch?.include, cwd)
        const exclude = resolveWatchPatterns(watch?.exclude, cwd)
        const explicitConfigs = explicitWatchFiles(config.watch)
          .map((file) => path.resolve(cwd, file))
          .filter((file) => endsWithConfig.test(file))

        const files = configFiles(config, configDeps).concat(explicitConfigs)
        for (const file of files) {
          const id = slash(file)
          if (matchPattern(id, exclude)) continue
          if (include.length && !matchPattern(id, include)) continue
          recoveryFiles.add(file)
        }
      },
    },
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
      const extraFiles = explicitWatchFiles(config.watch)
      for (const file of configFiles(config, configDeps).concat(extraFiles)) {
        this.addWatchFile(file)
      }

      if (!config.copy) return
      for (const entry of await resolveCopyEntries(config)) {
        this.addWatchFile(entry.from)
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
