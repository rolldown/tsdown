/**
 * Options whose nested keys are user-defined values (environment variable
 * names, module ids, entry names, ...) instead of option names.
 */
const VERBATIM_KEYS: ReadonlySet<string> = new Set([
  'alias',
  'define',
  'entry',
  'env',
  'loader',
  'inputOptions.moduleTypes',
  'inputOptions.resolve.alias',
  'inputOptions.transform.define',
  'outputOptions.globals',
])

const RE_FORMAT_PREFIX = /^format\.[^.]+\./

function isVerbatimKey(childPath: string): boolean {
  return (
    VERBATIM_KEYS.has(childPath) ||
    VERBATIM_KEYS.has(childPath.replace(RE_FORMAT_PREFIX, ''))
  )
}

/**
 * cac camel-cases only the first segment of a dotted flag and only coerces
 * `'true'` / `'false'` strings on declared top-level boolean flags, so
 * `--deps.never-bundle` is parsed as `deps['never-bundle']` and
 * `--dts.bundle=false` as `{ dts: { bundle: 'false' } }`.
 *
 * Camel-case the remaining segments and coerce nested `'true'` / `'false'`
 * string literals here, leaving {@linkcode VERBATIM_KEYS} untouched.
 */
export function camelizeFlags(flags: Record<string, any>, path?: string): void {
  for (const key of Object.keys(flags)) {
    const camelKey = key.replaceAll(
      /([a-z])-([a-z])/g,
      (_, prev, next) => prev + next.toUpperCase(),
    )
    let value = flags[key]
    const childPath = path ? `${path}.${camelKey}` : camelKey

    if (value && typeof value === 'object' && !Array.isArray(value)) {
      if (!isVerbatimKey(childPath)) {
        camelizeFlags(value, childPath)
      }
    } else if (path && (value === 'true' || value === 'false')) {
      value = value === 'true'
      flags[key] = value
    }

    if (camelKey !== key) {
      if (!(camelKey in flags)) flags[camelKey] = value
      delete flags[key]
    }
  }
}
