## a.mjs

```mjs
/* empty css       */
import "./my-setup.mjs";
// a.ts
const a = 1;
export { a };

```

## b.mjs

```mjs
/* empty css       */
// b.ts
const b = 2;
export { b };

```

## c.mjs

```mjs
import "./my-setup.mjs";
// c.ts
const c = 3;
export { c };

```

## my-setup.mjs

```mjs
// my-setup.ts
globalThis.setup = true;
export {};

```

## style.css

```css
.setup {
  color: red;
}

```
