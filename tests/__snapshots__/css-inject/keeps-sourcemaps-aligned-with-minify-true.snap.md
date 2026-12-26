## a.mjs

```mjs
import"./style.css";function e(){throw import(`./style.css`),Error(`lib`)}export{e as lib};
//# sourceMappingURL=a.mjs.map
```

## a.mjs.map

```map
{"version":3,"file":"a.mjs","names":["lib"],"sources":["../a.ts"],"sourcesContent":["import './shared.css'\nexport function lib() { import('./async.css'); throw new Error('lib') }"],"mappings":"A,oBACA,SAAgBA,GAAM,CAAyB,MAAvB,OAAO,eAA0B,MAAM,KAAK,CAAE,C"}
```

## b.mjs

```mjs
import"./style.css";const e=2;export{e as b};
//# sourceMappingURL=b.mjs.map
```

## b.mjs.map

```map
{"version":3,"file":"b.mjs","names":["b"],"sources":["../b.ts"],"sourcesContent":["import './shared.css'\nexport const b = 2"],"mappings":"A,oBACA,MAAaA,EAAI,E"}
```

## c.mjs

```mjs
import"./style.css";/* empty css                */function e(){throw Promise.resolve({           }),Error(`lib`)}export{e as lib};
//# sourceMappingURL=c.mjs.map
```

## c.mjs.map

```map
{"version":3,"file":"c.mjs","names":["lib"],"sources":["../c.ts"],"sourcesContent":["import './c.css'\nimport './shared.css'\nexport function lib() { import('./async.css'); throw new Error('lib') }"],"mappings":"A,kDAEA,SAAgBA,GAAM,CAAyB,MAAvB,OAAO,wBAA0B,MAAM,KAAK,CAAE,C"}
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
