import path from 'node:path'
import process from 'node:process'
import { createDebug } from 'obug'
import { glob } from 'tinyglobby'
import { slash } from '../utils/general.ts'
import { loadConfigFile } from './file.ts'
import { mergeConfig } from './options.ts'
import type { TsdownPluginOption } from '../features/plugin.ts'
import type { Awaitable } from '../utils/types.ts'
import type { InlineConfig, UserConfig, UserConfigFnContext } from './types.ts'

const debug = createDebug('tsdown:config:workspace')

const DEFAULT_EXCLUDE_WORKSPACE = [
  '**/node_modules/**',
  '**/dist/**',
  '**/test?(s)/**',
  '**/t?(e)mp/**',
]

/**
 * Loads the configs of one workspace package. The root directory is a package
 * too when the workspace selects it. `inlineConfig.cwd` is the package
 * directory, and `inlineConfig.config` is the `workspace.config` option.
 *
 * Each config merges over the root config, and a config without `cwd` builds
 * in the package directory. Return `{ configs: [{}] }` to build the package
 * with the root config only, as for a package that would read the root config
 * file again. Return `{ configs: [] }` to skip the package.
 */
export type WorkspaceConfigLoader = (
  inlineConfig: InlineConfig,
  context: UserConfigFnContext,
) => Awaitable<{ configs: UserConfig[]; deps?: Set<string> }>

export interface ResolveWorkspaceOptions {
  /** The files that the root config depends on, for watch mode. */
  deps?: Set<string>
  /**
   * Loads the configs of one package. The default loader reads the tsdown
   * config file of the package.
   */
  loadConfig?: WorkspaceConfigLoader
}

/**
 * Expand the `workspace` option into one user config per package config.
 * Each package config merges over the root config.
 *
 * **Internal API, not for public use**
 * @private
 */
export async function resolveWorkspace(
  config: UserConfig,
  inlineConfig: InlineConfig,
  context: UserConfigFnContext,
  options: ResolveWorkspaceOptions = {},
): Promise<{ configs: UserConfig[]; deps: Set<string> }> {
  const {
    deps: rootDeps,
    loadConfig = (inlineConfig, context) =>
      loadConfigFile(inlineConfig, context, inlineConfig.cwd),
  } = options
  const normalized = mergeConfig(config, inlineConfig)
  const rootCwd = normalized.cwd || process.cwd()
  const deps = new Set<string>(rootDeps)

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

  context = { ...context, rootConfig: normalized }
  // A package config can return plugin objects of the root config again, as a
  // root config function does when it runs again for the root package. Drop
  // them, so that each object runs once.
  const rootPlugins = new Set(flatPlugins(normalized.plugins))
  const configs = (
    await Promise.all(
      packages.map(async (cwd) => {
        debug('loading workspace config %s', cwd)
        const { configs, deps: workspaceDeps } = await loadConfig(
          {
            ...inlineConfig,
            config: workspaceConfig,
            cwd,
          },
          context,
        )
        workspaceDeps?.forEach((dep) => deps.add(dep))
        return configs.map((config) =>
          // A package config without `cwd`, as with `workspace.config: false`,
          // must not inherit the root `cwd`.
          mergeConfig(normalized, {
            ...config,
            plugins: flatPlugins(config.plugins).filter(
              (plugin) => !rootPlugins.has(plugin),
            ),
            cwd: config.cwd ? path.resolve(cwd, config.cwd) : cwd,
          }),
        )
      }),
    )
  ).flat()

  return { configs, deps }
}

/** The plugins in nested arrays, as one array. Promises stay unresolved. */
function flatPlugins(plugins: TsdownPluginOption): TsdownPluginOption[] {
  if (!plugins) return []
  return Array.isArray(plugins) ? plugins.flatMap(flatPlugins) : [plugins]
}
