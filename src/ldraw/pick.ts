import { geometryBounds, type Batch } from './build';
import { apply, invert, type Vec3 } from './matrix';

export interface Hit {
    /** Of the instance. */
    id: number;
    /** Where the ray meets the surface, in LDraw units. */
    point: Vec3;
}

/** The first surface a ray meets, seen from either side. `skip`: instances to look through. */
export function pickInstance(batches: Batch[], origin: Vec3, direction: Vec3, skip: (id: number) => boolean = () => false): Hit | null {
    let nearest = Infinity, hit: number | null = null;
    for (const { geometry, instances } of batches) {
        const box = geometryBounds(geometry);
        if (!box) {
            continue;
        }
        for (const { id, matrix } of instances) {
            const inverse = skip(id) ? null : invert(matrix);
            if (!inverse) {
                continue;
            }
            // In the part's own coordinates. Its scale is left in, so distances stay comparable
            const from = apply(inverse, origin);
            const ray = apply([0, 0, 0, ...inverse.slice(3)], direction);
            if (!meetsBox(from, ray, box.min, box.max, nearest)) {
                continue;
            }
            for (const { positions } of geometry.faces) {
                const distance = meetsTriangles(from, ray, positions, nearest);
                if (distance < nearest) {
                    nearest = distance;
                    hit = id;
                }
            }
        }
    }
    return hit === null ? null : { id: hit, point: origin.map((value, i) => value + nearest * direction[i]) as Vec3 };
}

function meetsBox(from: Vec3, ray: Vec3, min: Vec3, max: Vec3, limit: number): boolean {
    let near = 0, far = limit;
    for (let axis = 0; axis < 3; axis++) {
        if (ray[axis] === 0) {
            if (from[axis] < min[axis] || from[axis] > max[axis]) {
                return false;
            }
            continue;
        }
        const a = (min[axis] - from[axis]) / ray[axis], b = (max[axis] - from[axis]) / ray[axis];
        near = Math.max(near, Math.min(a, b));
        far = Math.min(far, Math.max(a, b));
    }
    return near <= far + 1e-6 * Math.abs(far); // Flat parts have a box without thickness
}

/** Möller-Trumbore. The distance to the nearest triangle, or `limit` if none is nearer. */
function meetsTriangles([ox, oy, oz]: Vec3, [dx, dy, dz]: Vec3, p: number[], limit: number): number {
    for (let i = 0; i < p.length; i += 9) {
        const ax = p[i], ay = p[i + 1], az = p[i + 2];
        const ux = p[i + 3] - ax, uy = p[i + 4] - ay, uz = p[i + 5] - az;
        const vx = p[i + 6] - ax, vy = p[i + 7] - ay, vz = p[i + 8] - az;
        const px = dy * vz - dz * vy, py = dz * vx - dx * vz, pz = dx * vy - dy * vx;
        const size = ux * px + uy * py + uz * pz;
        if (size === 0) {
            continue;
        }
        const tx = ox - ax, ty = oy - ay, tz = oz - az;
        const u = (tx * px + ty * py + tz * pz) / size;
        if (u < 0 || u > 1) {
            continue;
        }
        const qx = ty * uz - tz * uy, qy = tz * ux - tx * uz, qz = tx * uy - ty * ux;
        const v = (dx * qx + dy * qy + dz * qz) / size;
        if (v < 0 || u + v > 1) {
            continue;
        }
        const distance = (vx * qx + vy * qy + vz * qz) / size;
        if (distance >= 0 && distance < limit) {
            limit = distance;
        }
    }
    return limit;
}
