## a.cjs

```cjs
Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
require("./shared-385c37a5.cjs");
// a.ts
const a = 1;
exports.a = a;

```

## b.cjs

```cjs
Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
require("./shared-385c37a5.cjs");
// b.ts
const b = 2;
exports.b = b;

```

## c.cjs

```cjs
Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
require("./register-f135ff53.cjs");
// c.ts
const c = 3;
exports.c = c;

```

## register-f135ff53.cjs

```cjs
// register.ts
globalThis.registered = true;

```

## shared-385c37a5.cjs

```cjs
require("./style.css");
require("polyfill");
require("./register-f135ff53.cjs");

```

## style.css

```css
.shared {
  color: red;
}

```
