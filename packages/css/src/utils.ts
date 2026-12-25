import type { InternalModuleFormat } from 'rolldown'

export const RE_CSS: RegExp = /\.css$/
export const RE_INLINE: RegExp = /[?&]inline\b/
export const CSS_LANGS_RE: RegExp = /\.(css|less|sass|scss|styl|stylus)(?:$|\?)/
export const RE_CSS_INLINE: RegExp =
  /\.(?:css|less|sass|scss|styl|stylus)\?(?:.*&)?inline\b/

export const CSS_MODULE_RE: RegExp =
  /\.module\.(?:css|less|sass|scss|styl|stylus)(?:$|\?)/

const RE_JS_EXT =
  /(?:\.module)?(?:\.(?:css|less|sass|scss|styl|stylus))?(\.[cm]?js)$/

export function toCssFileName(jsFileName: string): string {
  return jsFileName.replace(RE_JS_EXT, '.css')
}

export function getCleanId(id: string): string {
  const queryIndex = id.indexOf('?')
  return queryIndex === -1 ? id : id.slice(0, queryIndex)
}

export function escapeRegex(str: string): string {
  return str.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)
}

const STRING = String.raw`"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'`
const COMMENT = String.raw`/\*[^*]*\*+(?:[^/*][^*]*\*+)*/`
// An at-rule statement ends at a semicolon that's not escaped, in comments, in quotes or in parentheses
const STATEMENT = String.raw`(?:[^;{}"'(\\/]|/(?!\*)|\\.|${COMMENT}|${STRING}|\((?:[^)"'\\]|\\.|${STRING})*\))*`
// Leading `@charset`, `@layer` statements and `@import` rules of a stylesheet,
// the last of which may omit its semicolon
const RE_IMPORT_PRELUDE = new RegExp(
  String.raw`^(?:(?:\s|${COMMENT})*@(?:charset|import|layer)\b${STATEMENT}(?:;|$))*\n?`,
  'i',
)
const RE_HAS_IMPORT = new RegExp(
  String.raw`^(?:\s|${COMMENT}|@(?:charset|layer)\b${STATEMENT};)*@import\b`,
  'i',
)
const RE_MISSING_SEMICOLON = /(?<=[^;\s])\s*$/

// Keep layer statements with the imports that follow them. Ignore delimiters
// inside strings, comments and nested blocks in Lightning CSS's output.
const RE_BUNDLE_TOKEN = new RegExp(
  String.raw`${STRING}|${COMMENT}|\\.|@(?:charset|layer|import)\b${STATEMENT};|[};]\n*|[{()]`,
  'g',
)

export function hoistNestedImports(code: string): string {
  const parts: string[] = []
  let start = 0
  let depth = 0
  for (const match of code.matchAll(RE_BUNDLE_TOKEN)) {
    const token = match[0][0]
    if (token === '{' || token === '(') depth++
    if (token === '}' || token === ')') depth--
    if (depth || (token !== '}' && token !== ';')) continue

    const end = match.index + match[0].length
    if (RE_HAS_IMPORT.test(code.slice(end))) {
      parts.push(code.slice(start, end))
      start = end
    }
  }
  return start ? joinCss([...parts, code.slice(start)]) : code
}

/**
 * Concatenate the CSS of multiple files. `@import` must precede all other
 * rules, so the leading at-rules of a file that has `@import` are hoisted
 * above the rules of the files before it.
 */
export function joinCss(codes: string[]): string {
  let head = ''
  let body = ''
  for (const code of codes) {
    const prelude = RE_IMPORT_PRELUDE.exec(code)![0]
    if (!body || RE_HAS_IMPORT.test(prelude)) {
      head += prelude.replace(RE_MISSING_SEMICOLON, ';\n')
      body += code.slice(prelude.length)
    } else {
      body += code
    }
  }
  return head + body
}

/**
 * Match the module request of a pure CSS chunk in generated code, capturing
 * the parts around the path:
 * `import "..."` for ESM output and `require("...")` otherwise, consistent
 * with `getEmptyChunkReplacer`. Minifiers may emit template literals in
 * `require()` calls.
 */
export function cssChunkImportRE(
  fileName: string,
  format: InternalModuleFormat,
): RegExp {
  const escaped = escapeRegex(fileName)
  if (format === 'es') {
    return new RegExp(String.raw`(\bimport\s*["'])[^"']*\/${escaped}(["'];)`)
  }
  return new RegExp(
    String.raw`(\brequire\(\s*["'\`])[^"'\`]*\/${escaped}(["'\`]\s*\))`,
  )
}
