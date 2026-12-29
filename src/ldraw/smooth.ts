import type { Geometry } from './build';

/** Points closer than this (in LDU) are the same corner. Library files round to 3 or 4 decimals. */
const WELD = 0.005;
/** An edge nobody marked is a crease above this angle (the limit Kinebrick uses)... */
const CREASE = Math.cos(60 * Math.PI / 180);
/** ...and below this one it is flat, so there is nothing to look up. */
const FLAT = Math.cos(1 * Math.PI / 180);

export interface Smoothed {
    /** Three numbers for each corner. */
    normals: Float32Array;
    /** The vertex each corner belongs to: corners in the same place with the same normal share one. */
    index: Uint32Array;
    vertices: number;
}

/**
 * Normals for each of geometry.faces, matching its positions.
 *
 * LDraw files say where surfaces are curved: a line (type 2) marks a hard edge, a conditional
 * line (type 5) a smooth one. Triangles that share an unmarked edge are smoothed unless they
 * meet at a sharp angle or a hard line runs along it, even one divided differently. Colours and textures do not matter.
 */
export function smoothNormals(geometry: Geometry): Smoothed[] {
    // Runs over millions of corners in a big model, so everything is in flat arrays
    const count = geometry.faces.reduce((sum, { positions }) => sum + positions.length / 3, 0);
    const points = new Float64Array(count * 3);
    let offset = 0;
    for (const { positions } of geometry.faces) {
        points.set(positions, offset);
        offset += positions.length;
    }
    const linePoints = [geometry.edges, geometry.conditionals]
        .reduce((sum, list) => list.reduce((part, { positions }) => part + positions.length / 3, sum), 0);
    const welder = new Welder(count + linePoints);
    const corners = new Int32Array(count);
    const normals = new Float64Array(count); // Three numbers per triangle
    const angles = new Float64Array(count);

    for (let corner = 0; corner < count; corner += 3) {
        const i = corner * 3;
        // Edges from each corner to the next, and their lengths
        const ax = points[i + 3] - points[i], ay = points[i + 4] - points[i + 1], az = points[i + 5] - points[i + 2];
        const bx = points[i + 6] - points[i + 3], by = points[i + 7] - points[i + 4], bz = points[i + 8] - points[i + 5];
        const cx = -ax - bx, cy = -ay - by, cz = -az - bz;
        const a = length(ax, ay, az), b = length(bx, by, bz), c = length(cx, cy, cz);
        const nx = az * cy - ay * cz, ny = ax * cz - az * cx, nz = ay * cx - ax * cy;
        const n = length(nx, ny, nz) || 1;
        normals[corner] = nx / n;
        normals[corner + 1] = ny / n;
        normals[corner + 2] = nz / n;
        angles[corner] = angle(-(ax * cx + ay * cy + az * cz), a * c);
        angles[corner + 1] = angle(-(bx * ax + by * ay + bz * az), b * a);
        angles[corner + 2] = angle(-(cx * bx + cy * by + cz * bz), c * b);
        for (let k = 0; k < 3; k++) {
            corners[corner + k] = welder.add(points[i + k * 3], points[i + k * 3 + 1], points[i + k * 3 + 2]);
        }
    }

    // Hard and soft lines, listed by the lowest of their two points
    const lines = new PointLists(count + linePoints, linePoints / 2);
    const mark = (list: Geometry['edges'], from: number) => {
        let line = from;
        for (const { positions: p } of list) {
            for (let i = 0; i < p.length; i += 6) {
                lines.add(line++, welder.add(p[i], p[i + 1], p[i + 2]), welder.add(p[i + 3], p[i + 4], p[i + 5]));
            }
        }
        return line;
    };
    const softFrom = mark(geometry.edges, 0);
    mark(geometry.conditionals, softFrom);
    const lineAlong = (low: number, high: number): 'hard' | 'soft' | null => {
        let found: 'soft' | null = null;
        for (let line = lines.first[low]; line >= 0; line = lines.later[line]) {
            if (lines.high[line] === high) {
                if (line < softFrom) {
                    return 'hard';
                }
                found = 'soft';
            }
        }
        return found;
    };
    let hardLines: LineIndex | null = null;

    // The triangle edges, by the corner they start from, listed in the same way
    const edges = new PointLists(count + linePoints, count);
    for (let corner = count - 1; corner >= 0; corner--) {
        const start = corner - corner % 3;
        const a = corners[start], b = corners[start + 1], c = corners[start + 2];
        if (a !== b && b !== c && c !== a) { // Otherwise it has no area
            edges.add(corner, corners[corner], corners[next(corner)]);
        }
    }

    // Corners joined by smooth edges share a normal. Without BFC, neighbours may be wound
    // opposite ways, so each corner also knows whether it is flipped relative to its group.
    const groups = new Groups(count);
    for (let point = 0; point < welder.size; point++) {
        for (let one = edges.first[point]; one >= 0; one = edges.later[one]) {
            const n = one - one % 3;
            let line: ReturnType<typeof lineAlong> | undefined;
            let onHardLine: boolean | null = null;
            for (let two = edges.later[one]; two >= 0; two = edges.later[two]) {
                if (edges.high[one] !== edges.high[two]) {
                    continue;
                }
                line ??= lineAlong(point, edges.high[one]);
                if (line === 'hard') {
                    break;
                }
                const m = two - two % 3;
                // Consistently wound neighbours run along their shared edge in opposite directions
                const flipped = corners[one] === corners[two];
                const cosine = (normals[n] * normals[m] + normals[n + 1] * normals[m + 1] + normals[n + 2] * normals[m + 2])
                    * (flipped ? -1 : 1);
                if (line === 'soft' ? cosine <= 0 : cosine < CREASE) {
                    continue;
                }
                if (line !== 'soft' && cosine < FLAT) {
                    hardLines ??= new LineIndex(geometry.edges);
                    onHardLine ??= hardLines.covers(points, one * 3, next(one) * 3);
                    if (onHardLine) {
                        continue;
                    }
                }
                groups.join(one, flipped ? two : next(two), flipped);
                groups.join(next(one), flipped ? next(two) : two, flipped);
            }
        }
    }

    const sums = new Float64Array(count * 3);
    for (let corner = 0; corner < count; corner++) {
        const root = groups.find(corner) * 3, n = corner - corner % 3;
        const weight = groups.isFlipped(corner) ? -angles[corner] : angles[corner];
        sums[root] += normals[n] * weight;
        sums[root + 1] += normals[n + 1] * weight;
        sums[root + 2] += normals[n + 2] * weight;
    }

    let corner = 0, vertices = 0;
    // The vertex made for each group, and for its flipped side
    const made = new Int32Array(count * 2).fill(-1);
    return geometry.faces.map(({ positions }) => {
        const out = new Float32Array(positions.length);
        const index = new Uint32Array(positions.length / 3);
        const first = vertices;
        for (let i = 0; i < out.length; i += 3, corner++) {
            const root = groups.find(corner) * 3, n = corner - corner % 3;
            const size = length(sums[root], sums[root + 1], sums[root + 2]);
            const from = size > 1e-6 ? sums : normals, at = size > 1e-6 ? root : n;
            const by = size > 1e-6 ? (groups.isFlipped(corner) ? -1 : 1) / size : 1;
            out[i] = from[at] * by;
            out[i + 1] = from[at + 1] * by;
            out[i + 2] = from[at + 2] * by;

            const group = root / 3 * 2 + Number(groups.isFlipped(corner));
            let vertex = size > 1e-6 ? made[group] : -1;
            if (vertex < first) { // None yet, or one in another list of faces
                vertex = made[group] = vertices++;
            }
            index[i / 3] = vertex - first;
        }
        return { normals: out, index, vertices: vertices - first };
    });
}

