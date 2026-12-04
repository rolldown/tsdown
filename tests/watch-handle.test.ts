import { execFile } from 'node:child_process'
import { unwatchFile, watchFile } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { promisify } from 'node:util'
import { expect, test, vi, type TestContext } from 'vitest'
import * as clean from '../src/features/clean.ts'
import {
  build,
  globalLogger,
  type InlineConfig,
  type TsdownHandle,
} from '../src/index.ts'
import { writeFixtures } from './utils.ts'
import { poll, replaceFile } from './watch-utils.ts'

const files = {
  'index.ts': 'export const value = 1',
  'package.json': '{"type":"module"}',
  'tsdown.config.json': '{"outDir":"initial"}',
}

interface WatchFixture {
  testDir: string
  config: string
  built: string[]
  handle: TsdownHandle
  edit: (contents: string) => Promise<void>
  breakConfig: (contents: string, expected?: unknown) => Promise<void>
}

async function startWatch(
  context: TestContext,
  options: InlineConfig = {},
): Promise<WatchFixture> {
  const { testDir } = await writeFixtures(context, files)
  const config = path.join(testDir, 'tsdown.config.json')
  const level = globalLogger.level
  const error = vi.spyOn(globalLogger, 'error').mockImplementation(() => {})
  context.onTestFinished(() => {
    error.mockRestore()
    globalLogger.level = level
  })
  const built: string[] = []
  const handle = await build({
    cwd: testDir,
    entry: 'index.ts',
    watch: true,
    logLevel: 'silent',
    tsconfig: false,
    onSuccess({ outDir }) {
      built.push(path.basename(outDir))
    },
    ...options,
  })
  context.onTestFinished(() => handle.watch.close())
  await expect.poll(() => built, poll).toEqual(['initial'])

  function edit(contents: string) {
    return replaceFile(config, contents)
  }

  async function breakConfig(
    contents: string,
    expected: unknown = new Error('broken config'),
  ) {
    await edit(contents)
    await expect.poll(() => error, poll).toHaveBeenCalledWith(expected)
  }

  return { testDir, config, built, handle, edit, breakConfig }
}

test('a partial config failure closes the watcher that already started', async (context) => {
  const started = Promise.withResolvers<void>()
  const closed = vi.fn()
  const { testDir, built, breakConfig, edit } = await startWatch(context, {
    plugins: [
      {
        name: 'track-watchers',
        closeWatcher: closed,
        writeBundle({ dir }) {
          if (dir && path.basename(dir) === 'partial') started.resolve()
        },
      },
    ],
    hooks: {
      'build:before': async ({ options }) => {
        if (path.basename(options.outDir) !== 'broken') return
        await started.promise
        throw new Error('broken config')
      },
    },
  })
  const listeners = process.stdin.listenerCount('data')
  await breakConfig('[{"outDir":"partial"},{"outDir":"broken"}]')
  expect(closed).toHaveBeenCalledTimes(2)
  await edit('{"outDir":"fixed"}')
  await expect.poll(() => built, poll).toEqual(['initial', 'fixed'])
  expect(process.stdin.listenerCount('data')).toBe(listeners)
  await writeFile(path.join(testDir, 'index.ts'), 'export const value = 2')
  await expect.poll(() => built, poll).toEqual(['initial', 'fixed', 'fixed'])
})

test.for(['build:prepare', 'build:before'])(
  'a config delayed in %s cannot clean or rebuild recovered output',
  async (hook, context) => {
    const paused = Promise.withResolvers<void>()
    const resume = Promise.withResolvers<void>()
    function pause() {
      paused.resolve()
      return resume.promise
    }
    const startWatcher = vi.fn()
    const { testDir, built, breakConfig, edit } = await startWatch(context, {
      hooks: {
        'build:prepare': async ({ options, hooks }) => {
          if (options.name === 'delayed') {
            options.plugins = [
              { name: 'track-stale-watcher', options: startWatcher },
            ]
            if (hook === 'build:prepare') await pause()
            else hooks.hook('build:before', pause)
          } else if (options.name === 'broken') {
            await paused.promise
            throw new Error('broken config')
          }
        },
      },
    })
    await breakConfig(
      '[{"name":"delayed","outDir":"shared"},{"name":"broken"}]',
    )
    await edit('{"outDir":"shared","banner":{"js":"// recovered"}}')
    await expect.poll(() => built, poll).toEqual(['initial', 'shared'])
    const output = path.join(testDir, 'shared/index.mjs')
    const recovered = await readFile(output, 'utf8')
    expect(recovered).toContain('// recovered')

    // A second edit would let the active watcher clean its own output.
    const cleanup = vi.spyOn(clean, 'cleanOutDir')
    context.onTestFinished(() => cleanup.mockRestore())
    resume.resolve()
    expect(await readFile(output, 'utf8')).toBe(recovered)
    expect(cleanup).not.toHaveBeenCalled()
    expect(startWatcher).not.toHaveBeenCalled()
  },
)

test('the original handle closes recovery after an automatic restart', async (context) => {
  const { config, built, breakConfig, handle, edit } = await startWatch(context)
  await edit('{"outDir":"next"}')
  await expect.poll(() => built, poll).toEqual(['initial', 'next'])
  await breakConfig('{', expect.any(SyntaxError))

  // Node shares a StatWatcher per path. Observe cleanup without a timeout.
  const changed = Promise.withResolvers<void>()
  const observe = () => changed.resolve()
  const watcher = watchFile(config, { interval: 100 }, observe)
  context.onTestFinished(() => unwatchFile(config, observe))
  await handle.watch.close()
  expect(watcher.listenerCount('change')).toBe(1)
  await edit('{"outDir":"after-close"}')
  await changed.promise
  expect(built).toEqual(['initial', 'next'])
})

test('the original handle releases chunks from intermediate builds', async (context) => {
  const { testDir } = await writeFixtures(context, files)
  const script = path.join(import.meta.dirname, 'fixtures/watch-gc.mjs')
  await promisify(execFile)(
    process.execPath,
    ['--expose-gc', '-C', 'dev', script],
    {
      cwd: testDir,
      timeout: 10_000,
    },
  )
})
