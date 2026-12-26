import path from 'node:path'
import type { InternalModuleFormat } from 'rolldown'

export const RE_CSS: RegExp = /\.css$/
export const RE_INLINE: RegExp = /[?&]inline\b/
export const CSS_LANGS_RE: RegExp = /\.(css|less|sass|scss|styl|stylus)(?:$|\?)/
export const RE_CSS_INLINE: RegExp =
  /\.(?:css|less|sass|scss|styl|stylus)\?(?:.*&)?inline\b/

export const CSS_MODULE_RE: RegExp =
  /\.module\.(?:css|less|sass|scss|styl|stylus)(?:$|\?)/

export const RE_CSS_LANG_TAIL: RegExp = /\.(?:css|less|sass|scss|styl|stylus)$/
// Vite's `SPECIAL_QUERY_RE` plus `?bytes` from unplugin-raw
export const RE_SPECIAL_QUERY: RegExp =
  /[?&](?:raw|url|bytes|worker|sharedworker)\b/

const RE_JS_EXT =
  /(?:\.module)?(?:\.(?:css|less|sass|scss|styl|stylus))?(\.[cm]?js)$/

export function toCssFileName(jsFileName: string): string {
  return jsFileName.replace(RE_JS_EXT, '.css')
}

export function getCleanId(id: string): string {
  const queryIndex = id.indexOf('?')
  return queryIndex === -1 ? id : id.slice(0, queryIndex)
}

export function shouldSkipTransform(id: string, cleanId: string): boolean {
  if (id === cleanId || RE_INLINE.test(id)) return false
  if (!CSS_LANGS_RE.test(cleanId)) return false
  if (RE_SPECIAL_QUERY.test(id)) return true
  // Without a CSS tail (e.g. `&lang.css`) Rolldown doesn't treat the id as CSS either
  return !RE_CSS_LANG_TAIL.test(id)
}

export function escapeRegex(str: string): string {
  return str.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)
}

export function matchSpecifier(
  specifier: string,
  patterns: (string | RegExp)[] = [],
): boolean {
  return patterns.some((pattern) => {
    if (typeof pattern === 'string') return pattern === specifier
    pattern.lastIndex = 0
    return pattern.test(specifier)
  })
}

// Delimiters, and tokens that can contain them: comments, strings, unquoted
// `url()` and escapes
const RE_CSS_TOKEN =
  /\/\*[\s\S]*?(?:\*\/|$)|"(?:[^"\\]|\\[\s\S])*"|'(?:[^'\\]|\\[\s\S])*'|\burl\(\s*(?!["'\s])(?:[^)\\]|\\[\s\S])*\)|\\[\s\S]|[{}();]/gi
const RE_HOISTED = /@(?:charset|import)\b/i
const RE_LEADING_AT_RULE = /^(?:\s|\/\*[\s\S]*?\*\/)*@(charset|import|layer)\b/i

/**
 * Browsers ignore `@import` after other rules, so move them to the top when
 * the CSS of multiple files is merged. Following Vite's implementation, but
 * the `@layer` statements next to an `@import` are moved with it, as they
 * define the order of its layers.
 */
export function hoistImports(css: string): string {
  if (!RE_HOISTED.test(css)) return css

  let charset = ''
  let head = ''
  let body = ''
  // Adjacent `@import` and `@layer` statements
  let statements = ''
  let hasImport = false
  const flush = () => {
    if (hasImport || !body) head += statements
    else body += statements
    statements = ''
    hasImport = false
  }

  let start = 0
  let depth = 0
  for (const { 0: token, index } of css.matchAll(RE_CSS_TOKEN)) {
    if (token === '{' || token === '(') depth++
    else if ((token === '}' || token === ')') && depth) depth--
    if (depth || (token !== ';' && token !== '}')) continue

    let end = index + 1
    while (css[end] === '\n') end++
    const rule = css.slice(start, end)
    start = end

    const name =
      token === ';' && RE_LEADING_AT_RULE.exec(rule)?.[1].toLowerCase()
    if (name === 'charset') {
      charset ||= rule
    } else if (name) {
      statements += rule
      hasImport ||= name === 'import'
    } else {
      flush()
      body += rule
    }
  }
  flush()

  return charset + head + body + css.slice(start)
}

const RE_MISSING_SEMICOLON = /(?<=[^\s;}/])\s*$/

/**
 * Concatenate the CSS of multiple files. The last statement of a file may omit
 * its semicolon.
 */
export function joinCss(codes: string[]): string {
  return codes
    .map((code) => {
      code = code.replace(RE_MISSING_SEMICOLON, ';\n')
      return code.endsWith('\n') ? code : `${code}\n`
    })
    .join('')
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

export function getRelativeImport(from: string, to: string): string {
  const relativePath = path.posix.relative(path.posix.dirname(from), to)
  return relativePath[0] === '.' ? relativePath : `./${relativePath}`
}
