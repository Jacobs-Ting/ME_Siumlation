// Copies the single-file build to ./ME-Studio.html (double-click to run, no server needed).
import { copyFileSync, statSync } from 'node:fs';
copyFileSync(new URL('../dist-standalone/index.html', import.meta.url), new URL('../ME-Studio.html', import.meta.url));
console.log(`ME-Studio.html written (${(statSync(new URL('../ME-Studio.html', import.meta.url)).size / 1e6).toFixed(2)} MB)`);
