import type { ModelSource } from './viewer';

/** What /webgl/{part,omr}/{id} returns: file name -> data URL, including ldconfig.ldr. */
export type Payload = Record<string, string>;

/** Model source for a payload, looking up anything it lacks through `resolveFile`. */
export async function payloadSource(
    payload: Payload,
    main: string,
    resolveFile: (name: string) => string[] = () => [],
): Promise<ModelSource> {
    const ldconfig = payload['ldconfig.ldr'];
    if (!ldconfig) {
        throw new Error('The payload has no ldconfig.ldr');
    }
    const byName = new Map(Object.entries(payload).map(([name, url]) => [name.toLowerCase(), url]));
    return {
        main,
        ldconfig: await (await fetch(ldconfig)).text(),
        resolveFile: (name) => {
            const url = byName.get(name.toLowerCase());
            return url ? [url] : resolveFile(name);
        },
        resolveTexture: (name) => byName.get(name.toLowerCase()) ?? null,
    };
}
