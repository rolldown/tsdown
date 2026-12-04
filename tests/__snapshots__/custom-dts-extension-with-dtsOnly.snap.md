## foo-ab370683.d.ts

```ts
declare const foo: string;
export { foo as t };
```

## index.d.ts

```ts
import { t as foo } from "./foo-ab370683.js";
export { foo };
```

## other.d.ts

```ts
import { t as foo } from "./foo-ab370683.js";
export { foo };
```
