import {rollup} from "rollup";
import {dts} from "rollup-plugin-dts";
for (const suffix of ["js","d.ts"]) {
  const bundle = await rollup({input: "build/ts/engine."+suffix, plugins: suffix==="js"?[]:[dts()],
    onwarn(msg,warn){if(msg.code==="UNRESOLVED_IMPORT")throw Error(msg.message);warn(msg)}});
  await bundle.write({file:"dist/index."+suffix,format:"es"});
  await bundle.close();
}
