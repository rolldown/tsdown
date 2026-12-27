import { styleText } from '../../../src/utils/style.ts'

// rename key but keep order
export function renameKey(
  obj: Record<string, any>,
  oldKey: string,
  newKey: string,
  newValue?: any,
): Record<string, any> {
  const newObj: Record<string, any> = {}
  for (const [key, value] of Object.entries(obj)) {
    if (key === oldKey) {
      newObj[newKey] = newValue || value
    } else {
      newObj[key] = value
    }
  }
  return newObj
}

export function outputDiff(text: string): void {
  for (const line of text.split('\n')) {
    const color =
      line[0] === '+'
        ? styleText.green
        : line[0] === '-'
          ? styleText.red
          : styleText.dim
    console.info(color(line))
  }
}

export const RE_CLEAN: RegExp = /^(['"])(?!!|\.\.)(?:(?!\1)[^\\])*\1$/
export const cleanListWarning = (list?: string): string =>
  `${list === undefined ? 'If `clean` can be a list here, check it before you build.' : `Replaced \`clean: ${list}\` with \`clean: false\`.`} tsup matches patterns in \`outDir\`. tsdown matches from \`cwd\`, which defaults to the project directory, so a list can delete source files. To use a list in tsdown, include the output folder in the patterns, for example \`['dist/**/*', '!dist/styles.css']\`.`
