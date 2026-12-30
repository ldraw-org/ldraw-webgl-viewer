import type { Mat, Vec3 } from './matrix';
import { parseTexmap, type Texmap } from './texmap';

interface Common {
    color: number;
    /** Set when the line is drawn with a texture. */
    texmap?: Texmap;
    /** Lines in only one branch of a !TEXMAP block. Absent: drawn either way. */
    only?: 'texture' | 'fallback';
}

export interface Reference extends Common {
    type: 1;
    matrix: Mat;
    file: string;
    invert: boolean;
    /** BFC: what is in the file may be culled, if the file agrees. */
    clip: boolean;
}
export interface Line extends Common { type: 2; points: [Vec3, Vec3] }
export interface Polygon extends Common {
    type: 3 | 4;
    points: Vec3[];
    ccw: boolean;
    /** BFC: this polygon may be culled, provided the file is certified. */
    clip: boolean;
}
/** points: the two ends, then the two control points. */
export interface ConditionalLine extends Common { type: 5; points: [Vec3, Vec3, Vec3, Vec3] }
export type Command = Reference | Line | Polygon | ConditionalLine;

export interface LDrawFile {
    name: string;
    description: string;
    certified: boolean;
    commands: Command[];
    /** How to show the part at first: its !PREVIEW line. */
    preview?: Preview;
}

export interface Preview { color: number; matrix: Mat }

export interface ParsedText {
    /** In file order; the first is the main file. */
    files: LDrawFile[];
    /** Embedded !DATA files as data URLs, by normalised name. */
    data: Map<string, string>;
}

/** A texmap in effect. They nest: END returns to the one before. */
interface OpenTexmap { texmap: Texmap; nextOnly: boolean; inFallback: boolean }

/** LDraw file names are case-insensitive and written with either slash. */
export function normalizeName(name: string): string {
    return name.trim().replace(/\\/g, '/').toLowerCase();
}

