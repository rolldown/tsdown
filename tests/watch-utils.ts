import { rename, writeFile } from 'node:fs/promises'

export const poll = { timeout: 5000 } as const

// A watcher must never see a partially written fixture.
export async function replaceFile(
  file: string,
  contents: string,
): Promise<void> {
  await writeFile(`${file}.tmp`, contents)
  await rename(`${file}.tmp`, file)
}
