import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';
import { libraryCache } from './scripts/library-cache';

const here = import.meta.dirname;

export default defineConfig(({ command, mode }) => ({
    // The playground is the dev site; builds and tests work on the library itself
    root: command === 'serve' && mode !== 'test' ? resolve(here, 'playground') : here,
    publicDir: command === 'serve' ? 'public' : false,
    appType: 'mpa', // A missing file must 404, not fall back to index.html
    server: {
        port: 5199,
        fs: { allow: [here] },
    },
    // Parts missing from a payload are looked up on the live library, as in production
    plugins: [libraryCache(resolve(here, '.reference/cache'))],
    build: mode === 'compat'
        ? {
            // Self-contained classic script that replaces the ldbi script stack
            outDir: 'dist/package',
            emptyOutDir: false,
            lib: {
                entry: resolve(here, 'src/compat.ts'),
                formats: ['iife'],
                name: 'LDrawViewerCompat',
                fileName: () => 'ldraw-viewer.compat.js',
            },
        }
        : mode === 'standalone'
        ? {
            outDir: 'dist/package',
            emptyOutDir: false,
            lib: { entry: resolve(here, 'src/standalone.ts'), formats: ['es'], fileName: 'standalone' },
        }
        : {
            outDir: 'dist/package',
            lib: { entry: { index: resolve(here, 'src/index.ts'), element: resolve(here, 'src/element.ts') }, formats: ['es'] },
            rollupOptions: { external: [/^three/] },
        },
    test: { include: ['test/**/*.test.ts'] },
}));
