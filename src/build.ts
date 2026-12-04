import { clearRequireCache } from 'import-without-cache'
import {
  build as rolldownBuild,
  watch as rolldownWatch,
  type BuildOptions,
  type RolldownWatcher,
} from 'rolldown'
import {
  resolveConfig,
  type InlineConfig,
  type ResolvedConfig,
} from './config/index.ts'
import { warnLegacyCJS } from './features/cjs.ts'
import { cleanChunks, cleanOutDir } from './features/clean.ts'
import { copy } from './features/copy.ts'
import { startDevtoolsUI } from './features/devtools.ts'
import { isGlobEntry, toObjectEntry } from './features/entry.ts'
import { buildExe } from './features/exe.ts'
import { createHooks, executeOnSuccess } from './features/hooks.ts'
import { bundleDone, initBundleByPkg } from './features/pkg/index.ts'
import {
  debugBuildOptions,
  getBuildOptions,
  getDebugRolldownDir,
} from './features/rolldown.ts'
import { shortcuts } from './features/shortcuts.ts'
import {
  endsWithConfig,
  TrackConfigFilesPlugin,
  watchConfigFiles,
} from './features/watch.ts'
import {
  addOutDirToChunks,
  type RolldownChunk,
  type TsdownBundle,
  type TsdownHandle,
} from './utils/chunks.ts'
import { debounce, typeAssert } from './utils/general.ts'
import { globalLogger } from './utils/logger.ts'
import { styleText } from './utils/style.ts'

/**
 * Build with tsdown.
 */
export async function build(
  inlineConfig: InlineConfig = {},
): Promise<TsdownHandle> {
  globalLogger.level = inlineConfig.logLevel || 'info'

  let isConfigResolved = false
  const { configs, deps } = await resolveConfig(inlineConfig, {
    restart,
    close,
  })
  const handlePromise = buildWithConfigs(configs, deps, () =>
    build(inlineConfig),
  )
  isConfigResolved = true
  return await handlePromise

  async function restart() {
    if (!isConfigResolved) {
      throw new Error(
        '`watch.restart` cannot be called before config resolution is complete.',
      )
    }
    return (await handlePromise).watch.restart()
  }

  async function close() {
    if (!isConfigResolved) {
      throw new Error(
        '`watch.close` cannot be called before config resolution is complete.',
      )
    }
    return (await handlePromise).watch.close()
  }
}

type Watch = TsdownHandle['watch']

// Automatic reloads share one shutdown target. Keeping the original handle
// alive must not keep a chain of previous builds and their chunks alive.
const watchSessions = new WeakMap<Watch, { close?: Watch['close'] }>()

/**
 * Build with `ResolvedConfigs`.
 *
 * **Internal API, not for public use**
 * @private
 */