/** Parse a .ldr/.dat/.mpd. `name` is used for content that has no "0 FILE" line. */
export function parseLDraw(text: string, name: string): ParsedText {
    const files: LDrawFile[] = [];
    const data = new Map<string, string>();
    let file: LDrawFile | null = null;
    let dataName: string | null = null;
    let base64 = '';

    // Per-file state
    let ccw = true, clip = true, invertNext = false, decided = false;
    let texmaps: OpenTexmap[] = [], invalid = 0;

    const begin = (fileName: string) => {
        file = { name: fileName, description: '', certified: false, commands: [] };
        files.push(file);
        ccw = clip = true;
        invertNext = decided = false;
        texmaps = [];
        invalid = 0;
    };
    const endData = () => {
        if (dataName !== null) {
            data.set(dataName, `data:image/png;base64,${base64}`);
            dataName = null;
        }
    };

    const geometry = (line: string, textureOnly: boolean) => {
        const words = line.split(/\s+/);
        const type = Number(words[0]);
        const count = [0, 12, 6, 9, 12, 12][type];
        if (!count) {
            return;
        }
        const n = words.slice(2, 2 + count).map(Number);
        const color = Number(words[1]); // Number() also reads 0x2RRGGBB
        if (n.length < count || n.some(Number.isNaN) || Number.isNaN(color)) {
            return;
        }
        const target = file ?? (begin(name), file!);
        const common: Common = { color };
        const open = texmaps.at(-1);
        if (texmaps.some(({ inFallback }) => inFallback)) {
            common.only = 'fallback';
        } else if (open) {
            common.texmap = open.texmap;
            if (textureOnly) {
                common.only = 'texture';
            }
        }
        if (type === 1) {
            target.commands.push({ ...common, type, matrix: n, file: words.slice(14).join(' '), invert: invertNext, clip });
        } else {
            const points: Vec3[] = [];
            for (let i = 0; i < count; i += 3) {
                points.push([n[i], n[i + 1], n[i + 2]]);
            }
            target.commands.push((type === 3 || type === 4
                ? { ...common, type, points, ccw, clip }
                : { ...common, type, points }) as Command);
        }
        invertNext = false;
        if (open?.nextOnly) {
            texmaps.pop();
        }
    };

    for (const raw of text.split(/\r\n|\r|\n/)) {
        const line = raw.trim();
        if (line === '') {
            continue;
        }
        const continuation = /^0\s+!:\s*(.*)$/.exec(line);
        if (dataName !== null) {
            if (continuation) {
                base64 += continuation[1].replace(/\s+/g, '');
                continue;
            }
            endData();
        }
        if (continuation) {
            // Only meaningful to renderers with texmap support, and only inside a block
            if (texmaps.length > 0 && !texmaps.some(({ inFallback }) => inFallback)) {
                geometry(continuation[1], true);
            }
            continue;
        }
        if (line[0] !== '0') {
            geometry(line, false);
            continue;
        }

        if (texmaps.at(-1)?.nextOnly) {
            texmaps.pop(); // NEXT only counts directly before a geometry line
        }
        const meta = line.replace(/^0\s*/, '');
        const [key = '', ...args] = meta.split(/\s+/);
        switch (key.toUpperCase()) {
            case 'FILE':
                begin(meta.slice(4).trim());
                continue;
            case 'NOFILE':
                file = null;
                continue;
            case '!DATA':
                // An older draft wrote "0 FILE name.png", "0 !DATA START" ... "0 !DATA END"
                if (/^END$/i.test(args.join(' '))) {
                    continue;
                }
                dataName = /^START$/i.test(args.join(' '))
                    ? normalizeName((file as LDrawFile | null)?.name ?? name)
                    : normalizeName(meta.slice(5));
                base64 = '';
                continue;
        }
        if (!file) {
            begin(name);
        }
        const current: LDrawFile = file!;
        switch (key.toUpperCase()) {
            case 'BFC':
                for (const word of args.map((arg) => arg.toUpperCase())) {
                    if (word === 'CERTIFY') {
                        current.certified = decided = true;
                    } else if (word === 'NOCERTIFY') {
                        current.certified = false;
                        decided = true;
                    } else if (word === 'CW' || word === 'CCW') {
                        ccw = word === 'CCW';
                    } else if (word === 'CLIP' || word === 'NOCLIP') {
                        clip = word === 'CLIP';
                    } else if (word === 'INVERTNEXT') {
                        invertNext = true;
                    }
                }
                // Any BFC statement other than NOCERTIFY as the first one implies certification
                if (!decided) {
                    current.certified = decided = true;
                }
                break;
            case '!TEXMAP': {
                const action = args[0]?.toUpperCase();
                if (action === 'START' || action === 'NEXT') {
                    const texmap = parseTexmap(meta.replace(/^\S+\s+\S+/, ''));
                    if (texmap) {
                        texmaps.push({ texmap, nextOnly: action === 'NEXT', inFallback: false });
                    } else if (action === 'START') {
                        invalid++;
                    }
                } else if (invalid > 0) {
                    // Closes a START that could not be read: only its fallback is drawn
                    invalid -= action === 'END' ? 1 : 0;
                } else if (action === 'FALLBACK' && texmaps.length > 0) {
                    texmaps.at(-1)!.inFallback = true;
                } else if (action === 'END') {
                    texmaps.pop();
                }
                break;
            }
            case '!PREVIEW': {
                const [color, ...matrix] = args.map(Number);
                if (args.length === 13 && ![color, ...matrix].some(Number.isNaN)) {
                    current.preview = { color, matrix };
                }
                break;
            }
            case 'STEP':
                texmaps = [];
                invalid = 0;
                break;
            default:
                if (current.description === '' && current.commands.length === 0) {
                    current.description = meta;
                }
        }
    }
    endData();
    return { files, data };
}
