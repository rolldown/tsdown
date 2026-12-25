## dir.d.mts

```mts
export declare const dir: string;
```

## dir.mjs

```mjs
import __tsdown_shims_path from "node:path";
import __tsdown_shims_url from "node:url";
const __TSDOWN_SHIM_FILENAME__ = /* @__PURE__ */ __tsdown_shims_url.fileURLToPath(import.meta.url);
// src/dir.ts
const dir = /* @__PURE__ */ __tsdown_shims_path.dirname(__TSDOWN_SHIM_FILENAME__);
export { dir };

```

## index.d.mts

```mts
import { dir } from "./dir.mjs";
export { dir };
```

## index.mjs

```mjs
import "node:path";
import "node:url";
import.meta.url;
export { dir } from "./dir.mjs";

```
