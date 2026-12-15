import { RequireCJS } from 'rolldown-plugin-require-cjs'
import ApiSnapshot from 'tsnapi/rolldown'
import AST from 'unplugin-ast/rolldown'
import { RemoveNode } from 'unplugin-ast/transformers'
import { utils } from 'unplugin-ast/yuku'
import { defineConfig } from './src/config.ts'

export default defineConfig([
  {
    entry: ['./src/{index,run,plugins,config,internal}.ts'],
    name: 'tsdown',
    deps: {
      onlyBundle: [
        'package-manager-detector',
        'pkg-types', // type-only
      ],
    },
    platform: 'node',
    failOnWarn: 'ci-only',
    define: {
      'import.meta.TSDOWN_PRODUCTION': 'true',
    },
    dts: true,
    unused: {
      level: 'error',
      ignore: [
        'typescript', // Yarn PnP
      ],
    },
    treeshake: {
      moduleSideEffects: false,
    },
    publint: 'ci-only',
    attw: {
      enabled: 'ci-only',
      profile: 'esm-only',
    },
    exports: {
      devExports: 'dev',
      customExports: {
        './client': './client.d.ts',
      },
      bin: true,
    },
    plugins: [
      RequireCJS(),
      ApiSnapshot(),
      AST({
        exclude: ['**/*.d.ts'],
        transformer: [
          RemoveNode(
            (node) =>
              utils.is.CallExpression(node) &&
              utils.is.Identifier(node.callee) &&
              node.callee.name === 'typeAssert',
          ),
        ],
      }),
    ],
  },
  {
    workspace: {
      include: ['packages/*'],
    },
    deps: { onlyBundle: [] },
    failOnWarn: 'ci-only',
    publint: 'ci-only',
    attw: {
      enabled: 'ci-only',
      profile: 'esm-only',
    },
    treeshake: {
      moduleSideEffects: false,
    },
    exports: {
      devExports: 'dev',
    },
  },
])
