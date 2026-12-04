## async-a-EJSW7nsR.cjs

```cjs
require("./async-a-EJSW7nsR.css");
require("./shared-OFw3pe1o.css");
// async-a.ts
const a = 1;
exports.a = a;

```

## async-a-EJSW7nsR.css

```css
.a {
  color: #00f;
}

```

## async-b-cW3_xbLa.cjs

```cjs
require("./shared-OFw3pe1o.css");
// async-b.ts
const b = 2;
exports.b = b;

```

## index.cjs

```cjs
Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
// index.ts
const loadA = () => Promise.resolve().then(() => require("./async-a-EJSW7nsR.cjs"));
const loadB = () => Promise.resolve().then(() => require("./async-b-cW3_xbLa.cjs"));
exports.loadA = loadA;
exports.loadB = loadB;

```

## shared-OFw3pe1o.css

```css
.shared {
  color: red;
}

```
