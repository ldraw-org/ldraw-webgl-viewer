import { resolve } from 'node:path';
import { defineConfig } from 'vite';

// Uses the source next to it. In a project of your own, `npm install ldraw-viewer` takes the place of this file.
const source = resolve(import.meta.dirname, '../src');
export default defineConfig({
    resolve: { alias: { 'ldraw-viewer/element': `${source}/element.ts`, 'ldraw-viewer': `${source}/index.ts` } },
    server: { port: 5195, fs: { allow: [resolve(source, '..')] } },
});
