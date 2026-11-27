const fs = require('node:fs');
async function main() {
  const [, , appPath, ...models] = process.argv;
  if (!appPath || !models.length) throw new Error('Usage: node scripts/check-my-home.cjs index.html model.glb [...]');
  // Run only against trusted MY HOME source. Extract its GLB gate without starting the application.
  const app = fs.readFileSync(appPath, 'utf8');
  function capture(start, end) {
    const i = app.indexOf(start), j = app.indexOf(end, i + start.length);
    if (i < 0 || j < 0) throw new Error('Cannot locate GLB gate; verify current app structure.');
    return app.slice(i, j);
  }
  const limits = capture('const glbLimit=', 'const importedModels=');
  const extensions = capture('const allowedExtensions=', '\nfunction validCalibration');
  const gate = capture('async function glbData(', '\nfunction releaseImported');
  const check = new Function('record', limits+extensions+gate+'\nreturn glbData;')(
    x => x && typeof x === 'object' && !Array.isArray(x)
  );
  for (const model of models) {
    try {
      const data = await check(new Blob([fs.readFileSync(model)]));
      console.log(`PASS ${model} (${data.byteLength} bytes)`);
    } catch (e) {
      console.error(`FAIL ${model} ${e.message}`);
      process.exitCode = 1;
    }
  }
}
main().catch(e => {console.error(e.message); process.exitCode=1;});
