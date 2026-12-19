import { readFileSync, writeFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'

const RE_NEWLINE = /\r?\n/
const RE_INDENT = /^(\s+)\S/

export function writeJsonFile(
  filePath: string,
  content: unknown,
): { before: string; after: string } | undefined {
  let originalText: string | undefined
  let originalJson: unknown
  let originalIndent: string | number = 2
  let originalEOL: string = '\n'
  let originalHasTrailingNewline: boolean = false

  try {
    originalText = readFileSync(filePath, 'utf8')
    originalJson = JSON.parse(originalText)
    originalIndent = detectIndentation(originalText)
    if (originalText.includes('\r\n')) {
      originalEOL = '\r\n'
    }
    if (originalText.endsWith('\n')) {
      originalHasTrailingNewline = true
    }
  } catch {
    // File doesn't exist or isn't valid JSON, we'll overwrite it with our content
  }

  if (
    originalJson &&
    (isDeepStrictEqual(originalJson, content) ||
      JSON.stringify(originalJson) === JSON.stringify(content))
  ) {
    // The content is the same. We just return without updating the file format
    return
  }

  let jsonString = JSON.stringify(content, null, originalIndent)
  if (originalEOL !== '\n') {
    jsonString = jsonString.replaceAll('\n', originalEOL)
  }
  if (originalHasTrailingNewline) {
    jsonString += originalEOL
  }

  if (originalText === jsonString) return
  writeFileSync(filePath, jsonString, 'utf8')
  return { before: originalText ?? '', after: jsonString }
}

export function detectIndentation(jsonText: string): string | number {
  const lines = jsonText.split(RE_NEWLINE)

  for (const line of lines) {
    const match = line.match(RE_INDENT)
    if (!match) continue

    if (match[1].includes('\t')) {
      return '\t'
    }
    return match[1].length
  }

  return 2
}
