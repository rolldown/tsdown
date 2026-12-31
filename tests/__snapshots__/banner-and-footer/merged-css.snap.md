## async-19fb2819.cjs

```cjs
/* js banner */
Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
// async.ts
const a = 1;
exports.a = a;

/* js footer */
```

## async-19fb2819.mjs

```mjs
/* js banner */
// async.ts
const a = 1;
export { a };

/* js footer */
```

## index.cjs

```cjs
/* js banner */
Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
// index.ts
const load = () => Promise.resolve().then(() => require("./async-19fb2819.cjs"));
exports.load = load;

/* js footer */
```

## index.d.cts

```cts
declare namespace async_d_exports {
  export { a };
}
declare const a = 1;
export declare const load: () => Promise<typeof async_d_exports>;
export {};
```

## index.d.mts

```mts
declare namespace async_d_exports {
  export { a };
}
declare const a = 1;
export declare const load: () => Promise<typeof async_d_exports>;
export {};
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
.a {
  color: red;
}
.b {
  color: red;
}
/* css footer */

```
