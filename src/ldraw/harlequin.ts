import type { Library } from './library';
import { apply, IDENTITY, multiply, type Mat, type Vec3 } from './matrix';
import type { Command, LDrawFile } from './parse';

/** The same as in buildinginstructions.js. */
export const HARLEQUIN_COLORS = [1, 2, 4, 5, 13, 14, 19, 22, 25, 27, 69, 71, 72, 73, 74, 77, 288, 308, 484];

/** Hard to tell apart: the two pinks, bluish greys, purples and oranges. */
export const ALIKE = [[13, 77], [71, 72], [22, 69], [25, 484]];
const LOOKALIKE = HARLEQUIN_COLORS.map((color) => {
    const pair = ALIKE.find((codes) => codes.includes(color));
    return pair ? HARLEQUIN_COLORS.indexOf(pair[0] === color ? pair[1] : pair[0]) : -1;
});
/** So little that a similar colour is never avoided by taking the same one. */
const SIMILAR = 1e-6;

/** Harlequin recolours these, whatever their own colour, but leaves edge lines readable. */
export const isSurface = (command: Command) => command.type !== 2 && command.type !== 5;

/** How bad it is to give two lines the same colour. */
const EDGE = 100, SIDE = 10, NEAR = 1;
/** Closer than this is touching, in LDraw units. */
const TOUCHING = 0.1;

interface Box { min: Vec3; max: Vec3 }
/**
 * What gets a colour: a line of a part, or anything placed in a model, also by its submodels. The loose surfaces of
 * a submodel are one piece: that is how programs save a bent hose or cable.
 */
export interface Piece { commands: Command[]; matrix: Mat }
/** For every piece: those it touches, and how bad the same colour would be there. */
export type Neighbours = Map<number, number>[];

export const isPart = (name: string) => /\.dat$/i.test(name);

/** A colour for every piece, in the order of findPieces(). The same seed gives the same colours. */
export function harlequinColors(library: Library, name: string, main: LDrawFile, seed: number): number[] {
    return pickColors(findNeighbours(library, main, findPieces(library, name, main), isPart(name)), randomFrom(seed));
}

/** A submodel to look into for pieces. Textures cover the whole of theirs, so that is one piece. */
export function isOpened(command: Command, child: LDrawFile | undefined): boolean {
    return command.type === 1 && child !== undefined && !isPart(command.file) && !command.texmap && !command.only;
}

/** In the order in which buildModel() comes across them. */
export function findPieces(library: Library, name: string, main: LDrawFile): Piece[] {
    if (isPart(name)) {
        return main.commands.filter(isSurface).map((command) => ({ commands: [command], matrix: IDENTITY }));
    }
    const pieces: Piece[] = [];
    const walk = (file: LDrawFile, matrix: Mat, path: Set<LDrawFile>) => {
        if (path.has(file)) {
            return;
        }
        path.add(file);
        let loose: Piece | undefined;
        for (const command of file.commands.filter(isSurface)) {
            const child = command.type === 1 ? library.get(command.file) : undefined;
            if (command.type === 1 && child && isOpened(command, child)) {
                walk(child, multiply(matrix, command.matrix), path);
            } else if (loose && command.type !== 1) {
                loose.commands.push(command);
            } else {
                const piece = { commands: [command], matrix };
                pieces.push(piece);
                if (command.type !== 1 && file !== main) {
                    loose = piece;
                }
            }
        }
        path.delete(file);
    };
    walk(main, IDENTITY, new Set());
    return pieces;
}

/** Different colours for neighbours, as far as there are enough, and if possible not similar ones either. */
export function pickColors(neighbours: Neighbours, random: () => number): number[] {
    const colors: number[] = new Array(neighbours.length).fill(-1);
    const total = neighbours.map((near) => [...near.values()].reduce((sum, weight) => sum + weight, 0));
    const order = neighbours.map((_, index) => index).sort((a, b) => total[b] - total[a]);
    // The first round can't see what comes later; the others solve most of what that left
    for (let round = 0; round < 4; round++) {
        for (const index of order) {
            const cost = new Array(HARLEQUIN_COLORS.length).fill(0);
            for (const [other, weight] of neighbours[index]) {
                if (colors[other] >= 0) {
                    cost[colors[other]] += weight;
                    if (LOOKALIKE[colors[other]] >= 0) {
                        cost[LOOKALIKE[colors[other]]] += weight * SIMILAR;
                    }
                }
            }
            const least = Math.min(...cost);
            if (round > 0 && cost[colors[index]] === least) {
                continue;
            }
            const best = cost.flatMap((value, color) => value === least ? [color] : []);
            colors[index] = best[Math.floor(random() * best.length)];
        }
    }
    return colors.map((color) => HARLEQUIN_COLORS[color]);
}

