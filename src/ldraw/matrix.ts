export type Vec3 = [number, number, number];

/** LDraw line type 1 order: x y z a b c d e f g h i (row-major 3x3 after the translation). */
export type Mat = readonly number[];

export const IDENTITY: Mat = [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1];

export function apply(m: Mat, [x, y, z]: Vec3): Vec3 {
    return [
        m[3] * x + m[4] * y + m[5] * z + m[0],
        m[6] * x + m[7] * y + m[8] * z + m[1],
        m[9] * x + m[10] * y + m[11] * z + m[2],
    ];
}

/** a * b: apply b first, then a. */
export function multiply(a: Mat, b: Mat): Mat {
    const out: number[] = apply(a, [b[0], b[1], b[2]]);
    for (let row = 3; row < 12; row += 3) {
        for (let col = 3; col < 6; col++) {
            out.push(a[row] * b[col] + a[row + 1] * b[col + 3] + a[row + 2] * b[col + 6]);
        }
    }
    return out;
}

export function determinant(m: Mat): number {
    return m[3] * (m[7] * m[11] - m[8] * m[10])
        - m[4] * (m[6] * m[11] - m[8] * m[9])
        + m[5] * (m[6] * m[10] - m[7] * m[9]);
}

/** Null for a matrix that flattens everything, which has no inverse. */
export function invert(m: Mat): Mat | null {
    const size = determinant(m);
    if (size === 0) {
        return null;
    }
    const [x, y, z, a, b, c, d, e, f, g, h, i] = m;
    const turn = [
        e * i - f * h, c * h - b * i, b * f - c * e,
        f * g - d * i, a * i - c * g, c * d - a * f,
        d * h - e * g, b * g - a * h, a * e - b * d,
    ].map((value) => value / size);
    return [...apply([0, 0, 0, ...turn], [-x, -y, -z]), ...turn];
}
