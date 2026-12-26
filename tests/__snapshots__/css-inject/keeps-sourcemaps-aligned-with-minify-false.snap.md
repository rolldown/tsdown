## a.mjs

```mjs
import "./style.css";

// a.ts
function lib() {
	import("./style.css");
	throw new Error("lib");
}

export { lib };
//# sourceMappingURL=a.mjs.map
```

## a.mjs.map

```map
{"version":3,"file":"a.mjs","names":[],"sources":["../a.ts"],"sourcesContent":["import './shared.css'\nexport function lib() { import('./async.css'); throw new Error('lib') }"],"mappings":";;;AACA,QAAA,CAAgB,GAAA,CAAA,CAAA,CAAM;AAAE,CAAA,MAAA,CAAO,aAAA,CAAA;AAAgB,CAAA,KAAA,CAAM,GAAA,CAAI,KAAA,CAAM,CAAA,GAAA,CAAK,CAAA;AAAE"}
```

## b.mjs

```mjs
import "./style.css";

// b.ts
const b = 2;

export { b };
//# sourceMappingURL=b.mjs.map
```

## b.mjs.map

```map
{"version":3,"file":"b.mjs","names":[],"sources":["../b.ts"],"sourcesContent":["import './shared.css'\nexport const b = 2"],"mappings":";;;AACA,KAAA,CAAa,CAAA,CAAA,CAAA,CAAI,CAAA"}
```

## c.mjs

```mjs
import './style.css';
/* empty css                 */

// c.ts
function lib() {
	Promise.resolve({           });
	throw new Error("lib");
}

export { lib };
//# sourceMappingURL=c.mjs.map
```

## c.mjs.map

```map
{"version":3,"file":"c.mjs","names":[],"sources":["../c.ts"],"sourcesContent":["import './c.css'\nimport './shared.css'\nexport function lib() { import('./async.css'); throw new Error('lib') }"],"mappings":";;;;AAEA,SAAgB,MAAM;CAAE,OAAO;CAAgB,MAAM,IAAI,MAAM,KAAK;AAAE"}
```

## style.css

```css
.shared {
  color: red;
}
.c {
  color: #00f;
}
.async {
  color: green;
}

```
