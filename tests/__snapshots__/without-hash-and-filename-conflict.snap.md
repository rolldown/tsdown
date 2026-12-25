## foo.mjs

```mjs
// utils/foo.ts
const foo$1 = (a) => {
	console.log("utils/foo:" + a);
};
// foo.ts
const foo = (a) => {
	console.log("foo:" + a);
};
export { foo, foo$1 };

```

## index.mjs

```mjs
export { foo, foo$1 as utilsFoo } from "./foo.mjs";

```

## run.mjs

```mjs
import { foo, foo$1 } from "./foo.mjs";
// run.ts
foo("hello world");
foo$1("hello world");
export {};

```
