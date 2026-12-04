import { execFile } from 'node:child_process'
import { unwatchFile, watchFile } from 'node:fs'
import { rename, writeFile } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { promisify } from 'node:util'
import { expect, test, vi, type TestContext } from 'vitest'
import { build, globalLogger, type InlineConfig } from '../src/index.ts'
import { writeFixtures } from './utils.ts'

const poll = { timeout: 5000 }

const files = {
  'index.ts': 'export const value = 1',
  'package.json': '{"type":"module"}',
  'tsdown.config.json': '{"outDir":"initial"}',
}

async function startWatch(context: TestContext, options: InlineConfig = {}) {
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
  async function edit(contents: string) {
    await writeFile(`${config}.tmp`, contents)
    await rename(`${config}.tmp`, config)
  }
  return { testDir, config, built, error, handle, edit }
}

test('a partial config failure closes the watcher that already started', async (context) => {
  const started = Promise.withResolvers<void>()
  const closed = vi.fn()
  const { testDir, built, error, edit } = await startWatch(context, {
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
  await edit('[{"outDir":"partial"},{"outDir":"broken"}]')
  await expect
    .poll(() => error, poll)
    .toHaveBeenCalledWith(new Error('broken config'))
  expect(closed).toHaveBeenCalledTimes(2)
  await edit('{"outDir":"fixed"}')
  await expect.poll(() => built, poll).toEqual(['initial', 'fixed'])
  expect(process.stdin.listenerCount('data')).toBe(listeners)
  await writeFile(path.join(testDir, 'index.ts'), 'export const value = 2')
  await expect.poll(() => built, poll).toEqual(['initial', 'fixed', 'fixed'])
})

test('the original handle closes recovery after an automatic restart', async (context) => {
  const { config, built, error, handle, edit } = await startWatch(context)
  await edit('{"outDir":"next"}')
  await expect.poll(() => built, poll).toEqual(['initial', 'next'])
  await edit('{')
  await expect
    .poll(() => error, poll)
    .toHaveBeenCalledWith(expect.any(SyntaxError))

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
