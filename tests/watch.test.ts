import { fork } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { expect, test, type TestContext } from 'vitest'
import { fsRemove } from '../src/utils/fs.ts'

async function replaceFile(file: string, contents: string) {
  await writeFile(`${file}.tmp`, contents)
  await rename(`${file}.tmp`, file)
}

async function startWatch(
  context: TestContext,
  ext: 'json' | 'mjs' = 'json',
  ...args: string[]
) {
  // Keep config discovery from finding the repo's tsdown.config.ts after deletion.
  const testDir = await mkdtemp(path.join(tmpdir(), 'tsdown-watch-'))
  context.onTestFinished(() => fsRemove(testDir))
  const config = path.join(testDir, `tsdown.config.${ext}`)
  await writeFile(
    path.join(testDir, 'package.json'),
    '{"type":"module","tsdown":{"outDir":"fallback"}}',
  )
  await writeFile(
    path.join(testDir, 'index.ts'),
    'export const greeting = "hello"',
  )
  const initial = '{"outDir":"initial"}'
  await writeFile(config, ext === 'mjs' ? `export default ${initial}` : initial)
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
  function editConfig(contents: string) {
    return replaceFile(config, contents)
  }
  function expectBuild(dir: string) {
    const output = path.join(testDir, dir, 'index.mjs')
    return expect
      .poll(() => readFile(output, 'utf8'), { timeout: 5000 })
      .toContain('hello')
  }

  async function breakConfig(contents: string, message = 'SyntaxError') {
    stderr = ''
    await editConfig(contents)
    await expect.poll(() => stderr, { timeout: 5000 }).toContain(message)
  }

  await expectBuild('initial')
  return {
    child,
    testDir,
    config,
    editConfig,
    breakConfig,
    expectBuild,
    getStderr: () => stderr,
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
  const { config, breakConfig, expectBuild } = await startWatch(context)
  await breakConfig('{')
  await unlink(config)
  await expectBuild('fallback')
})

test('watch picks up a correction saved during a failed reload', async (context) => {
  const { child, editConfig, expectBuild } = await startWatch(context, 'mjs')
  const loading = once(child, 'message', { signal: AbortSignal.timeout(5000) })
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

test('watch retries a failed config when only package.json changes', async (context) => {
  const { testDir, breakConfig, expectBuild } = await startWatch(context, 'mjs')
  await breakConfig(
    `
      import { readFileSync } from 'node:fs'
      const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
      if (!pkg.engines) throw new Error('missing engines')
      export default { outDir: 'recovered', target: 'node' + pkg.engines.node }
    `,
    'missing engines',
  )
  await replaceFile(
    path.join(testDir, 'package.json'),
    '{"type":"module","engines":{"node":"22"}}',
  )
  await expectBuild('recovered')
})

test('watch ignores excluded package.json changes after a failed reload', async (context) => {
  const watch = await startWatch(
    context,
    'json',
    '--ignore-watch',
    'package.json',
  )
  await watch.breakConfig('{')
  await replaceFile(
    path.join(watch.testDir, 'package.json'),
    '{"type":"module"}',
  )
  // Allow multiple recovery polls to observe the ignored edit.
  await delay(600)
  expect(watch.getStderr().match(/SyntaxError/g)).toHaveLength(1)

  await watch.editConfig('{"outDir":"recovered"}')
  await watch.expectBuild('recovered')
})

test('watch accepts the quit shortcut after a failed reload', async (context) => {
  const { child, breakConfig } = await startWatch(context)
  await breakConfig('{')
  child.stdin!.write('q\n')
  await expect.poll(() => child.exitCode, { timeout: 5000 }).toBe(0)
})
