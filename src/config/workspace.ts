import path from 'node:path'
import process from 'node:process'
import { createDebug } from 'obug'
import { glob } from 'tinyglobby'
import { flattenPlugins } from '../features/plugin.ts'
import { slash } from '../utils/general.ts'
import { loadConfigFile } from './file.ts'
import { mergeConfig } from './options.ts'
import type { Awaitable } from '../utils/types.ts'
import type {
  InlineConfig,
  UserConfig,
  UserConfigExport,
  UserConfigFnContext,
} from './types.ts'

const debug = createDebug('tsdown:config:workspace')

const DEFAULT_EXCLUDE_WORKSPACE = [
  '**/node_modules/**',
  '**/dist/**',
  '**/test?(s)/**',
  '**/t?(e)mp/**',
]

/**
 * Loads the configs of one workspace package (the root directory included,
 * when selected). `inlineConfig.cwd` is the package directory and
 * `inlineConfig.config` is the `workspace.config` option.
 *
 * Each config merges over the root config; without `cwd` it builds in the
 * package directory, and without `entry` it is skipped. `deps` must be
 * absolute paths.
 */
export type WorkspaceConfigLoader = (
  inlineConfig: InlineConfig,
  context: UserConfigFnContext,
) => Awaitable<{ configs: UserConfig[]; deps?: Set<string> }>

export interface ResolveWorkspaceOptions {
  /** Files the root config depends on, for watch mode. */
  deps?: Set<string>
  /** The root config file, reused by the root package instead of loading it again. */
  configFile?: { file?: string; exported?: UserConfigExport }
  /** Defaults to loading the package's tsdown config file. */
  loadConfig?: WorkspaceConfigLoader
}

/** Expand the `workspace` option into one user config per package config. */
export async function resolveWorkspace(
  config: UserConfig,
  inlineConfig: InlineConfig,
  context: UserConfigFnContext,
  options: ResolveWorkspaceOptions = {},
): Promise<{ configs: UserConfig[]; deps: Set<string> }> {
  const normalized = mergeConfig(config, inlineConfig)
  const rootCwd = normalized.cwd || process.cwd()
  const deps = new Set<string>(options.deps)

  let { workspace } = normalized
  if (!workspace) {
    return {
      configs: [normalized],
      deps,
    }
  }

  if (workspace === true) {
    workspace = {}
  } else if (typeof workspace === 'string' || Array.isArray(workspace)) {
    workspace = { include: workspace }
  }

  let {
    include: packages = 'auto',
    exclude = DEFAULT_EXCLUDE_WORKSPACE,
    config: workspaceConfig,
  } = workspace
  if (packages === 'auto') {
    packages = (
      await glob('**/package.json', {
        ignore: exclude,
        cwd: rootCwd,
        expandDirectories: false,
      })
    )
      .filter((file) => file !== 'package.json') // exclude root package.json
      .map((file) => slash(path.resolve(rootCwd, file, '..')))
  } else {
    packages = (
      await glob(packages, {
        ignore: exclude,
        cwd: rootCwd,
        onlyDirectories: true,
        absolute: true,
        expandDirectories: false,
      })
    ).map((file) => slash(path.resolve(file)))
  }

  if (packages.length === 0) {
    throw new Error('No workspace packages found, please check your config')
  }

  const {
    loadConfig = (inlineConfig, context) => {
      // Only the root package reuses the loaded root config file. Other
      // packages that point to the same file load it again, so they don't
      // share plugin instances.
      const isRoot = path.resolve(inlineConfig.cwd!) === path.resolve(rootCwd)
      return loadConfigFile(
        inlineConfig,
        context,
        inlineConfig.cwd,
        isRoot ? options.configFile : undefined,
      )
    },
  } = options

  const rootPlugins = await flattenPlugins(normalized.plugins)
  const configs = (
    await Promise.all(
      packages.map(async (cwd) => {
        debug('loading workspace config %s', cwd)
        // Concurrent loaders must not share a mutable plugins array.
        const rootConfig = { ...normalized, plugins: [...rootPlugins] }
        const { configs, deps: packageDeps } = await loadConfig(
          { ...inlineConfig, config: workspaceConfig, cwd },
          { ...context, rootConfig },
        )
        packageDeps?.forEach((dep) => deps.add(dep))

        // A package config can return root plugins again, e.g. when the root
        // config function runs for the root package. Run each plugin once.
        const merged = await flattenPlugins(rootConfig.plugins)
        return Promise.all(
          configs.map(async (config) =>
            mergeConfig(rootConfig, {
              ...config,
              plugins: (await flattenPlugins(config.plugins)).filter(
                (plugin) => !merged.includes(plugin),
              ),
              cwd: config.cwd ? path.resolve(cwd, config.cwd) : cwd,
            }),
          ),
        )
      }),
    )
  )
    .flat()
    .filter(hasEntry)

  return { configs, deps }
}

/** Also checks per-format entries, e.g. `format: { esm: { entry } }`. */
function hasEntry({ entry, format }: UserConfig): boolean {
  if (entry) return true
  return (
    typeof format === 'object' &&
    !Array.isArray(format) &&
    Object.values(format).some((config) => config?.entry)
  )
}
