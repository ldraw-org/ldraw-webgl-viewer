export interface LDrawColor {
    code: number;
    name: string;
    /** 0xRRGGBB */
    value: number;
    /** 0xRRGGBB */
    edge: number;
    /** 0-255 */
    alpha: number;
    luminance: number;
    /** CHROME, PEARLESCENT, RUBBER, MATTE_METALLIC, METAL or "MATERIAL ..." */
    finish: string | null;
    /** The heading it is under in LDConfig.ldr: `Solid` for `0 // LDraw Solid Colours`. Empty without one. */
    group: string;
}

export type ColorTable = Map<number, LDrawColor>;

/** Parse the !COLOUR lines of LDConfig.ldr. */
export function parseColors(ldconfig: string): ColorTable {
    const colors: ColorTable = new Map();
    let group = '';
    for (const line of ldconfig.split(/\r\n|\r|\n/)) {
        const heading = /^\s*0\s+\/\/\s+LDraw\s+(.+?)\s+Colours\s*$/i.exec(line);
        if (heading) {
            group = heading[1];
        }
        const head = /^\s*0\s+!COLOUR\s+(\S+)\s+(.*)$/i.exec(line);
        if (!head) {
            continue;
        }
        const rest = head[2];
        const field = (key: string) => new RegExp(`\\b${key}\\s+(\\S+)`, 'i').exec(rest)?.[1];
        const hex = (value = '#7F7F7F') => parseInt(value.replace(/^(#|0x)/i, ''), 16);
        const code = parseInt(field('CODE') ?? '', 10);
        if (Number.isNaN(code)) {
            continue;
        }
        // MATERIAL has its own VALUE/ALPHA fields, but the colour's own always come first
        const finish = /\b(CHROME|PEARLESCENT|RUBBER|MATTE_METALLIC|METAL|MATERIAL\s.*)$/i.exec(rest);
        const own = finish ? rest.slice(0, finish.index) : rest;
        const number = (key: string, fallback: number) => {
            const match = new RegExp(`\\b${key}\\s+(\\d+)`, 'i').exec(own);
            return match ? parseInt(match[1], 10) : fallback;
        };
        colors.set(code, {
            code,
            name: head[1],
            value: hex(field('VALUE')),
            edge: hex(field('EDGE')),
            alpha: number('ALPHA', 255),
            luminance: number('LUMINANCE', 0),
            finish: finish ? finish[1].trim() : null,
            group,
        });
    }
    return colors;
}

/** Look up a colour code, including direct colours (0x2RRGGBB opaque, 0x3RRGGBB transparent). */
export function lookupColor(colors: ColorTable, code: number): LDrawColor {
    const known = colors.get(code);
    if (known) {
        return known;
    }
    const direct = code >= 0x2000000 && code <= 0x3FFFFFF;
    return {
        code,
        name: direct ? 'Direct colour' : 'Unknown colour',
        value: direct ? code & 0xFFFFFF : 0x7F7F7F,
        edge: 0x333333,
        alpha: code >= 0x3000000 && direct ? 128 : 255,
        luminance: 0,
        finish: null,
        group: '',
    };
}
