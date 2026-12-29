import type { Vec3 } from './matrix';

export interface Texmap {
    method: 'PLANAR' | 'CYLINDRICAL' | 'SPHERICAL';
    points: [Vec3, Vec3, Vec3];
    /** Radians. a: cylindrical and spherical, b: spherical only. */
    a: number;
    b: number;
    file: string;
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [
    a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0],
];
const scale = (a: Vec3, by: number): Vec3 => [a[0] * by, a[1] * by, a[2] * by];
const unit = (a: Vec3) => scale(a, 1 / (Math.hypot(...a) || 1));

/** Parse what follows "0 !TEXMAP START|NEXT". Spec: https://library.ldraw.org/documentation/ldraw-file-format/texture-mapping-texmap-language-extension */
export function parseTexmap(args: string): Texmap | null {
    const method = /^\s*(PLANAR|CYLINDRICAL|SPHERICAL)\s+/i.exec(args);
    if (!method) {
        return null;
    }
    const name = method[1].toUpperCase() as Texmap['method'];
    const count = { PLANAR: 9, CYLINDRICAL: 10, SPHERICAL: 11 }[name];
    const words = args.slice(method[0].length).trim().split(/\s+/);
    const n = words.slice(0, count).map(Number);
    // Quoted names may contain spaces, with \\ and \" for \ and "
    const quoted = /"((?:\\.|[^"\\])*)"/.exec(args);
    const file = quoted
        ? quoted[1].replace(/\\(["\\])/g, '$1')
        : words.slice(count).join(' ').replace(/\s+GLOSSMAP\s.*$/i, '');
    if (n.length < count || n.some(Number.isNaN) || file === '') {
        return null;
    }
    return {
        method: name,
        points: [[n[0], n[1], n[2]], [n[3], n[4], n[5]], [n[6], n[7], n[8]]],
        a: (n[9] ?? 360) * Math.PI / 180,
        b: (n[10] ?? 360) * Math.PI / 180,
        file,
    };
}

/**
 * A projection reduced to what the shader needs. For a point p and d = p - origin:
 *
 *   PLANAR       u = d.x                              v = 1 - d.y
 *   CYLINDRICAL  u = 0.5 + atan(d.x, d.z) / a         v = d.y
 *   SPHERICAL    u = 0.5 + atan(d.x, d.z) / a         v = 0.5 + atan(d.y, length(d.xz)) / b
 *
 * where d.x, d.y and d.z are dot products with the axes below. u runs from the left of the
 * image and v from the bottom. Outside 0..1 there is no texture and the part's colour shows.
 *
 * The spec leaves some of this open. As in LDView: seen from outside with point 2 of a cylinder
 * up, the image is upright and unmirrored; on a sphere v follows the latitude.
 */
export interface Projection {
    origin: Vec3;
    x: Vec3;
    y: Vec3;
    z: Vec3;
}

export function projection({ method, points: [p1, p2, p3] }: Texmap): Projection {
    const perLength = (a: Vec3) => scale(a, 1 / (dot(a, a) || 1));
    if (method === 'PLANAR') {
        return { origin: p1, x: perLength(sub(p2, p1)), y: perLength(sub(p3, p1)), z: [0, 0, 0] };
    }
    if (method === 'CYLINDRICAL') {
        const axis = sub(p2, p1), up = unit(axis), rim = sub(p3, p1);
        const front = unit(sub(rim, scale(up, dot(rim, up)))); // Point 3 may be off the base
        return { origin: p1, x: cross(up, front), y: perLength(axis), z: front };
    }
    const front = unit(sub(p2, p1)), up = unit(cross(front, sub(p3, p1)));
    return { origin: p1, x: cross(up, front), y: up, z: front };
}
