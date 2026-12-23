import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync } from 'node:fs';

/*
 * Packs the committed source together with a finished build, so that it runs after one install. Only tracked files
 * and dist/ go in, which keeps .env, databases and floor plans out.
 */
if (!existsSync('dist/server/index.js') || !existsSync('dist/web/index.html')) throw new Error('Run "npm run build" first');
const out = 'release/office-shadows.zip';
mkdirSync('release', { recursive: true });
rmSync(out, { force: true });
execFileSync('git', ['archive', '--format=zip', '--prefix=office-shadows/', '-o', out, 'HEAD', '--', '.', ':!legacy/office-shadows-pilot.zip'], { stdio: 'inherit' });
execFileSync('python3', ['-c', `
import os, sys, zipfile
with zipfile.ZipFile(sys.argv[1], 'a', zipfile.ZIP_DEFLATED) as z:
    for root, _, names in os.walk('dist'):
        for n in sorted(names):
            p = os.path.join(root, n)
            z.write(p, 'office-shadows/' + p.replace(os.sep, '/'))
`, out], { stdio: 'inherit' });
console.log(`Wrote ${out}`);
