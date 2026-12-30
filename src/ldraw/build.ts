import { harlequinColors, isOpened, isPart, isSurface } from './harlequin';
import type { Library } from './library';
import { determinant, IDENTITY, multiply, type Mat, type Vec3 } from './matrix';
import { normalizeName, type Command, type LDrawFile } from './parse';
import type { Texmap } from './texmap';

/** A colour as seen from inside a part. Code 16 means "whatever the part is given". */
export interface ColorRef { code: number; edge: boolean }
export const MAIN_COLOR: ColorRef = { code: 16, edge: false };

export interface Faces {
    /** Part of the logo on a stud: too small to have its edges rounded. */
    fine: boolean;
    color: ColorRef;
    /** BFC certified: wound counter-clockwise seen from outside. */
    certified: boolean;
    /** Inside something transparent, whatever colour the part is given: visible from both sides. */
    seeThrough: boolean;
    texmap: Texmap | null;
    /** Triangles, 9 numbers each. */
    positions: number[];
    /** The same points where the texmap was declared, which is where it applies. Empty without one. */
    texturePositions: number[];
}

export interface Lines {
    /** Part of the logo on a stud: much closer together than other lines. */
    fine: boolean;
    color: ColorRef;
    /** Segments, 6 numbers each. */
    positions: number[];
    /** Conditional lines only: control points, 6 numbers per segment. */
    controls: number[];
}

/** Geometry that can be drawn many times with different matrices and colours. */
export interface Geometry { faces: Faces[]; edges: Lines[]; conditionals: Lines[] }

export interface Instance {
    /** Counts the parts in the order of the model, whatever the view: 0 is what the main file draws itself. */
    id: number;
    /** What it is drawn in: not its own in harlequin mode. */
    color: ColorRef;
    /** The colour the model gives it. */
    own: ColorRef;
    /** The file in the model that places it. */
    submodel: string;
    matrix: Mat;
}
export interface Batch { name: string; geometry: Geometry; instances: Instance[] }

export interface BuildOptions {
    color?: number;
    /** Give each line of a part, or each part of a model, a colour of its own. Another number gives other colours. */
    harlequin?: number;
    texmapFallback?: boolean;
    /** Put a logo on the studs (see studLogoFiles). */
    studLogos?: boolean;
    /** With a logo, also round the edge of the stud, as on real parts. */
    roundStuds?: boolean;
    /** Which colours are transparent. None if left out. */
    isTransparent?: (code: number) => boolean;
    /** Flattened parts to reuse and add to. Belongs to one library. */
    parts?: PartCache;
}

export type PartCache = Map<string, Geometry>;

/** The official studs with a raised logo all have a rounded edge. Without that, the logo goes on the plain stud. */
const STUD_LOGOS: Record<string, { rounded: string; logo: Mat }> = {
    'stud.dat': { rounded: 'stud-logo4.dat', logo: [0, -4, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1] },
    'stud2.dat': { rounded: 'stud2-logo4.dat', logo: [0, 0, 0, 0.62, 0, 0, 0, 0.62, 0, 0, 0, 0.62] },
};
const LOGO_FILE = 'logo4.dat';

/** The files that must be loaded to show logos on the studs in the library. */
export function studLogoFiles(library: Library, rounded: boolean): string[] {
    const used = Object.entries(STUD_LOGOS).filter(([plain]) => library.get(plain));
    return rounded ? used.map(([, stud]) => stud.rounded) : used.length > 0 ? [LOGO_FILE] : [];
}

const withLogo = new WeakMap<LDrawFile, LDrawFile>();
function addLogo(stud: LDrawFile, matrix: Mat): LDrawFile {
    let file = withLogo.get(stud);
    if (!file) {
        const logo: Command = { type: 1, color: 16, matrix, file: LOGO_FILE, invert: false, clip: true };
        withLogo.set(stud, file = { ...stud, commands: [...stud.commands, logo] });
    }
    return file;
}

export function resolveColor(code: number, parent: ColorRef): ColorRef {
    if (code === 16) {
        return parent;
    }
    return code === 24 ? { code: parent.code, edge: true } : { code, edge: false };
}