const length = (x: number, y: number, z: number) => Math.sqrt(x * x + y * y + z * z);

/** Angle from a dot product and the product of the two lengths. */
const angle = (dot: number, lengths: number) => Math.acos(Math.max(-1, Math.min(1, dot / (lengths || 1))));

/** The corner after this one in its triangle. */
const next = (corner: number) => corner % 3 === 2 ? corner - 2 : corner + 1;

/** Pairs of points, each kept in a list at the lowest numbered of the two. */
class PointLists {
    /** By point: the newest item, or -1. */
    readonly first: Int32Array;
    /** By item: the one before it in the list, or -1. */
    readonly later: Int32Array;
    /** By item: the highest numbered point. */
    readonly high: Int32Array;

    constructor(points: number, items: number) {
        this.first = new Int32Array(points).fill(-1);
        this.later = new Int32Array(items);
        this.high = new Int32Array(items);
    }

    add(item: number, a: number, b: number): void {
        const low = Math.min(a, b);
        this.high[item] = Math.max(a, b);
        this.later[item] = this.first[low];
        this.first[low] = item;
    }
}

/** Finds hard lines that run along an edge, though they are divided differently. */
class LineIndex {
    /** Six numbers per line, ordered by the lowest x. */
    private readonly lines: Float64Array;
    private readonly lowest: Float64Array;
    /** The highest x of this line and all before it. */
    private readonly highest: Float64Array;

