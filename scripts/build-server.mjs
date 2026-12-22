import { cp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { brotliCompress, constants, gzip } from 'node:zlib';
import { build } from 'esbuild';

await rm('dist/server', { recursive: true, force: true });
await build({
  entryPoints: ['src/server/index.ts', 'src/server/vercel.ts'],
  outdir: 'dist/server',
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  // Installed packages stay in node_modules. Only our own code is bundled.
  packages: 'external',
  sourcemap: true,
});
await cp('src/server/db/migrations', 'dist/server/db/migrations', { recursive: true });

// Vercel compresses files itself.
if (process.env.VERCEL) process.exit(0);

// Compress once here, and not on every request. The QR decoder shrinks from 959 KB to about 350 KB, on each of 100 phones.
const brotli = promisify(brotliCompress);
const zip = promisify(gzip);
for (const entry of await readdir('dist/web', { recursive: true, withFileTypes: true })) {
  if (!entry.isFile() || !/\.(js|css|html|svg|wasm|webmanifest)$/.test(entry.name)) continue;
  const path = join(entry.parentPath, entry.name);
  const bytes = await readFile(path);
  await writeFile(`${path}.br`, await brotli(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_SIZE_HINT]: bytes.length } }));
  await writeFile(`${path}.gz`, await zip(bytes, { level: 9 }));
}
console.log('Server built in dist/server');