export function findNeighbours(library: Library, main: LDrawFile, pieces: Piece[], part: boolean): Neighbours {
    const neighbours: Neighbours = pieces.map(() => new Map());
    const add = (a: number, b: number, weight: number) => {
        neighbours[a].set(b, (neighbours[a].get(b) ?? 0) + weight);
        neighbours[b].set(a, (neighbours[b].get(a) ?? 0) + weight);
    };

    const boxOf = boxFinder(library);
    const boxes = pieces
        .flatMap(({ commands, matrix }, index) => commands.map((command) => ({ index, box: boxOf(command, matrix, new Set([main])) })))
        .filter((entry): entry is { index: number; box: Box } => entry.box !== null)
        .sort((a, b) => a.box.min[0] - b.box.min[0]);
    boxes.forEach(({ index, box }, i) => {
        for (let j = i + 1; j < boxes.length && boxes[j].box.min[0] <= box.max[0] + TOUCHING; j++) {
            const weight = boxes[j].index === index ? 0 : contact(box, boxes[j].box);
            if (weight > 0) {
                add(index, boxes[j].index, weight);
            }
        }
    });

    // Parts are made of surfaces that meet in common points, which says more than their boxes
    if (part) {
        const users = new Map<string, Set<number>>();
        pieces.forEach(({ commands, matrix }, index) => commands.forEach((command) => eachPoint(library, command, matrix, new Set([main]), (point) => {
            const key = point.map((value) => Math.round(value * 100)).join();
            users.set(key, (users.get(key) ?? new Set()).add(index));
        })));
        const shared = new Map<number, number>();
        for (const lines of users.values()) {
            const list = [...lines];
            list.forEach((a, i) => list.slice(i + 1).forEach((b) => {
                const pair = a * pieces.length + b;
                shared.set(pair, (shared.get(pair) ?? 0) + 1);
            }));
        }
        for (const [pair, points] of shared) {
            add(Math.floor(pair / pieces.length), pair % pieces.length, points > 1 ? EDGE : SIDE);
        }
    }
    return neighbours;
}

/** Next to each other with a side, or only with an edge or corner? */
function contact(a: Box, b: Box): number {
    let along = 0;
    for (let axis = 0; axis < 3; axis++) {
        const overlap = Math.min(a.max[axis], b.max[axis]) - Math.max(a.min[axis], b.min[axis]);
        if (overlap < -TOUCHING) {
            return 0;
        }
        along += overlap > TOUCHING ? 1 : 0;
    }
    return along >= 2 ? SIDE : NEAR;
}

/** Boxes of files are kept: a model uses the same ones over and over. */
function boxFinder(library: Library) {
    const files = new Map<LDrawFile, Box | null>();
    const ofFile = (file: LDrawFile, path: Set<LDrawFile>): Box | null => {
        let box = files.get(file);
        if (box === undefined && !path.has(file)) {
            path.add(file);
            box = around(file.commands.filter(isSurface).flatMap((command) => corners(ofCommand(command, IDENTITY, path))));
            path.delete(file);
            files.set(file, box);
        }
        return box ?? null;
    };
    const ofCommand = (command: Command, matrix: Mat, path: Set<LDrawFile>): Box | null => {
        if (command.type !== 1) {
            return around(command.points.map((point) => apply(matrix, point)));
        }
        const file = library.get(command.file);
        const placed = multiply(matrix, command.matrix);
        return file ? around(corners(ofFile(file, path)).map((point) => apply(placed, point))) : null;
    };
    return ofCommand;
}

function around(points: readonly Vec3[]): Box | null {
    if (points.length === 0) {
        return null;
    }
    const min: Vec3 = [...points[0]], max: Vec3 = [...points[0]];
    for (const point of points) {
        for (let axis = 0; axis < 3; axis++) {
            min[axis] = Math.min(min[axis], point[axis]);
            max[axis] = Math.max(max[axis], point[axis]);
        }
    }
    return { min, max };
}

function corners(box: Box | null): Vec3[] {
    return box ? [0, 1, 2, 3, 4, 5, 6, 7].map((i): Vec3 => [
        (i & 1 ? box.max : box.min)[0], (i & 2 ? box.max : box.min)[1], (i & 4 ? box.max : box.min)[2],
    ]) : [];
}

function eachPoint(library: Library, command: Command, matrix: Mat, path: Set<LDrawFile>, use: (point: Vec3) => void): void {
    if (command.type !== 1) {
        command.points.forEach((point) => use(apply(matrix, point)));
        return;
    }
    const file = library.get(command.file);
    if (!file || path.has(file)) {
        return;
    }
    path.add(file);
    const inner = multiply(matrix, command.matrix);
    file.commands.filter(isSurface).forEach((child) => eachPoint(library, child, inner, path, use));
    path.delete(file);
}

/** Mulberry32: random numbers from 0 to 1 that can be repeated. */
export function randomFrom(seed: number): () => number {
    let state = seed | 0;
    return () => {
        state = (state + 0x6D2B79F5) | 0;
        let t = Math.imul(state ^ (state >>> 15), 1 | state);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}
