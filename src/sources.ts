import type { LibraryOptions } from './ldraw/library';
import { normalizeName } from './ldraw/parse';
import { payloadSource, type Payload } from './payload';
import type { ModelSource } from './viewer';

/** Look files up in folders laid out like the LDraw library, with `parts` and `p` in them. The first folder that has a file is used. */
export function libraryFiles(...folders: string[]): LibraryOptions {
    const bases = folders.map((folder) => folder.replace(/\/+$/, ''));
    const encode = (name: string) => name.split('/').map(encodeURIComponent).join('/');
    return {
        resolveFile: (name) => {
            const key = normalizeName(name);
            const kinds = key.startsWith('s/') ? ['parts'] : /^(48|8)\//.test(key) ? ['p'] : ['parts', 'p'];
            return bases.flatMap((base) => kinds.map((kind) => `${base}/${kind}/${encode(key)}`));
        },
        resolveTexture: (name) => bases.length > 0 ? `${bases[0]}/parts/textures/${encode(normalizeName(name))}` : null,
    };
}

/** Model source for the text of an .ldr, .mpd or .dat file. `main` is its name, and tells whether it is a part. */
export function textSource(text: string, main: string, options: { ldconfig: string } & Partial<LibraryOptions>): ModelSource {
    const url = 'data:text/plain;charset=utf-8,' + encodeURIComponent(text);
    return {
        main,
        ldconfig: options.ldconfig,
        resolveFile: (name) => normalizeName(name) === normalizeName(main) ? [url] : options.resolveFile?.(name) ?? [],
        resolveTexture: options.resolveTexture ?? (() => null),
    };
}

export interface FetchOptions {
    /** Name of the model or part to show. Needed for a payload with several files; otherwise taken from the address. */
    main?: string;
    /** LDraw library folders for files that did not come along. */
    library?: string[];
    /** Address of LDConfig.ldr. Not needed for a payload, which has it, or if it is in the first library folder. */
    ldconfig?: string;
}

/** Fetch a model: the JSON from /webgl/part/{id} or /webgl/omr/{id}, or an .ldr, .mpd or .dat file. */
export async function fetchSource(url: string, { main, library = [], ldconfig }: FetchOptions = {}): Promise<ModelSource> {
    const files = libraryFiles(...library);
    const text = await fetchText(url);
    if (text.trimStart().startsWith('{')) {
        const payload = JSON.parse(text) as Payload;
        return payloadSource(payload, main ?? onlyModel(payload), files.resolveFile);
    }
    const colors = ldconfig ?? (library.length > 0 ? library[0].replace(/\/+$/, '') + '/LDConfig.ldr' : null);
    if (!colors) {
        throw new Error('An LDraw file needs the address of LDConfig.ldr, or of an LDraw library');
    }
    const name = main ?? decodeURIComponent(new URL(url, 'http://localhost').pathname.split('/').pop() || 'model.ldr');
    return textSource(text, name, { ...files, ldconfig: await fetchText(colors) });
}

function onlyModel(payload: Payload): string {
    const names = Object.keys(payload).filter((name) => !/(^ldconfig\.ldr|\.png)$/i.test(name));
    const model = names.length === 1 ? names[0] : names.find((name) => name.toLowerCase() === 'model.ldr');
    if (!model) {
        throw new Error('Say which file to show: main="3001.dat"');
    }
    return model;
}

async function fetchText(url: string): Promise<string> {
    const response = await fetch(url);
    if (!response.ok) {
        throw new Error(`Could not load ${url.slice(0, 200)} (HTTP ${response.status})`);
    }
    return response.text();
}
