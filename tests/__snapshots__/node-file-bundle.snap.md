## assets/binding-5a52bd63.node

```node
fake-native-addon-binary-content
```

## index.mjs

```mjs
import { createRequire } from "node:module";
// index.ts
const native = (/* @__PURE__ */ (() => createRequire(import.meta.url))())("./assets/binding-5a52bd63.node");
export { native };

```
