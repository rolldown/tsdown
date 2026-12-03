import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { expect, test, type TestContext } from 'vitest'
import { fsRemove } from '../src/utils/fs.ts'

async function startWatch(context: TestContext) {
  // Keep config discovery from finding the repo's tsdown.config.ts after deletion.
  const testDir = await mkdtemp(path.join(tmpdir(), 'tsdown-watch-'))
  context.onTestFinished(() => fsRemove(testDir))
  const config = path.join(testDir, 'tsdown.config.json')
  await writeFile(
    path.join(testDir, 'package.json'),
    '{"type":"module","tsdown":{"outDir":"fallback"}}',
  )
  await writeFile(
    path.join(testDir, 'index.ts'),
    'export const greeting = "hello"',
  )
  await writeFile(config, '{"outDir":"initial"}')
  const cli = path.resolve(import.meta.dirname, '../src/run.ts')
  const child = spawn(
    process.execPath,
    ['-C', 'dev', cli, 'index.ts', '--watch'],
    { cwd: testDir },
  )
  context.onTestFinished(async () => {
    if (child.exitCode !== null || child.signalCode !== null) {
      return
    }

    const exited = once(child, 'exit')
    child.kill()
    await exited
  })

  let stderr = ''
  child.stderr.on('data', (chunk) => {
    stderr += chunk
  })
  async function editConfig(contents: string) {
    await writeFile(`${config}.tmp`, contents)
    await rename(`${config}.tmp`, config)
  }
  function expectBuild(dir: string) {
    const output = path.join(testDir, dir, 'index.mjs')
    return expect
      .poll(() => readFile(output, 'utf8'), { timeout: 5000 })
      .toContain('hello')
  }

  async function breakConfig(contents: string) {
    stderr = ''
    await editConfig(contents)
    await expect.poll(() => stderr, { timeout: 5000 }).toContain('SyntaxError')
  }

  await expectBuild('initial')
  return { config, editConfig, breakConfig, expectBuild }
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