interface Context {
    matrix: Mat;
    color: ColorRef;
    cull: boolean;
    /** Inside something transparent. As in LDView, nothing is culled there: its inside can be seen, print included. */
    seeThrough: boolean;
    invert: boolean;
    /** Inside a stud logo. */
    fine: boolean;
    /** The active texmap, and the matrix from here to the file that declares it. */
    texmap: { map: Texmap; matrix: Mat } | null;
}

class Builder {
    readonly geometry: Geometry = { faces: [], edges: [], conditionals: [] };
    /** By texmap, then by the rest. */
    private readonly faceBuckets = new Map<string, Map<number, Faces>>();
    private readonly lineBuckets = { 2: new Map<number, Lines>(), 5: new Map<number, Lines>() };

    constructor(private readonly library: Library, private readonly options: BuildOptions) {}

    /** `path`: the files being built, from the main one down to this. */
    file(file: LDrawFile, context: Context, path: Set<LDrawFile>, harlequin?: Iterator<number>): void {
        if (path.has(file)) {
            return; // Refers to itself
        }
        path.add(file);
        file.commands.forEach((command) => {
            if (harlequin && isSurface(command)) {
                this.command(file, command, { ...context, color: { code: harlequin.next().value, edge: false } }, path, true);
            } else {
                this.command(file, command, context, path);
            }
        });
        path.delete(file);
    }

    command(file: LDrawFile, command: Command, context: Context, path: Set<LDrawFile>, recolor = false): void {
        if (!isShown(command, this.options)) {
            return;
        }
        const { matrix } = context;
        const color = recolor ? context.color : resolveColor(command.color, context.color);
        const texmap = command.texmap && !this.options.texmapFallback
            ? { map: command.texmap, matrix: IDENTITY }
            : context.texmap;

        if (command.type === 1) {
            const child = findFile(this.library, command.file, this.options);
            if (child) {
                this.file(child, {
                    matrix: multiply(matrix, command.matrix),
                    color,
                    cull: context.cull && file.certified && command.clip,
                    seeThrough: context.seeThrough || isSeeThrough(color, this.options),
                    invert: context.invert !== command.invert,
                    fine: context.fine || LOGO.test(normalizeName(command.file)),
                    texmap: texmap && { map: texmap.map, matrix: multiply(texmap.matrix, command.matrix) },
                }, path);
            }
            return;
        }

        const { points } = command;
        if (command.type === 2 || command.type === 5) {
            const lines = this.lines(command.type, color, context.fine);
            pushPoint(lines.positions, matrix, points[0]);
            pushPoint(lines.positions, matrix, points[1]);
            if (command.type === 5) {
                pushPoint(lines.controls, matrix, command.points[2]);
                pushPoint(lines.controls, matrix, command.points[3]);
            }
            return;
        }

        const certified = context.cull && file.certified && command.clip;
        const faces = this.faces(color, certified, context.seeThrough, context.fine, texmap?.map ?? null);
        const reverse = (determinant(matrix) < 0) !== (context.invert !== !command.ccw);
        for (const i of (points.length === 4 ? QUAD : TRIANGLE)[reverse ? 1 : 0]) {
            pushPoint(faces.positions, matrix, points[i]);
            if (texmap) {
                pushPoint(faces.texturePositions, texmap.matrix, points[i]);
            }
        }
    }

    private faces(color: ColorRef, certified: boolean, seeThrough: boolean, fine: boolean, texmap: Texmap | null): Faces {
        const textureKey = texmap ? texmapKey(texmap) : '';
        let buckets = this.faceBuckets.get(textureKey);
        if (!buckets) {
            this.faceBuckets.set(textureKey, buckets = new Map());
        }
        const key = colorKey(color) * 8 + Number(seeThrough) * 4 + Number(certified) * 2 + Number(fine);
        let faces = buckets.get(key);
        if (!faces) {
            buckets.set(key, faces = { fine, color, certified, seeThrough, texmap, positions: [], texturePositions: [] });
            this.geometry.faces.push(faces);
        }
        return faces;
    }

