import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { expect, test } from 'vitest'
import { writeFixtures } from './utils.ts'

test('watch recovers from a config syntax error', async (context) => {
  const { testDir } = await writeFixtures(context, {
    'package.json': '{"type":"module"}',
    'tsconfig.json': '{}',
    'index.ts': 'export const greeting = "hello"',
    'tsdown.config.json': '{"outDir":"initial"}',
  })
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
  const config = path.join(testDir, 'tsdown.config.json')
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

  await expectBuild('initial')
  for (const contents of ['{', '{"outDir":']) {
    stderr = ''
    await editConfig(contents)
    await expect.poll(() => stderr, { timeout: 5000 }).toContain('SyntaxError')
  }
  await editConfig('{"outDir":"recovered"}')
  await expectBuild('recovered')
  await editConfig('{"outDir":"final"}')
  await expectBuild('final')
})
