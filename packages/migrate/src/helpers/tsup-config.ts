import { existsSync } from 'node:fs'
import { readFile, unlink, writeFile } from 'node:fs/promises'
import { Lang, parse, type Edit, type SgNode } from '@ast-grep/napi'
import consola from 'consola'
import { createTwoFilesPatch } from 'diff'
import { cleanListWarning, outputDiff, RE_CLEAN } from '../utils.ts'

export interface TransformResult {
  code: string
  warnings: string[]
}

const RE_TS = /\.[cm]?ts$/
const RE_INDENT = /^[ \t]*/
const RE_CLEAN_KEY = /^(['"]?)clean\1$/
const RE_BUILD_KEY = /^(['"]?)(?:entry|format|outDir|dts)\1$/
const RE_CLEAN_LIST = /\bclean\b(?!['"]?\s*:\s*(?:true|false|!+[\w$.]+)\s*[,}])/

// Warning messages for unsupported options
const WARNING_MESSAGES: Record<string, string> = {
  plugins:
    'The `plugins` option in tsup is experimental. Please migrate your plugins manually.',
  splitting:
    'The `splitting` option is currently unsupported in tsdown. Code splitting is always enabled and cannot be disabled.',
  metafile:
    'The `metafile` option is not available in tsdown. Consider using Vite DevTools as an alternative.',
  swc: 'The `swc` option is not supported in tsdown. Please use oxc instead.',
  experimentalDts:
    'The `experimentalDts` option is not supported in tsdown. Use the `dts` option instead.',
  legacyOutput: 'The `legacyOutput` option is not supported in tsdown.',
}

// Property rename mappings: oldName -> newName
const PROPERTY_RENAMES: Record<string, string> = {
  entryPoints: 'entry',
  esbuildPlugins: 'plugins',
  outExtension: 'outExtensions',
  publicDir: 'copy',
}

// Properties to move under `deps` namespace: oldName -> newNameUnderDeps
const DEPS_NAMESPACE_RENAMES: Record<string, string> = {
  external: 'neverBundle',
  noExternal: 'alwaysBundle',
}

const TSUP_DEFAULTS: Record<string, string> = {
  format: "'cjs'",
  clean: 'false',
  dts: 'false',
  target: 'false',
  fixedExtension: 'false',
}

function namedChildren(node: SgNode | null): SgNode[] {
  return node?.namedChildren().filter((child) => !child.is('comment')) ?? []
}

function getConfigObjects(node: SgNode | null): (SgNode | null)[] {
  if (!node) return [null]

  switch (node.kind()) {
    case 'program': {
      const statement = node
        .children()
        .find((child) => child.matches('export default $C'))
      return getConfigObjects(statement?.field('value') ?? null)
    }
    case 'object':
      return [node]
    case 'array':
      return namedChildren(node).flatMap(getConfigObjects)
    case 'parenthesized_expression':
    case 'as_expression':
    case 'satisfies_expression':
      return getConfigObjects(namedChildren(node)[0] ?? null)
    case 'call_expression':
      return node.field('function')?.text() === 'defineConfig'
        ? getConfigObjects(namedChildren(node.field('arguments'))[0] ?? null)
        : [null]
    case 'arrow_function': {
      const body = node.field('body')
      if (!body?.is('statement_block')) return getConfigObjects(body)
      const statement = namedChildren(body).at(-1)
      return statement?.is('return_statement')
        ? getConfigObjects(namedChildren(statement)[0] ?? null)
        : [null]
    }
    default:
      return [null]
  }
}

function followingComma(node: SgNode): SgNode | undefined {
  const next = node.nextAll().find((child) => !child.is('comment'))
  if (next?.is(',')) return next
}

function removeProperty(node: SgNode, code: string, edits: Edit[]): void {
  const { start, end } = node.range()
  const comma = followingComma(node)
  const endPos = comma?.range().end.index ?? end.index
  const lineStart = code.lastIndexOf('\n', start.index - 1) + 1
  const lineEnd = code.indexOf('\n', endPos)
  const before = code.slice(lineStart, start.index).trimEnd()

  if (!before && lineEnd !== -1 && !code.slice(endPos, lineEnd).trim()) {
    edits.push({ startPos: lineStart, endPos: lineEnd + 1, insertedText: '' })
    return
  }
  edits.push({
    startPos: before ? lineStart + before.length : start.index,
    endPos,
    insertedText: '',
  })
}

function migrateConfigObject(
  object: SgNode,
  code: string,
  edits: Edit[],
  lang: Lang,
): boolean {
  const children = object.children()
  const hasSpread = children.some((child) => child.is('spread_element'))
  const options = new Map<string, SgNode>()
  for (const child of children) {
    const key =
      child.field('key') ??
      child.field('name') ??
      (child.is('shorthand_property_identifier') ? child : null)
    if (key)
      options.set(
        key.is('string') ? key.text().slice(1, -1) : key.text(),
        child,
      )
  }

  const closePos = children.at(-1)!.range().start.index
  const closeLineStart = code.lastIndexOf('\n', closePos - 1) + 1
  const beforeClose = code.slice(closeLineStart, closePos)
  const closeIndent = RE_INDENT.exec(beforeClose)![0]
  const propertyIndent = `${closeIndent}  `
  const eol = code.includes('\r\n') ? '\r\n' : '\n'
  const additions: string[] = []
  const removed: SgNode[] = []

  if (!hasSpread) {
    const deps = new Map<string, string>()
    for (const [oldName, newName] of Object.entries(DEPS_NAMESPACE_RENAMES)) {
      const property = options.get(oldName)
      if (!property) continue
      const value = property.is('shorthand_property_identifier')
        ? property.text()
        : property.field('value')?.text()
      if (value === undefined) continue
      deps.set(newName, value)
      removed.push(property)
    }

    const skip = options.get('skipNodeModulesBundle')
    if (skip) {
      const value = skip.field('value')?.kind()
      if (value === 'true') deps.set('neverBundle', 'true')
      if (value === 'true' || value === 'false') removed.push(skip)
    }

    if (deps.size) {
      const indent = `${eol}${propertyIndent}  `
      const entries = Array.from(deps, ([key, value]) => `${key}: ${value}`)
      additions.push(
        `deps: {${indent}${entries.join(`,${indent}`)},${eol}${propertyIndent}}`,
      )
    }
  }

  for (const [name, value] of Object.entries(TSUP_DEFAULTS)) {
    if (!options.has(name)) additions.push(`${name}: ${value}`)
  }
  for (const property of removed) removeProperty(property, code, edits)
  if (!additions.length) return !hasSpread

  if (hasSpread) {
    const startPos = children[0]!.range().end.index
    const firstPos = namedChildren(object)[0]!.range().start.index
    const firstLineStart = code.lastIndexOf('\n', firstPos - 1) + 1
    const indent = RE_INDENT.exec(code.slice(firstLineStart, firstPos))![0]
    const prefix = firstLineStart > startPos ? `${eol}${indent}` : ' '
    const defaults = `{ ${additions.join(', ')} }`
    const spread =
      lang === Lang.JavaScript
        ? `Object.freeze(${defaults})`
        : `(${defaults} as const)`
    const insertedText = `${prefix}...${spread},`
    edits.push({ startPos, endPos: startPos, insertedText })
    return false
  }

  const last = children.findLast(
    (child) =>
      child.isNamed() &&
      !child.is('comment') &&
      removed.every((property) => property.id() !== child.id()),
  )
  if (last && !followingComma(last)) {
    let token = last
    while (token.children().length) {
      token = token.children().findLast((child) => !child.is('comment'))!
    }
    const end = token.range().end.index
    edits.push({ startPos: end, endPos: end, insertedText: ',' })
  }

  const text = additions.join(`,${eol}${propertyIndent}`)
  const lineContent = beforeClose.trimEnd()
  edits.push({
    startPos: closeLineStart + lineContent.length,
    endPos: closePos,
    insertedText: `${lineContent ? eol : ''}${propertyIndent}${text},${eol}${closeIndent}`,
  })
  return true
}

/**
 * Transform tsup config code to tsdown config code.
 * This function applies all migration rules and returns the transformed code
 * along with any warnings for unsupported options.
 */
export function transformTsupConfig(
  code: string,
  filename: string,
): TransformResult {
  const warnings: string[] = []
  const edits: Edit[] = []

  // Determine language based on file extension
  const lang = filename.endsWith('.tsx')
    ? Lang.Tsx
    : RE_TS.test(filename)
      ? Lang.TypeScript
      : Lang.JavaScript
  let ast = parse(lang, code)
  let root = ast.root()

  // Helper: Find property pair by name using relational rule
  const findPropertyPair = (propName: string): SgNode | null => {
    return root.find({
      rule: {
        kind: 'pair',
        has: {
          field: 'key',
          kind: 'property_identifier',
          regex: `^${propName}$`,
        },
      },
    })
  }

  // 1. Collect warnings for unsupported options
  for (const [optionName, message] of Object.entries(WARNING_MESSAGES)) {
    if (findPropertyPair(optionName)) {
      warnings.push(message)
    }
  }

  // 2. Transform unplugin-*/esbuild imports to unplugin-*/rolldown
  // Using relational rule: find string nodes inside import statements
  const importStrings = root.findAll({
    rule: {
      kind: 'string',
      inside: {
        kind: 'import_statement',
      },
      has: {
        kind: 'string_fragment',
        regex: 'unplugin-.*/esbuild',
      },
    },
  })
  for (const node of importStrings) {
    const text = node.text()
    edits.push(node.replace(text.replace('/esbuild', '/rolldown')))
  }

  // Helper: Find property identifiers (keys only) by name using relational rules
  const findPropertyIdentifiers = (propName: string): SgNode[] => {
    return root.findAll({
      rule: {
        any: [
          {
            kind: 'property_identifier',
            regex: `^${propName}$`,
            inside: {
              kind: 'pair',
              field: 'key',
            },
          },
          {
            kind: 'property_identifier',
            regex: `^${propName}$`,
            inside: {
              kind: 'method_definition',
            },
          },
        ],
      },
    })
  }

  // 3. Rename properties using AST - only replace the key identifier
  for (const [oldName, newName] of Object.entries(PROPERTY_RENAMES)) {
    for (const propIdentifier of findPropertyIdentifiers(oldName)) {
      edits.push(propIdentifier.replace(newName))
    }
  }

  // tsdown passes `es` instead of `esm` as the format to `outExtensions`
  const esmFormats = root.findAll({
    rule: {
      kind: 'string_fragment',
      regex: '^esm$',
      inside: {
        kind: 'string',
        inside: {
          any: [{ kind: 'binary_expression' }, { kind: 'switch_case' }],
          inside: {
            stopBy: 'end',
            any: [
              {
                kind: 'pair',
                has: { field: 'key', regex: '^outExtension$' },
              },
              {
                kind: 'method_definition',
                has: { field: 'name', regex: '^outExtension$' },
              },
            ],
          },
        },
      },
    },
  })
  for (const node of esmFormats) {
    edits.push(node.replace('es'))
  }

  // 4. Transform bundle: true -> remove the entire pair
  const bundleTruePairs = root.findAll({
    rule: {
      kind: 'pair',
      all: [
        {
          has: {
            field: 'key',
            kind: 'property_identifier',
            regex: '^bundle$',
          },
        },
        {
          has: {
            field: 'value',
            kind: 'true',
          },
        },
      ],
    },
  })
  for (const node of bundleTruePairs) {
    removeProperty(node, code, edits)
  }

  // cjsInterop is the default behavior in tsdown
  const cjsInteropPair = findPropertyPair('cjsInterop')
  if (cjsInteropPair) {
    removeProperty(cjsInteropPair, code, edits)
  }

  // 5. Transform bundle: false -> unbundle: true
  const bundleFalsePairs = root.findAll({
    rule: {
      kind: 'pair',
      all: [
        {
          has: {
            field: 'key',
            kind: 'property_identifier',
            regex: '^bundle$',
          },
        },
        {
          has: {
            field: 'value',
            kind: 'false',
          },
        },
      ],
    },
  })
  for (const node of bundleFalsePairs) {
    edits.push(node.replace('unbundle: true'))
  }

  const configIds = new Set(getConfigObjects(root).map((node) => node?.id()))
  for (const list of root.findAll({ rule: { kind: 'array' } })) {
    const [pair, object, ...parents] = list.ancestors()
    if (!RE_CLEAN_KEY.test(pair?.field('key')?.text() ?? '')) continue
    if (!object || parents.some((node) => node.is('pair'))) continue
    const properties = object.namedChildren()
    const keys = properties.map((p) => p.field('key') ?? p.field('name') ?? p)
    const key = keys.find((node) => RE_BUILD_KEY.test(node.text()))
    if (!key && !configIds.has(object.id())) continue
    const tokens = list.children().slice(1, -1)
    const items = tokens.filter((node) => !node.is('comment'))
    // A comma in an item position makes a sparse list ineligible.
    const clean = items.every((item, i) => i % 2 || RE_CLEAN.test(item.text()))
    if (!clean) warnings.push(cleanListWarning(list.text()))
    edits.push(list.replace(String(clean)))
  }

  // 6. Transform removeNodeProtocol: true -> nodeProtocol: 'strip'
  const removeNodeProtocolPairs = root.findAll({
    rule: {
      kind: 'pair',
      all: [
        {
          has: {
            field: 'key',
            kind: 'property_identifier',
            regex: '^removeNodeProtocol$',
          },
        },
        {
          has: {
            field: 'value',
            kind: 'true',
          },
        },
      ],
    },
  })
  for (const node of removeNodeProtocolPairs) {
    edits.push(node.replace("nodeProtocol: 'strip'"))
  }

  // 7. Transform injectStyle: true -> css: { inject: true }
  const injectStyleTruePairs = root.findAll({
    rule: {
      kind: 'pair',
      all: [
        {
          has: {
            field: 'key',
            kind: 'property_identifier',
            regex: '^injectStyle$',
          },
        },
        {
          has: {
            field: 'value',
            kind: 'true',
          },
        },
      ],
    },
  })
  for (const node of injectStyleTruePairs) {
    edits.push(node.replace('css: { inject: true }'))
  }

  // 7.1. Transform injectStyle: false -> remove
  const injectStyleFalsePairs = root.findAll({
    rule: {
      kind: 'pair',
      all: [
        {
          has: {
            field: 'key',
            kind: 'property_identifier',
            regex: '^injectStyle$',
          },
        },
        {
          has: {
            field: 'value',
            kind: 'false',
          },
        },
      ],
    },
  })
  for (const node of injectStyleFalsePairs) {
    removeProperty(node, code, edits)
  }

  // 8. Transform tsup/TSUP identifiers
  const tsupIdentifiers = root.findAll({
    rule: {
      kind: 'identifier',
      regex: '^tsup$',
    },
  })
  for (const node of tsupIdentifiers) {
    edits.push(node.replace('tsdown'))
  }

  const tsupUpperIdentifiers = root.findAll({
    rule: {
      kind: 'identifier',
      regex: '^TSUP$',
    },
  })
  for (const node of tsupUpperIdentifiers) {
    edits.push(node.replace('TSDOWN'))
  }

  // 8. Transform 'tsup' string literals in imports
  const tsupImportStrings = root.findAll({
    rule: {
      kind: 'string',
      inside: {
        kind: 'import_statement',
      },
      has: {
        kind: 'string_fragment',
        regex: 'tsup',
      },
    },
  })
  for (const node of tsupImportStrings) {
    const text = node.text()
    edits.push(node.replace(text.replace('tsup', 'tsdown')))

    if (lang === Lang.JavaScript || text.slice(1, -1) !== 'tsup') continue

    // `Options` needs a `type` modifier: Node.js keeps imports without it when
    // it strips types, and tsdown has no such export at runtime.
    const statement = node.parent()!
    if (statement.children().some((child) => child.is('type'))) continue

    const specifiers = statement.findAll({ rule: { kind: 'import_specifier' } })
    for (const specifier of specifiers) {
      const name = specifier.field('name')
      if (name?.text() !== 'Options' || specifier.child(0)?.is('type')) continue

      edits.push(name.replace('type Options'))
    }
  }

  // Apply all AST-based edits
  code = root.commitEdits(edits)

  // Apply dependency and default-value migrations to each exported config object.
  ast = parse(lang, code)
  root = ast.root()
  const configEdits: Edit[] = []
  let incomplete = false
  for (const object of getConfigObjects(root)) {
    if (!object || !migrateConfigObject(object, code, configEdits, lang)) {
      incomplete = true
    }
  }
  if (incomplete) {
    warnings.push(
      "Part of the config could not be converted automatically. Check that every config object sets the tsup defaults, including `fixedExtension: false` to keep tsup's file names, that `external` and `noExternal` are moved into `deps`, and that patterns in a `clean` list start with the output folder. See https://tsdown.dev/guide/migrate-from-tsup#default-values",
    )
  }

  return { code: root.commitEdits(configEdits), warnings }
}

const TSUP_FILES = [
  'tsup.config.ts',
  'tsup.config.cts',
  'tsup.config.mts',
  'tsup.config.js',
  'tsup.config.cjs',
  'tsup.config.mjs',
  'tsup.config.json',
]
export async function migrateTsupConfig(dryRun?: boolean): Promise<boolean> {
  let found = false

  for (const file of TSUP_FILES) {
    if (!existsSync(file)) continue
    consola.info(`Found \`${file}\``)
    found = true

    const tsupConfigRaw = await readFile(file, 'utf8')
    const { code: tsupConfig, warnings } = transformTsupConfig(
      tsupConfigRaw,
      file,
    )

    if (RE_CLEAN_LIST.test(tsupConfig)) warnings.push(cleanListWarning())
    // Output warnings
    for (const warning of warnings) {
      consola.warn(warning)
    }

    const renamed = file.replaceAll('tsup', 'tsdown')
    if (dryRun) {
      consola.info(`[dry-run] ${file} -> ${renamed}:`)
      const diff = createTwoFilesPatch(file, renamed, tsupConfigRaw, tsupConfig)
      outputDiff(diff)
    } else {
      await writeFile(renamed, tsupConfig, 'utf8')
      await unlink(file)
      consola.success(`Migrated \`${file}\` to \`${renamed}\``)
    }
  }

  if (!found) {
    consola.warn('No tsup config found')
  }

  return found
}
