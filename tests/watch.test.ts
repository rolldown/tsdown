import { fork, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { expect, test, type TestContext } from 'vitest'
import { fsRemove } from '../src/utils/fs.ts'
import { poll, replaceFile } from './watch-utils.ts'
import type { UserConfig } from '../src/index.ts'

interface WatchOptions {
  ext?: 'json' | 'mjs'
  config?: UserConfig
  args?: string[]
}

interface WatchFixture {
  child: ChildProcess
  readonly stderr: string
  editFile: (file: string, contents: string) => Promise<void>
  editConfig: (contents: string) => Promise<void>
  removeConfig: () => Promise<void>
  breakConfig: (contents: string, message?: string) => Promise<void>
  expectBuild: (dir: string) => Promise<void>
}

async function startWatch(
  context: TestContext,
  { ext = 'json', config = {}, args = [] }: WatchOptions = {},
): Promise<WatchFixture> {
  // Keep config discovery from finding the repo's tsdown.config.ts after deletion.
  const root = await mkdtemp(path.join(tmpdir(), 'tsdown-watch-'))
  context.onTestFinished(() => fsRemove(root))
  const testDir = path.join(root, 'project')
  await mkdir(testDir)
  await editFile('../package.json', '{}')
  const configFile = `tsdown.config.${ext}`
  await editFile(
    'package.json',
    '{"type":"module","tsdown":{"outDir":"fallback"}}',
  )
  await editFile('index.ts', 'export const greeting = "hello"')
  if (typeof config.envFile === 'string') {
    await editFile(config.envFile, 'TSDOWN_VALUE=initial')
  }
  const initial = JSON.stringify({ outDir: 'initial', ...config })
  await editConfig(ext === 'mjs' ? `export default ${initial}` : initial)

  const cli = path.resolve(import.meta.dirname, '../src/run.ts')
  const child = fork(cli, ['index.ts', '--watch', ...args], {
    cwd: testDir,
    execArgv: ['-C', 'dev'],
    silent: true,
  })
  context.onTestFinished(async () => {
    if (child.exitCode !== null || child.signalCode !== null) {
      return
    }

    const exited = once(child, 'exit')
    child.kill()
    await exited
  })

  let stderr = ''
  child.stderr!.on('data', (chunk) => {
    stderr += chunk
  })

  function editFile(file: string, contents: string) {
    return replaceFile(path.join(testDir, file), contents)
  }

  function editConfig(contents: string) {
    return editFile(configFile, contents)
  }

  async function breakConfig(contents: string, message = 'SyntaxError') {
    stderr = ''
    await editConfig(contents)
    await expect.poll(() => stderr, poll).toContain(message)
  }

  async function expectBuild(dir: string) {
    const output = path.join(testDir, dir, 'index.mjs')
    await expect.poll(() => readFile(output, 'utf8'), poll).toContain('hello')
  }

  await expectBuild('initial')
  return {
    child,
    get stderr() {
      return stderr
    },
    editFile,
    editConfig,
    removeConfig: () => unlink(path.join(testDir, configFile)),
    breakConfig,
    expectBuild,
  }
}

test('watch recovers from a config syntax error', async (context) => {
  const { editConfig, breakConfig, expectBuild } = await startWatch(context)
  await breakConfig('{')
  await breakConfig('{"outDir":')
  await editConfig('{"outDir":"recovered"}')
  await expectBuild('recovered')
  await editConfig('{"outDir":"final"}')
  await expectBuild('final')
})

test('watch falls back to package.json when a broken config is deleted', async (context) => {
  const { removeConfig, breakConfig, expectBuild } = await startWatch(context)
  await breakConfig('{')
  await removeConfig()
  await expectBuild('fallback')
})

test('watch picks up a correction saved during a failed reload', async (context) => {
  const { child, editConfig, expectBuild } = await startWatch(context, {
    ext: 'mjs',
  })
  const loading = once(child, 'message', {
    signal: AbortSignal.timeout(poll.timeout),
  })
  await editConfig(`
    import { once } from 'node:events'
    export default async () => {
      const resume = once(process, 'message')
      process.send('loading')
      await resume
      throw new Error('failed reload')
    }
  `)
  await loading
  await editConfig('export default { outDir: "recovered" }')
  child.send('resume')
  await expectBuild('recovered')
})

test.for([
  { file: 'package.json' },
  { file: '../package.json', args: ['../package.json'] },
])(
  'watch retries a failed config when only $file changes',
  async ({ file, args }, context) => {
    const watch = await startWatch(context, { ext: 'mjs', args })
    await watch.breakConfig(
      `
        import { readFileSync } from 'node:fs'
        const pkg = JSON.parse(readFileSync('${file}', 'utf8'))
        if (!pkg.engines) throw new Error('missing engines')
        export default { outDir: 'recovered', target: 'node' + pkg.engines.node }
      `,
      'missing engines',
    )
    await watch.editFile(file, '{"type":"module","engines":{"node":"22"}}')
    await watch.expectBuild('recovered')
  },
)

test.for([
  {
    name: '--ignore-watch',
    args: ['--ignore-watch', 'package.json'],
    file: 'package.json',
  },
  {
    name: 'ignoreWatch glob',
    config: { ignoreWatch: '*.local', envFile: '.env.local' },
    file: '.env.local',
  },
  {
    name: 'inputOptions.watch.exclude',
    config: { inputOptions: { watch: { exclude: 'package.json' } } },
    file: 'package.json',
  },
  {
    name: 'watch exclusions for an explicit parent manifest',
    args: ['../package.json'],
    config: { inputOptions: { watch: { exclude: '**/package.json' } } },
    file: '../package.json',
  },
  {
    name: 'inputOptions.watch.include',
    config: {
      inputOptions: { watch: { include: ['index.ts', 'tsdown.config.json'] } },
    },
    file: 'package.json',
  },
])(
  'watch respects $name after a failed reload',
  async ({ args, config, file }, context) => {
    const watch = await startWatch(context, { args, config })
    await watch.breakConfig('{')
    await watch.editFile(
      file,
      file.endsWith('package.json')
        ? '{"type":"module"}'
        : 'TSDOWN_VALUE=edited',
    )
    // Allow multiple recovery polls to observe the ignored edit.
    await delay(600)
    expect(watch.stderr.match(/SyntaxError/g)).toHaveLength(1)

    await watch.editConfig('{"outDir":"recovered"}')
    await watch.expectBuild('recovered')
  },
)

test('watch accepts the quit shortcut after a failed reload', async (context) => {
  const { child, breakConfig } = await startWatch(context)
  await breakConfig('{')
  child.stdin!.write('q\n')
  await expect.poll(() => child.exitCode, poll).toBe(0)
})
