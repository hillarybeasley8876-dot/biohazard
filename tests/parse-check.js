// Quick syntax check. Treats files as ES modules (so `import` is allowed)
// by compiling with the proper extension.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const root = path.resolve(__dirname, '..', 'src');
for (const f of ['player.js', 'zombie.js', '_smoke.js']) {
  try {
    // Strip the `import * as THREE from 'three'` line so vm can parse it
    // without needing an importmap. This validates the rest of the file.
    let src = fs.readFileSync(path.join(root, f), 'utf8');
    src = src.replace(/^\s*import\s*\*\s*as\s+\w+\s+from\s+['"][^'"]+['"]\s*;?/m, '// (import stripped)');
    new vm.Script(src, { filename: f });
    console.log(f + ': OK');
  } catch (e) {
    console.log(f + ' FAIL: ' + e.message);
  }
}