    constructor(edges: Geometry['edges']) {
        const all = edges.flatMap(({ positions }) => positions.length > 0 ? [Float64Array.from(positions)] : []);
        const entries: { list: Float64Array; at: number; low: number }[] = [];
        for (const list of all) {
            for (let at = 0; at < list.length; at += 6) {
                entries.push({ list, at, low: Math.min(list[at], list[at + 3]) });
            }
        }
        entries.sort((a, b) => a.low - b.low);
        this.lines = new Float64Array(entries.length * 6);
        this.lowest = new Float64Array(entries.length);
        this.highest = new Float64Array(entries.length);
        let highest = -Infinity;
        entries.forEach(({ list, at, low }, i) => {
            this.lines.set(list.subarray(at, at + 6), i * 6);
            this.lowest[i] = low;
            this.highest[i] = highest = Math.max(highest, list[at], list[at + 3]);
        });
    }

    /** Whether a line covers the edge between these two points, or part of it. */
    covers(points: Float64Array, a: number, b: number): boolean {
        const { lines } = this, near = 2 * WELD;
        const ay = points[a + 1], az = points[a + 2], by = points[b + 1], bz = points[b + 2];
        const minX = Math.min(points[a], points[b]) - near, maxX = Math.max(points[a], points[b]) + near;
        const minY = Math.min(ay, by) - near, maxY = Math.max(ay, by) + near;
        const minZ = Math.min(az, bz) - near, maxZ = Math.max(az, bz) + near;
        // From the last line that starts early enough, back to where none reaches this far
        for (let i = upperBound(this.lowest, maxX) - 1; i >= 0 && this.highest[i] >= minX; i--) {
            const c = i * 6, d = c + 3;
            if ((lines[c] < minX && lines[d] < minX)
                || (lines[c + 1] < minY && lines[d + 1] < minY) || (lines[c + 1] > maxY && lines[d + 1] > maxY)
                || (lines[c + 2] < minZ && lines[d + 2] < minZ) || (lines[c + 2] > maxZ && lines[d + 2] > maxZ)) {
                continue;
            }
            if ((isBetween(points, a, lines, c, d) && isBetween(points, b, lines, c, d))
                || (isBetween(lines, c, points, a, b) && isBetween(lines, d, points, a, b))) {
                return true;
            }
        }
        return false;
    }
}

/** Index of the first number in a sorted list that is higher than the value. */
function upperBound(sorted: Float64Array, value: number): number {
    let low = 0, high = sorted.length;
    while (low < high) {
        const middle = (low + high) >> 1;
        if (sorted[middle] <= value) {
            low = middle + 1;
        } else {
            high = middle;
        }
    }
    return low;
}