export async function buildWithConfigs(
  configs: ResolvedConfig[],
  configDeps: Set<string>,
  rebuild: () => Promise<TsdownHandle>,
): Promise<TsdownHandle> {
  const hasWatchConfig = configs.some((config) => config.watch)
  let cleanPromise: Promise<void> | undefined
  const clean = () => {
    if (cleanPromise) return cleanPromise
    return (cleanPromise = cleanOutDir(configs))
  }

  const disposeCbs: Array<() => void | PromiseLike<void>> = []
  let restarted = false
  const controller = new AbortController()
  const { signal } = controller
  const recoveryFiles = new Set<string>()
  const watch = { restart, close }
  if (hasWatchConfig) {
    watchSessions.set(watch, {
      close: () => {
        controller.abort()
        return dispose()
      },
    })
  }

  function getSession() {
    const session = watchSessions.get(watch)
    if (!session) {
      throw new Error('`watch` is only available in watch mode.')
    }
    return session
  }

  async function close() {
    const session = getSession()
    const stop = session.close
    session.close = undefined
    await stop?.()
  }

  async function dispose() {
    await Promise.all(disposeCbs.splice(0).map((cb) => cb()))
  }

  async function prepareRestart() {
    getSession()
    if (restarted) {
      throw new Error('`watch.restart` can only be called once per handle.')
    }
    restarted = true
    await dispose()
  }

  function reload() {
    clearRequireCache()
    return rebuild()
  }

  async function restart() {
    await prepareRestart()
    return reload()
  }

  async function restartOnChange(file?: string) {
    if (restarted || signal.aborted) return
    await prepareRestart()
    if (signal.aborted) return

    // A save during an async reload should retry a failed attempt once, even
    // if several files changed. Closing the handle also wakes a pending wait.
    let changed = Promise.withResolvers<void>()
    const retry = () => changed.resolve()
    if (file) {
      recoveryFiles.add(file)
      disposeCbs.push(watchConfigFiles(recoveryFiles, retry), retry)
    }

    while (!signal.aborted) {
      let next: TsdownHandle
      try {
        next = await reload()
      } catch (error) {
        globalLogger.error(error)
        if (!file || signal.aborted) return
        const stopShortcuts = shortcuts(retry)
        await changed.promise
        stopShortcuts()
        changed = Promise.withResolvers<void>()
        continue
      }

      await dispose()
      const session = getSession()
      if (next.bundles.every(({ config }) => !config.watch)) {
        session.close = undefined
        return
      }
      if (signal.aborted) return next.watch.close()

      const replacement = watchSessions.get(next.watch)
      session.close = replacement ? replacement.close : next.watch.close
      watchSessions.set(next.watch, session)
      return
    }
  }

  const configChunksByPkg = initBundleByPkg(configs)

  const lifecycle: BuildLifecycle = {
    recoveryFiles,
    signal,
    clean,
    onDispose(callback) {
      if (hasWatchConfig) disposeCbs.push(callback)
    },
    restart(file) {
      restartOnChange(file).catch((error) => globalLogger.error(error))
    },
    done(bundle) {
      return bundleDone(configChunksByPkg, bundle)
    },
  }

  globalLogger.info('Build start')
  const bundles = await Promise.all(
    configs.map((options) => {
      const isDualFormat =
        !options.pkg ||
        configChunksByPkg[options.pkg.packageJsonPath].formats.size > 1
      return buildSingle(
        options,
        // each watcher only needs its own config's deps (e.g. env files)
        new Set([...configDeps, ...options.configDeps]),
        isDualFormat,
        lifecycle,
      )
    }),
  ).catch(async (error) => {
    // Stop late siblings without waiting for user hooks. Any cleanup already
    // in progress must finish before a retry can write to the same directory.
    controller.abort(error)
    await dispose()
    await cleanPromise
    throw error
  })

  const firstDevtoolsConfig = configs.find(
    (config) => config.devtools && config.devtools.ui,
  )

  if (hasWatchConfig) {
    // Watch mode with shortcuts
    disposeCbs.push(shortcuts(restart))
  } else if (firstDevtoolsConfig) {
    typeAssert(firstDevtoolsConfig.devtools)
    // build done, start devtools
    startDevtoolsUI(firstDevtoolsConfig.devtools)
  }

  return { bundles, watch }
}

interface BuildLifecycle {
  recoveryFiles: Set<string>
  signal: AbortSignal
  clean: () => Promise<void>
  onDispose: (callback: () => PromiseLike<void>) => void
  restart: (file?: string) => void
  done: (bundle: TsdownBundle) => Promise<void>
}

/**
 * Build a single configuration, without watch and shortcuts features.
 * @param config Resolved options
 */
