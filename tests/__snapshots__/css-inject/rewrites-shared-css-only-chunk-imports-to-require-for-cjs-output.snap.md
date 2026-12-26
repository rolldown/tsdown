## async-a-109496ee.cjs

```cjs
require("./async-a-109496ee.css");
Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
require("./shared-385c37a5.css");
// async-a.ts
const a = 1;
exports.a = a;

```

## async-a-109496ee.css

```css
.a {
  color: #00f;
}

```

## async-b-716dffc5.cjs

```cjs
Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
require("./shared-385c37a5.css");
// async-b.ts
const b = 2;
exports.b = b;

```

## index.cjs

```cjs
Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
// index.ts
const loadA = () => Promise.resolve().then(() => require("./async-a-109496ee.cjs"));
const loadB = () => Promise.resolve().then(() => require("./async-b-716dffc5.cjs"));
exports.loadA = loadA;
exports.loadB = loadB;

```

## shared-385c37a5.css

```css
.shared {
  color: red;
}

```
