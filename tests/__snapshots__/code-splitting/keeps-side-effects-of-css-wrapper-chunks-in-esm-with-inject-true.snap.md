## a.mjs

```mjs
import "./shared-OFw3pe1o.mjs";
// a.ts
const a = 1;
export { a };

```

## b.mjs

```mjs
import "./shared-OFw3pe1o.mjs";
// b.ts
const b = 2;
export { b };

```

## c.mjs

```mjs
import "./register-8TX_U2FF.mjs";
// c.ts
const c = 3;
export { c };

```

## register-8TX_U2FF.mjs

```mjs
// register.ts
globalThis.registered = true;
export {};

```

## shared-OFw3pe1o.mjs

```mjs
import "./style.css";
import "polyfill";
import "./register-8TX_U2FF.mjs";
export {};

```

## style.css

```css
.shared {
  color: red;
}

```