async function buildSingle(
  config: ResolvedConfig,
  configDeps: Set<string>,
  isDualFormat: boolean,
  { recoveryFiles, signal, clean, onDispose, restart, done }: BuildLifecycle,
): Promise<TsdownBundle> {
  const { format, dts, watch, logger, outDir } = config
  const { hooks, context } = await createHooks(config)

  warnLegacyCJS(config)

  const startTime = performance.now()
  await hooks.callHook('build:prepare', context)

  signal.throwIfAborted()
  await clean()

  // output rolldown config for debugging
  const debugRolldownConfigDir = await getDebugRolldownDir()

  const chunks: RolldownChunk[] = []
  let watcher: RolldownWatcher | undefined
  let ab: AbortController | undefined
  const debouncedPostBuild = debounce(() => {
    postBuild().catch((error) => logger.error(error))
  }, 100)

  let hasBuilt = false
  const bundle: TsdownBundle = {
    chunks,
    config,
    inlinedDeps: new Map(),
    async [Symbol.asyncDispose]() {
      debouncedPostBuild.cancel()
      ab?.abort()
      await watcher?.close()
    },
  }

  const configs = await initBuildOptions()
  signal.throwIfAborted()
  onDispose(bundle[Symbol.asyncDispose])
  if (watch) {
    const trackFiles = TrackConfigFilesPlugin(config, configDeps, recoveryFiles)
    for (const options of configs) {
      options.plugins = [options.plugins, trackFiles]
    }
    watcher = rolldownWatch(configs)
    await handleWatcher(watcher)
  } else {
    const outputs = await config.runBuild(() => {
      signal.throwIfAborted()
      return rolldownBuild(configs)
    })
    for (const { output } of outputs) {
      chunks.push(...addOutDirToChunks(output, outDir))
    }
  }

  if (!watch) {
    logger.success(
      config.nameLabel,
      `Build complete in ${styleText.green(`${Math.round(performance.now() - startTime)}ms`)}`,
    )
    await postBuild()
  }

  return bundle

  function handleWatcher(watcher: RolldownWatcher) {
    const ready = Promise.withResolvers<void>()
    const changedFile: string[] = []
    let hasError = false

    watcher.on('change', async (id, event) => {
      if (event.event === 'update') {
        changedFile.push(id)
        // Cancel pending postBuild immediately on file change,
        // before the new build cycle starts. This prevents duplicate
        // onSuccess execution when rapid file changes (e.g. VS Code
        // auto-save) trigger multiple build cycles.
        debouncedPostBuild.cancel()
        ab?.abort()
      }
      if (configDeps.has(id) || endsWithConfig.test(id)) {
        globalLogger.info(`Reload config: ${id}, restarting...`)
        restart(id)
      }
      // eslint-disable-next-line unicorn/prefer-early-return
      if (
        (event.event === 'create' || event.event === 'delete') &&
        config.rawEntry &&
        isGlobEntry(config.rawEntry)
      ) {
        const [newEntry] = await toObjectEntry(config.rawEntry, config.cwd)
        const currentKeys = Object.keys(config.entry).toSorted().join('\0')
        const newKeys = Object.keys(newEntry).toSorted().join('\0')
        if (currentKeys !== newKeys) {
          globalLogger.info('Entry files changed, restarting...')
          restart()
        }
      }
    })

    watcher.on('event', async (event) => {
      switch (event.code) {
        case 'START': {
          debouncedPostBuild.cancel()

          if (config.clean.length) {
            await cleanChunks(config.outDir, chunks)
          }

          chunks.length = 0
          hasError = false
          ready.resolve()
          break
        }

        case 'END': {
          if (!hasError) {
            debouncedPostBuild()
          }
          break
        }

        case 'BUNDLE_START': {
          if (changedFile.length) {
            logger.clearScreen('info')
            logger.info(
              `Found ${styleText.bold(changedFile.join(', '))} changed, rebuilding...`,
            )
          }
          changedFile.length = 0
          break
        }

        case 'BUNDLE_END': {
          await event.result.close()
          logger.success(config.nameLabel, `Rebuilt in ${event.duration}ms.`)
          break
        }

        case 'ERROR': {
          await event.result.close()
          logger.error(event.error)
          hasError = true
          break
        }
      }
    })

    return ready.promise
  }

  async function initBuildOptions() {
    const buildOptions = await getBuildOptions(
      config,
      format,
      configDeps,
      bundle,
      false,
      isDualFormat,
    )
    await hooks.callHook('build:before', {
      ...context,
      buildOptions,
    })
    if (debugRolldownConfigDir) {
      await debugBuildOptions(
        debugRolldownConfigDir,
        config.name,
        format,
        buildOptions,
      )
    }

    const configs: BuildOptions[] = [buildOptions]
    if (format === 'cjs' && dts) {
      configs.push(
        await getBuildOptions(
          config,
          format,
          configDeps,
          bundle,
          true, // cjsDts
          isDualFormat,
        ),
      )
    }

    return configs
  }

  async function postBuild() {
    await copy(config)
    await buildExe(config, chunks)

    if (!hasBuilt) {
      await done(bundle)
    }

    await hooks.callHook('build:done', { ...context, chunks })
    hasBuilt = true

    ab?.abort()
    ab = executeOnSuccess(config)
  }
}
