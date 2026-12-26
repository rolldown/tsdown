## foo.css

```css
.foo {
  color: red;
}

```

## index.cjs

```cjs
Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' });
require("./static.cjs");

// index.ts
const load = () => Promise.resolve().then(() => ({                    }));
const loadAll = () => Promise.all([Promise.resolve().then(() => ({                    })), Promise.resolve().then(() => ({                           }))]);

exports.load = load;
exports.loadAll = loadAll;
```

## nested/bar.css

```css
.bar {
  color: #00f;
}

```

## static.cjs

```cjs
;/* empty css                 */

```
