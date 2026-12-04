## a.mjs

```mjs
import "./shared-385c37a5.mjs";
// a.ts
const a = 1;
export { a };

```

## b.mjs

```mjs
import "./shared-385c37a5.mjs";
// b.ts
const b = 2;
export { b };

```

## c.mjs

```mjs
import "./register-f135ff53.mjs";
// c.ts
const c = 3;
export { c };

```

## register-f135ff53.mjs

```mjs
// register.ts
globalThis.registered = true;
export {};

```

## shared-385c37a5.mjs

```mjs
import "./style.css";
import "polyfill";
import "./register-f135ff53.mjs";
export {};

```

## style.css

```css
.shared {
  color: red;
}

```
