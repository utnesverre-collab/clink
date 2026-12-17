import { build } from 'esbuild';
import fs from 'node:fs';
const out = 'web/dist'; fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(`${out}/ort`, { recursive: true });
await build({ entryPoints: { app: 'web/src/main.jsx', speech: 'web/src/speech.js' }, outdir: out, bundle: true, format: 'esm', target: 'es2022', minify: true, jsx: 'automatic', jsxImportSource: 'preact', loader: { '.css': 'css' }, external: ['node:*', 'onnxruntime-node', 'sharp'], logLevel: 'warning' });
for (const f of ['index.html', 'icon.svg', 'app.webmanifest']) fs.copyFileSync(`web/src/${f}`, `${out}/${f}`);
// Speech recognition runs on the device, so its engine is served from here, not from another site.
for (const f of fs.readdirSync('node_modules/onnxruntime-web/dist')) if (/^ort-wasm-simd-threaded(\.(asyncify|jsep))?\.(wasm|mjs)$/.test(f)) fs.copyFileSync(`node_modules/onnxruntime-web/dist/${f}`, `${out}/ort/${f}`);
fs.cpSync('models', `${out}/models`, { recursive: true });
console.log('Built', out);
