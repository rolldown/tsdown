## index.cjs

```cjs
Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
// index.ts
const load = () => Promise.resolve().then(() => require("./style.css"));
exports.load = load;

```

## style.css

```css
body {
  color: red;
}

```