    private lines(type: 2 | 5, color: ColorRef, fine: boolean): Lines {
        const key = colorKey(color) * 2 + Number(fine);
        let lines = this.lineBuckets[type].get(key);
        if (!lines) {
            this.lineBuckets[type].set(key, lines = { color, fine, positions: [], controls: [] });
            (type === 2 ? this.geometry.edges : this.geometry.conditionals).push(lines);
        }
        return lines;
    }
}

/** Corner order of the triangles, as written and reversed. */
const TRIANGLE = [[0, 1, 2], [2, 1, 0]], QUAD = [[0, 1, 2, 0, 2, 3], [3, 2, 0, 2, 1, 0]];

const colorKey = ({ code, edge }: ColorRef) => code * 2 + Number(edge);

/** Texmaps that are written the same are drawn together. */
const texmapKeys = new WeakMap<Texmap, string>();
function texmapKey(texmap: Texmap): string {
    let key = texmapKeys.get(texmap);
    if (key === undefined) {
        texmapKeys.set(texmap, key = JSON.stringify(texmap));
    }
    return key;
}

function pushPoint(out: number[], m: Mat, [x, y, z]: Vec3): void {
    out.push(
        m[3] * x + m[4] * y + m[5] * z + m[0],
        m[6] * x + m[7] * y + m[8] * z + m[1],
        m[9] * x + m[10] * y + m[11] * z + m[2],
    );
}

function isShown(command: Command, options: BuildOptions): boolean {
    return command.only !== (options.texmapFallback ? 'texture' : 'fallback');
}

const isSeeThrough = ({ code, edge }: ColorRef, { isTransparent }: BuildOptions) => !edge && (isTransparent?.(code) ?? false);

function findFile(library: Library, name: string, options: BuildOptions): LDrawFile | undefined {
    const plain = library.get(name), stud = options.studLogos ? STUD_LOGOS[normalizeName(name)] : undefined;
    if (!stud || !plain) {
        return plain;
    }
    return options.roundStuds ? library.get(stud.rounded) ?? plain : addLogo(plain, stud.logo);
}

/** The letters alone, without the stud. */
const LOGO = /^logo\d*\.dat$/;

/**
 * Turn a loaded file into batches. A part is flattened once and instanced wherever a
 * model uses it, so cost follows the number of different parts, not of placed ones.
 */
