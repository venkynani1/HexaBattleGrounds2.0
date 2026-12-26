import { spawn } from 'node:child_process';

// The API on port 3000 and the pages, with live reload, on port 5173.
const run = (args) => spawn('npx', args, { stdio: 'inherit', shell: process.platform === 'win32' });
const children = [run(['tsx', 'watch', 'src/server/index.ts']), run(['vite'])];
const stop = () => { for (const c of children) c.kill(); };
for (const c of children) c.on('exit', stop);
process.on('SIGINT', stop);
