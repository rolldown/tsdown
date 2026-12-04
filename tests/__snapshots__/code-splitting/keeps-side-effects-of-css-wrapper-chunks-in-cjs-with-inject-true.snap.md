## a.cjs

```cjs
Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
require("./shared-OFw3pe1o.cjs");
// a.ts
const a = 1;
exports.a = a;

```

## b.cjs

```cjs
Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
require("./shared-OFw3pe1o.cjs");
// b.ts
const b = 2;
exports.b = b;

```

## c.cjs

```cjs
Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
require("./register-8TX_U2FF.cjs");
// c.ts
const c = 3;
exports.c = c;

```

## register-8TX_U2FF.cjs

```cjs
// register.ts
globalThis.registered = true;

```

## shared-OFw3pe1o.cjs

```cjs
require("./style.css");
require("polyfill");
require("./register-8TX_U2FF.cjs");

```

## style.css

```css
.shared {
  color: red;
}

```
