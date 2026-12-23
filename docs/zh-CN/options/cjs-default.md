# CJS 默认导出

当 CommonJS (CJS) 入口模块仅有一个默认导出时，`tsdown` 会将其导出为 `module.exports`，因此 `require('your-module')` 会直接返回该默认导出。

> [!WARNING]
> `cjsDefault` 选项已弃用，请参阅[从 `cjsDefault` 迁移](#从-cjsdefault-迁移)。

## 工作原理

当显式入口模块**仅有一个默认导出**且输出格式为 CJS 时，`tsdown` 会自动将：

- `export default ...`
  转换为
  `module.exports = ...`（在生成的 JavaScript 文件中）。

对于 TypeScript 声明文件（`.d.ts`），则会将：

- `export default ...`
  转换为
  `export = ...`

这样可以确保使用 CommonJS 的 require 语法（`require('your-module')`）的用户能够直接获得默认导出，从而提升与相关工具和环境的兼容性。

> [!NOTE]
> 该行为仅适用于显式入口模块。在[非打包模式](./unbundle.md)下，作为非入口 chunk 输出的被导入模块仍会保留 `exports.default` 等具名 CJS 导出。CJS 已被视为旧版格式，仅处于维护模式，因此这一行为不会扩展到非入口 chunk。

如果每个源模块都需要被独立使用，请将它们全部配置为入口：

```ts
import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: ['src/**/*.ts'],
  root: 'src',
  format: 'cjs',
  unbundle: true,
})
```

## 示例

**源模块：**

```ts
// src/index.ts
export default function greet() {
  console.log('Hello, world!')
}
```

**生成的 CJS 输出：**

```js
// dist/index.cjs
function greet() {
  console.log('Hello, world!')
}
module.exports = greet
```

**生成的声明文件：**

```ts
// dist/index.d.cts
declare function greet(): void
export = greet
```

## 从 `cjsDefault` 迁移

- `cjsDefault: true`：直接移除，这是默认行为。
- `cjsDefault: false`：使用 Rolldown 的 `exports` 选项，并关闭声明文件中的 `export =`：

```ts
import { defineConfig } from 'tsdown'

export default defineConfig({
  format: 'cjs',
  outputOptions: { exports: 'named' },
  dts: { cjsDefault: false },
})
```

## 仅发布 ESM 的包

如果仅发布 ESM，可以使用 `module.exports` 作为导出名，指定 `require()` 的返回值。Node.js 20.19+ 和 22.12+ 支持此写法：

```ts
export default function greet() {
  console.log('Hello, world!')
}
export { greet as 'module.exports' }
```

请勿与 `cjs` 格式一起使用。在 CJS 产物中它只是普通属性，`require()` 会返回一个对象。
