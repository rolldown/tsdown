import { oxfmtConfig } from '@sxzz/eslint-config/oxfmt'
import type { OxfmtConfig } from 'oxfmt'

const config: OxfmtConfig = {
  ...oxfmtConfig,
  ignorePatterns: [...oxfmtConfig.ignorePatterns, 'skills/**/*.md'],
}

export default config
