import { normalizeName, parseLDraw, type LDrawFile } from './parse';

export interface LibraryOptions {
    /** URLs to try, in order, for a file that is not embedded. Data URLs are fine. */
    resolveFile: (name: string) => string[];
    /** URL of a texture that is not embedded, or null if there is none. */
    resolveTexture: (name: string) => string | null;
}

/** Everything needed to draw one model: parsed files plus where its textures are. */
export class Library {
    readonly missing = new Set<string>();
    private readonly files = new Map<string, LDrawFile>();
    private readonly data = new Map<string, string>();
    private readonly pending = new Map<string, Promise<void>>();

    constructor(private readonly options: LibraryOptions) {}

    get(name: string): LDrawFile | undefined {
        return this.files.get(normalizeName(name));
    }

    texture(name: string): string | null {
        const key = normalizeName(name).replace(/^textures\//, ''); // Implied by the spec
        const url = this.data.get(key) ?? this.options.resolveTexture(key);
        // The library labels PNGs "data:img/png", which is not a valid image type
        return url?.replace(/^data:img\//, 'data:image/') ?? null;
    }

    /** Load a file and everything it refers to. Files that cannot be found end up in `missing`. */
    load(name: string): Promise<void> {
        const key = normalizeName(name);
        let promise = this.pending.get(key);
        if (!promise) {
            promise = this.fetchFile(name, key);
            this.pending.set(key, promise);
        }
        return promise;
    }

    /**
     * `seen` holds what this load has already started on. Those files are not waited for here:
     * the call that started them does that, so files that refer to each other cannot deadlock.
     */
    private async fetchFile(name: string, key: string, seen = new Set([key])): Promise<void> {
        if (!this.files.has(key) && !this.missing.has(key)) {
            // The payload is keyed by the name as given; only references are lower case
            const text = await this.fetchText(name, key);
            if (text === null) {
                this.missing.add(key);
                return;
            }
            this.add(text, name, key);
        }
        const next = this.references(key).filter((ref) => !seen.has(ref));
        next.forEach((ref) => seen.add(ref));
        await Promise.all(next.map((ref) => this.fetchFile(ref, ref, seen)));
    }

    private references(key: string): string[] {
        const refs = new Set<string>();
        for (const command of this.files.get(key)?.commands ?? []) {
            if (command.type === 1) {
                refs.add(normalizeName(command.file));
            }
        }
        return [...refs];
    }

    private add(text: string, name: string, key: string): void {
        const parsed = parseLDraw(text, name);
        for (const [dataName, url] of parsed.data) {
            this.data.set(dataName, url);
        }
        for (const file of parsed.files) {
            const fileKey = normalizeName(file.name);
            if (!this.files.has(fileKey)) {
                this.files.set(fileKey, file);
            }
        }
        // The requested name always refers to the first file, whatever that calls itself
        this.files.set(key, parsed.files[0] ?? { name, description: '', certified: false, commands: [] });
    }

    private async fetchText(name: string, key: string): Promise<string | null> {
        const urls = [...new Set([...this.options.resolveFile(name), ...this.options.resolveFile(key)])];
        for (const url of urls) {
            try {
                const response = await fetch(url);
                if (response.ok) {
                    return await response.text();
                }
            } catch {
                // Unreachable: try the next candidate
            }
        }
        return null;
    }
}
