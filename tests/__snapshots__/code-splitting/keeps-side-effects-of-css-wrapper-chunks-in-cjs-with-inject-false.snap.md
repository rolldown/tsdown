## a.cjs

```cjs
Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
require("./shared-CQyHWnpV.cjs");
// a.ts
const a = 1;
exports.a = a;

```

## b.cjs

```cjs
Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
require("./shared-CQyHWnpV.cjs");
// b.ts
const b = 2;
exports.b = b;

```

## c.cjs

```cjs
Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
require("./register-C9of2vfi.cjs");
// c.ts
const c = 3;
exports.c = c;

```

## register-C9of2vfi.cjs

```cjs
// register.ts
globalThis.registered = true;

```

## shared-CQyHWnpV.cjs

```cjs
require("polyfill");
require("./register-C9of2vfi.cjs");

```

## style.css

```css
.shared {
  color: red;
}

```