export function buildModel(library: Library, main: string, options: BuildOptions = {}): Batch[] {
    const root = library.get(main);
    if (!root) {
        return [];
    }
    const rootColor: ColorRef = { code: options.color ?? 16, edge: false };
    const context: Context = { matrix: IDENTITY, color: MAIN_COLOR, cull: true, seeThrough: false, invert: false, fine: false, texmap: null };
    const batches = new Map<string, Batch>();
    const parts: PartCache = options.parts ?? new Map();
    const variant = `${options.texmapFallback ?? false}|${options.studLogos ?? false}|${options.roundStuds ?? false}`;
    const flatten = (name: string, file: LDrawFile, invert: boolean): Geometry => {
        const key = `${normalizeName(name)}|${invert}|${variant}`;
        let geometry = parts.get(key);
        if (!geometry) {
            const builder = new Builder(library, options);
            builder.file(file, { ...context, invert }, new Set());
            parts.set(key, geometry = builder.geometry);
        }
        return geometry;
    };

    const harlequin = options.harlequin === undefined
        ? undefined
        : harlequinColors(library, main, root, options.harlequin)[Symbol.iterator]();
    const itself: Instance = { id: 0, color: rootColor, own: rootColor, submodel: main, matrix: IDENTITY };
    if (isPart(main) && !harlequin) {
        return [{ name: main, geometry: flatten(main, root, false), instances: [itself] }];
    }
    if (isPart(main)) {
        const builder = new Builder(library, options);
        builder.file(root, context, new Set(), harlequin);
        return [{ name: main, geometry: builder.geometry, instances: [itself] }];
    }

    // Geometry that belongs to the model itself rather than to a part
    const loose = new Builder(library, options);

    // A model refers to the same few files over and over
    const references = new Map<string, { child: LDrawFile | undefined; key: string }>();
    const refer = (name: string) => {
        let reference = references.get(name);
        if (!reference) {
            references.set(name, reference = { child: findFile(library, name, options), key: normalizeName(name) });
        }
        return reference;
    };

    let lastId = 0;
    const walk = (file: LDrawFile, { matrix, color, invert }: Context, path: Set<LDrawFile>, harlequin?: Iterator<number>) => {
        if (path.has(file)) {
            return;
        }
        path.add(file);
        let common: ColorRef | undefined; // In harlequin mode, for all loose surfaces of a submodel
        file.commands.forEach((command) => {
            const textured = command.texmap && !options.texmapFallback;
            const reference = command.type === 1 ? refer(command.file) : undefined;
            const opened = isOpened(command, reference?.child);
            const recolor = harlequin !== undefined && isSurface(command) && !opened;
            const shared = command.type !== 1 && file !== root;
            const own = !recolor ? color : (shared && common) || { code: harlequin.next().value, edge: false };
            if (recolor && shared) {
                common = own;
            }
            const here = { ...context, matrix, color: own, invert, seeThrough: isSeeThrough(color, options) };
            const id = reference?.child && isPart(command.type === 1 ? command.file : '') ? ++lastId : 0;
            if (command.type !== 1 || textured || !reference?.child) {
                loose.command(file, command, here, path, recolor);
                return;
            }
            if (!isShown(command, options)) {
                return;
            }
            const next: Context = {
                ...context,
                matrix: multiply(matrix, command.matrix),
                color: recolor ? here.color : resolveColor(command.color, color),
                invert: invert !== command.invert,
            };
            if (!isPart(command.file)) {
                walk(reference.child, next, path, opened ? harlequin : undefined);
                return;
            }
            const key = `${reference.key}|${next.invert}`;
            let batch = batches.get(key);
            if (!batch) {
                batch = { name: command.file, geometry: flatten(command.file, reference.child, next.invert), instances: [] };
                batches.set(key, batch);
            }
            batch.instances.push({
                id, color: next.color, own: resolveColor(command.color, color), submodel: file === root ? main : file.name, matrix: next.matrix,
            });
        });
        path.delete(file);
    };
    walk(root, { ...context, color: rootColor }, new Set(), harlequin);

    const { faces, edges, conditionals } = loose.geometry;
    if (faces.length + edges.length + conditionals.length > 0) {
        batches.set('', { name: main, geometry: loose.geometry, instances: [itself] });
    }
    return [...batches.values()];
}

export interface Bounds { min: Vec3; max: Vec3 }

/** Bounds of the drawn surfaces and edges, or null when there is nothing to draw. */
export function modelBounds(batches: Batch[]): Bounds | null {
    const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (const { geometry, instances } of batches) {
        const box = geometryBounds(geometry);
        if (!box) {
            continue;
        }
        const { min: lo, max: hi } = box;
        for (const { matrix } of instances) {
            for (let axis = 0; axis < 3; axis++) {
                // The corners furthest out along this axis
                let low = matrix[axis], high = low;
                for (let i = 0; i < 3; i++) {
                    const a = matrix[3 + axis * 3 + i] * lo[i], b = matrix[3 + axis * 3 + i] * hi[i];
                    low += Math.min(a, b);
                    high += Math.max(a, b);
                }
                min[axis] = Math.min(min[axis], low);
                max[axis] = Math.max(max[axis], high);
            }
        }
    }
    return min[0] === Infinity ? null : { min, max };
}

const boxes = new WeakMap<Geometry, Bounds | null>();
export function geometryBounds(geometry: Geometry): Bounds | null {
    let box = boxes.get(geometry);
    if (box === undefined) {
        const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
        for (const { positions } of [...geometry.faces, ...geometry.edges]) {
            for (let i = 0; i < positions.length; i++) {
                const value = positions[i], axis = i % 3;
                if (value < min[axis]) {
                    min[axis] = value;
                }
                if (value > max[axis]) {
                    max[axis] = value;
                }
            }
        }
        boxes.set(geometry, box = min[0] === Infinity ? null : { min, max });
    }
    return box;
}
