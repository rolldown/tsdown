import path from 'node:path'
import { createDebug } from 'obug'
import { isInCI } from '../utils/ci.ts'
import { createConcurrencyExecutor } from '../utils/general.ts'
import { globalLogger } from '../utils/logger.ts'
import { loadConfigFile } from './file.ts'
import { resolveUserConfig } from './options.ts'
import { resolveWorkspace } from './workspace.ts'
import type {
  InlineConfig,
  ResolvedConfig,
  UserConfig,
  UserConfigFnContext,
} from './types.ts'

export * from './types.ts'

const debug = createDebug('tsdown:config')

// InlineConfig (CLI)
//  -> loadConfigFile: InlineConfig + UserConfig[]
//  -> resolveWorkspace: InlineConfig (applied) + UserConfig[]
//  -> resolveUserConfig: ResolvedConfig[] (one per format)
//  -> build

// resolved configs count = 1 (inline config) * root config count * workspace count * sub config count * format count

export async function resolveConfig(
  inlineConfig: InlineConfig,
  watch: UserConfigFnContext['watch'],
): Promise<{
  configs: ResolvedConfig[]
  deps: Set<string>
}> {
  debug('inline config %O', inlineConfig)

  if (inlineConfig.cwd) {
    inlineConfig.cwd = path.resolve(inlineConfig.cwd)
  }

  const context: UserConfigFnContext = {
    ci: isInCI(),
    watch,
  }
  const root = await loadConfigFile(inlineConfig, context)
  const { configs: rootConfigs, deps: rootDeps } = root
  const globalDeps = new Set<string>(rootDeps)
  const runBuild = createConcurrencyExecutor(inlineConfig.concurrency)

  const configs: ResolvedConfig[] = (
    await Promise.all(
      rootConfigs.map(async (rootConfig): Promise<ResolvedConfig[]> => {
        const { configs: workspaceConfigs, deps: workspaceDeps } =
          await resolveWorkspace(rootConfig, inlineConfig, context, {
            deps: rootDeps,
            loadConfig(inlineConfig, context) {
              // The root package can find the root config file again and
              // reuse its export. Other packages that select the file load it
              // again, so each one gets its own plugin instances.
              const isRoot =
                path.resolve(inlineConfig.cwd!) ===
                path.resolve(context.rootConfig?.cwd || '.')
              return loadConfigFile(
                inlineConfig,
                context,
                inlineConfig.cwd,
                isRoot ? root : undefined,
              )
            },
          })
        debug('workspace configs %O', workspaceConfigs)

        const configs = (
          await Promise.all(
            workspaceConfigs
              .filter((config) => !config.workspace || hasEntry(config))
              .map((config) =>
                resolveUserConfig(
                  config,
                  inlineConfig,
                  workspaceDeps,
                  runBuild,
                ),
              ),
          )
        )
          .flat()
          .filter((config) => !!config)

        workspaceDeps.forEach((dep) => globalDeps.add(dep))
        return configs
      }),
    )
  ).flat()
  debug('resolved configs %O', configs)

  if (configs.length === 0) {
    throw new Error('No valid configuration found.')
  }
  if (
    inlineConfig.concurrency != null &&
    configs.some((config) => config.watch)
  ) {
    globalLogger.warn(
      '`--concurrency` is not supported in watch mode and will be ignored.',
    )
  }

  return { configs, deps: globalDeps }
}

/**
 * Whether the config sets `entry` at the top level or for one format, as in
 * `format: { esm: { entry: ['src/main.ts'] } }`.
 */
function hasEntry({ entry, format }: UserConfig): boolean {
  if (entry) return true
  return (
    typeof format === 'object' &&
    !Array.isArray(format) &&
    Object.values(format).some((config) => config?.entry)
  )
}
