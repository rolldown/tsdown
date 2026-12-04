/**
 * Internal APIs shared by tsdown's own packages (e.g. `@tsdown/css`,
 * `@tsdown/exe`) and integrations. Not covered by semver: anything here may
 * change in any release.
 * @module
 */
export { buildWithConfigs } from './build.ts'
export { resolveUserConfig } from './config/options.ts'
export {
  resolveWorkspace,
  type ResolveWorkspaceOptions,
  type WorkspaceConfigLoader,
} from './config/workspace.ts'
export {
  NODE_SEA_MIN_VERSION,
  NODE_SEA_MIN_VERSION_PARSED,
} from './features/exe.ts'
export { expandBaselineTarget } from './features/target.ts'
export { camelizeFlags } from './utils/flags.ts'
export { fsExists, fsRemove } from './utils/fs.ts'
export {
  createConcurrencyExecutor,
  importWithError,
  resolveComma,
  toArray,
  type ConcurrencyExecutor,
} from './utils/general.ts'
export type { Logger } from './utils/logger.ts'
export type { MarkPartial, Overwrite } from './utils/types.ts'
