import path from 'node:path'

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

const RE_AT_RULE = /^\s*@((?:import|layer)(?![-\w]))?/i
// `@layer` rules, and `@import` rules with a named layer and no conditions
const RE_LAYER =
  /^\s*@(?:layer(?![-\w])([^(){}\\]*)|import\s+(?:url\(\s*\)\s*)?layer\(([^()\\]*)\)\s*)$/i
const RE_SPACE = /\s+/g

/**
 * The cascade layers that `css` declares, in order. An `@import` adds a name
 * with `*` for the layers of its stylesheet, inside of its layer if it's
 * known. Ends with `*` at a layer without a name to declare it with: an
 * anonymous layer or one in a conditional rule.
 */
function collectLayers(css: string): string[] {
  const layers: string[] = []
  // Prefix of the layer names in each open block, if it's not conditional
  const scopes: (string | undefined)[] = ['']
  // The start of a rule, with spaces for comments, strings and urls
  let prelude = ''
  let start = 0
  let parens = 0
  for (const { 0: token, index } of css.matchAll(RE_CSS_TOKEN)) {
    prelude += css.slice(start, index)
    start = index + token.length
    if (token === '(') parens++
    else if (token === ')' && parens) parens--
    if (parens || (token !== ';' && token !== '{' && token !== '}')) {
      prelude += '()\\'.includes(token[0]) ? token : ' '
      continue
    }

    const scope = scopes.at(-1)
    const rule = RE_AT_RULE.exec(prelude)
    const type = rule?.[1]?.toLowerCase()
    const match = RE_LAYER.exec(prelude)
    let name: string | undefined
    if (match && scope != null && (type === 'layer' || scopes.length === 1)) {
      const names = (match[1] ?? match[2]).replaceAll(RE_SPACE, '')
      for (const part of names.split(',')) {
        if (part) layers.push((name = scope + part))
      }
    }
    if (type === 'import') {
      if (scopes.length === 1) layers.push(`${name ? `${name}.` : ''}*`)
    } else if (type && !name) {
      layers.push('*')
      break
    }

    if (token === '{') scopes.push(rule ? name && `${name}.` : scope)
    else if (token === '}' && scopes.length > 1) scopes.pop()
    prelude = ''
  }
  return layers
}

// The order of the layers that have the same parent
function getLayerOrder(layers: string[]): string {
  const paths = new Set<string>()
  for (const layer of layers) {
    for (let end = 0; end !== -1;) {
      end = layer.indexOf('.', end + 1)
      paths.add(end === -1 ? layer : layer.slice(0, end))
    }
  }
  const parents = [...paths].map((path) => [
    path.slice(0, path.lastIndexOf('.') + 1),
    path,
  ])
  return parents.toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).join(',')
}

/**
 * Browsers ignore `@import` after other rules, so move them to the top when
 * the CSS of multiple files is merged. Following Vite's implementation, but
 * the `@layer` statements next to an `@import` are moved with it, as they
 * define the order of its layers. If that changes the order of the layers,
 * they are declared in the order of `css` before the first `@import`.
 */
export function hoistImports(css: string): string {
  if (!RE_HOISTED.test(css)) return css

  let charset = ''
  let head = ''
  let body = ''
  // Adjacent `@import` and `@layer` statements
  let statements = ''
  let hasImport = false
  let importIndex = 0
  let moved = false
  // The end of the `@layer` statements at the top of `css`
  let layerIndex = 0
  const flush = () => {
    if (!body) layerIndex = hasImport ? importIndex : statements.length
    else if (hasImport) moved = true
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
      if (name === 'import' && !hasImport) {
        hasImport = true
        importIndex = statements.length
      }
      statements += rule
    } else {
      flush()
      body += rule
    }
  }
  flush()

  if (moved) {
    // Layers before an import, without those that its stylesheet may declare
    // layers before: all after it, or the layers in its layer
    const layers: string[] = []
    const prefixes: string[] = []
    let count = 0
    for (const layer of collectLayers(css)) {
      const index = layer.indexOf('*')
      if (index !== -1) {
        prefixes.push(layer.slice(0, index))
        count = layers.length
      } else if (
        !layers.includes(layer) &&
        prefixes.every((prefix) => !layer.startsWith(prefix))
      ) {
        layers.push(layer)
      }
    }
    layers.length = count

    const hoisted = collectLayers(head + body)
    if (getLayerOrder([...layers, ...hoisted]) !== getLayerOrder(hoisted)) {
      const leading = collectLayers(head.slice(0, layerIndex))
      const names = layers.filter((layer) => !leading.includes(layer))
      head = `${head.slice(0, layerIndex)}@layer ${names.join(', ')};\n${head.slice(layerIndex)}`
    }
  }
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

export function getRelativeImport(from: string, to: string): string {
  const relativePath = path.posix.relative(path.posix.dirname(from), to)
  return relativePath[0] === '.' ? relativePath : `./${relativePath}`
}