/** Whether point p lies on the line from a to b. Points are offsets into their lists. */
function isBetween(from: Float64Array, p: number, line: Float64Array, a: number, b: number): boolean {
    const x = line[b] - line[a], y = line[b + 1] - line[a + 1], z = line[b + 2] - line[a + 2];
    const dx = from[p] - line[a], dy = from[p + 1] - line[a + 1], dz = from[p + 2] - line[a + 2];
    const t = Math.max(0, Math.min(1, (dx * x + dy * y + dz * z) / (x * x + y * y + z * z || 1)));
    return length(dx - x * t, dy - y * t, dz - z * t) < 2 * WELD;
}

/** Numbers points so that those within WELD of each other get the same number. */
class Welder {
    private static readonly CELL = 4 * WELD;
    private readonly points: Float64Array;
    /** A hash table of grid cells: the newest point in each slot, then a chain through `older`. */
    private readonly newest: Int32Array;
    private readonly older: Int32Array;
    private readonly mask: number;
    size = 0;

    constructor(capacity: number) {
        const slots = 2 ** Math.ceil(Math.log2(capacity + 1));
        this.points = new Float64Array(capacity * 3);
        this.older = new Int32Array(capacity);
        this.newest = new Int32Array(slots).fill(-1);
        this.mask = slots - 1;
    }

    add(x: number, y: number, z: number): number {
        const { points, older, newest } = this;
        const cx = Welder.cell(x), cy = Welder.cell(y), cz = Welder.cell(z);
        // The neighbouring cell too when the point is close to its border
        const sx = Welder.side(x, cx), sy = Welder.side(y, cy), sz = Welder.side(z, cz);
        for (let i = cx; ; i += sx) {
            for (let j = cy; ; j += sy) {
                for (let k = cz; ; k += sz) {
                    for (let id = newest[this.slot(i, j, k)]; id >= 0; id = older[id]) {
                        const dx = points[id * 3] - x, dy = points[id * 3 + 1] - y, dz = points[id * 3 + 2] - z;
                        if (dx * dx + dy * dy + dz * dz < WELD * WELD) {
                            return id;
                        }
                    }
                    if (k !== cz || sz === 0) {
                        break;
                    }
                }
                if (j !== cy || sy === 0) {
                    break;
                }
            }
            if (i !== cx || sx === 0) {
                break;
            }
        }
        const id = this.size++, slot = this.slot(cx, cy, cz);
        points[id * 3] = x;
        points[id * 3 + 1] = y;
        points[id * 3 + 2] = z;
        older[id] = newest[slot];
        newest[slot] = id;
        return id;
    }

    // Off the round coordinates parts are made of, so few points are near a cell border
    private static cell(value: number): number {
        return Math.floor(value / Welder.CELL + 0.37);
    }

    private static side(value: number, cell: number): number {
        return Welder.cell(value - WELD) !== cell ? -1 : Welder.cell(value + WELD) !== cell ? 1 : 0;
    }

    private slot(x: number, y: number, z: number): number {
        const hash = Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791);
        return (hash ^ (hash >>> 15)) & this.mask;
    }
}

/** Union-find that also tracks whether a member is flipped relative to its root. */
class Groups {
    private readonly parent: Int32Array;
    private readonly flip: Uint8Array;

    constructor(size: number) {
        this.parent = new Int32Array(size);
        for (let i = 0; i < size; i++) {
            this.parent[i] = i;
        }
        this.flip = new Uint8Array(size);
    }

    /** The root of a member, which from then on is its direct parent. */
    find(member: number): number {
        const { parent, flip } = this;
        let root = member, flipped = 0;
        while (parent[root] !== root) {
            flipped ^= flip[root];
            root = parent[root];
        }
        if (root !== member) {
            parent[member] = root;
            flip[member] = flipped;
        }
        return root;
    }

    /** Relative to the root. Only valid right after find(). */
    isFlipped(member: number): boolean {
        return this.flip[member] === 1;
    }

    join(a: number, b: number, flipped: boolean): void {
        const one = this.find(a), two = this.find(b);
        if (one !== two) {
            this.parent[two] = one;
            this.flip[two] = this.flip[a] ^ this.flip[b] ^ Number(flipped);
        }
    }
}
