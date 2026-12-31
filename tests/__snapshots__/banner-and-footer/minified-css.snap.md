## async-19fb2819.mjs

```mjs
/* js banner */
// async.ts
const a = 1;
export { a };

/* js footer */
```

## index.mjs

```mjs
/* js banner */
// index.ts
const load = () => import("./async-19fb2819.mjs");
export { load };

/* js footer */
```

## style.css

```css
/* css banner */
.a,.b{color:red}
/* css footer */

```
