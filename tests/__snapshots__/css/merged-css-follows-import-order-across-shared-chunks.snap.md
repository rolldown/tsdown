## base-3ff4ffa9.mjs

```mjs
// base.ts
const buttonReset = "button-reset";
export { buttonReset };

```

## index.mjs

```mjs
import { buttonReset } from "./base-3ff4ffa9.mjs";
// index.ts
const navItem = buttonReset + " nav-item";
export { navItem };

```

## other.mjs

```mjs
export { buttonReset } from "./base-3ff4ffa9.mjs";

```

## style.css

```css
.button-reset {
  padding: 0;
}
.nav-item {
  padding: 12px;
}

```
