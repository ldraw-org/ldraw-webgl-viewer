import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Plugin } from 'vite';

interface Reply { status: number; body: Buffer }

/**
 * Serves /library/... from library.ldraw.org, asking for each file once. The site allows 60
 * file requests a minute and a refused one would look like a missing part, so requests go
 * out one at a time and wait when told to.
 */
export function libraryCache(dir: string): Plugin {
    const pending = new Map<string, Promise<Reply>>();
    let queue: Promise<unknown> = Promise.resolve();

    async function download(path: string, warn: (message: string) => void): Promise<Reply> {
        for (;;) {
            const response = await fetch('https://library.ldraw.org/library' + encodeURI(path));
            if (response.status === 429) {
                const seconds = Number(response.headers.get('retry-after')) || 10;
                warn(`library.ldraw.org: rate limited, waiting ${seconds} s`);
                await sleep((seconds + 1) * 1000);
                continue;
            }
            const body = response.ok ? Buffer.from(await response.arrayBuffer()) : Buffer.alloc(0);
            if (response.ok || response.status === 404) {
                const file = resolve(dir, '.' + path);
                await mkdir(dirname(file), { recursive: true });
                await writeFile(file, body); // Empty: known not to exist
            }
            return { status: response.status, body };
        }
    }

    return {
        name: 'library-cache',
        configureServer(server) {
            const warn = (message: string) => server.config.logger.warn(message);
            server.middlewares.use('/library', async (request, response) => {
                const path = decodeURIComponent((request.url ?? '').split('?')[0]);
                if (!/^\/(official|unofficial)\/[\w\-./ ]+$/.test(path) || path.includes('..')) {
                    response.writeHead(404).end();
                    return;
                }
                const cached = await readFile(resolve(dir, '.' + path)).catch(() => null);
                if (cached) {
                    response.writeHead(cached.length > 0 ? 200 : 404).end(cached);
                    return;
                }
                let reply = pending.get(path);
                if (!reply) {
                    reply = queue.then(() => download(path, warn));
                    queue = reply.catch(() => {});
                    pending.set(path, reply);
                    queue.then(() => pending.delete(path));
                }
                try {
                    const { status, body } = await reply;
                    response.writeHead(status).end(body);
                } catch (error) {
                    warn(`library.ldraw.org: ${error}`);
                    response.writeHead(502).end();
                }
            });
        },
    };
}
