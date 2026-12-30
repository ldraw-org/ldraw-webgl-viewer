import * as THREE from 'three';
import { resolveColor, type Batch, type ColorRef, type Faces, type Geometry, type Instance, type Lines } from '../ldraw/build';
import { determinant, multiply, type Mat } from '../ldraw/matrix';
import { smoothNormals, type Smoothed } from '../ldraw/smooth';
import type { Materials, Shading } from './materials';
import { markOverlay, markTransparent } from './transparency';

export interface SceneOptions {
    bfc: boolean;
    shading: Shading;
    coloredLines: boolean;
    clearer: boolean;
    textureUrl: (name: string) => string | null;
    /** Draw the surfaces with these and nothing else, over the model. */
    paint?: { certified: THREE.Material; other: THREE.Material };
}

const MIRROR: Mat = [0, 0, 0, -1, 0, 0, 0, 1, 0, 0, 0, 1];
const BFC_FRONT = 0x237841, BFC_BACK = 0xC91A09, BFC_UNKNOWN = 0x0055BF;

/** Write as the columns of a 4x4 matrix. */
function writeMatrix(out: Float32Array, at: number, m: Mat): void {
    for (let row = 0; row < 3; row++) {
        out[at + row] = m[3 + row * 3];
        out[at + 4 + row] = m[4 + row * 3];
        out[at + 8 + row] = m[5 + row * 3];
        out[at + 12 + row] = m[row];
    }
    out[at + 15] = 1;
}

interface LineSource { source: Lines; conditional: boolean; geometry: THREE.BufferGeometry }

/** What is on the GPU for each part. Stays there when the view changes, until the model goes. */
export class GeometryCache {
    private readonly surfaceCache = new Map<Geometry, { faces: Faces; geometry: THREE.BufferGeometry }[]>();
    private readonly lineCache = new Map<Geometry, LineSource[]>();

    surfaces(geometry: Geometry) {
        let surfaces = this.surfaceCache.get(geometry);
        if (!surfaces) {
            const smoothed = smoothNormals(geometry);
            surfaces = geometry.faces.map((faces, i) => ({ faces, geometry: surfaceGeometry(faces, smoothed[i]) }));
            this.surfaceCache.set(geometry, surfaces);
        }
        return surfaces;
    }

    lines(geometry: Geometry) {
        let lines = this.lineCache.get(geometry);
        if (!lines) {
            const source = (conditional: boolean) => (lines: Lines) =>
                ({ source: lines, conditional, geometry: lineGeometry(lines, conditional) });
            lines = [...geometry.edges.map(source(false)), ...geometry.conditionals.map(source(true))];
            this.lineCache.set(geometry, lines);
        }
        return lines;
    }

    /** Drop everything these batches do not use. */
    prune(batches: Batch[]): void {
        const used = new Set(batches.map(({ geometry }) => geometry));
        for (const cache of [this.surfaceCache, this.lineCache]) {
            for (const [key, entries] of cache) {
                if (!used.has(key)) {
                    entries.forEach(({ geometry }) => geometry.dispose());
                    cache.delete(key);
                }
            }
        }
    }
}

/** What a colour inside a part becomes once the part has been given one itself. */
function finalColor(inner: ColorRef, instance: ColorRef): ColorRef {
    return inner.code !== 16 ? inner : resolveColor(inner.edge ? 24 : 16, instance);
}

/** Build the three.js objects for a model, in LDraw coordinates. */
export function createModelObject(
    batches: Batch[], materials: Materials, geometries: GeometryCache, options: SceneOptions,
): THREE.Group {
    const model = new THREE.Group();
    // three.js picks the winding from an object's own matrix, not per instance. Mirrored
    // instances therefore live in a mirrored group, with the mirroring taken out of their matrix.
    const mirrored = new THREE.Group();
    mirrored.scale.x = -1;
    model.add(mirrored);

    for (const batch of batches) {
        const groups = new Map<string, { color: ColorRef; flip: boolean; instances: Instance[] }>();
        for (const instance of batch.instances) {
            const flip = determinant(instance.matrix) < 0;
            const key = `${instance.color.code}|${instance.color.edge}|${flip}`;
            const group = groups.get(key) ?? { color: instance.color, flip, instances: [] };
            group.instances.push(instance);
            groups.set(key, group);
        }
        const surfaces = geometries.surfaces(batch.geometry);
        const lines = options.paint || (options.shading === 'photo' && !options.bfc) ? [] : geometries.lines(batch.geometry);

        for (const { color, flip, instances } of groups.values()) {
            const array = new Float32Array(instances.length * 16);
            instances.forEach(({ matrix }, i) => writeMatrix(array, i * 16, flip ? multiply(MIRROR, matrix) : matrix));
            // One buffer for all. A mat4 attribute: three.js spreads the 16 numbers over its four slots
            const instance = new THREE.InstancedBufferAttribute(array, 16);
            const parent = flip ? mirrored : model;

            const seeThrough = materials.isTransparent(color);
            for (const { faces, geometry } of surfaces) {
                for (const material of surfaceMaterials(faces, finalColor(faces.color, color), seeThrough, materials, options)) {
                    const mesh = new THREE.InstancedMesh(geometry, material, 0);
                    mesh.instanceMatrix = instance;
                    mesh.count = instances.length;
                    mesh.frustumCulled = false;
                    mesh.userData.fine = faces.fine;
                    mesh.castShadow = mesh.receiveShadow = options.shading === 'photo' && !material.transparent;
                    if (options.paint) {
                        markOverlay(mesh);
                        mesh.renderOrder = 1;
                        mesh.castShadow = false;
                    } else if (material.transparent) {
                        markTransparent(mesh);
                    }
                    parent.add(mesh);
                }
            }

            for (const { source, conditional, geometry } of lines) {
                const instanced = new THREE.InstancedBufferGeometry();
                instanced.instanceCount = instances.length;
                for (const [name, attribute] of Object.entries(geometry.attributes)) {
                    instanced.setAttribute(name, attribute);
                }
                instanced.setAttribute('instance', instance);
                const object = new THREE.LineSegments(instanced, materials.line(finalColor(source.color, color), {
                    conditional, colored: options.coloredLines, fine: source.fine,
                }));
                object.frustumCulled = false;
                object.renderOrder = 1;
                parent.add(object);
            }
        }
    }
    return model;
}

/** The parts' own geometry stays in the cache. */
export function disposeModelObject(model: THREE.Object3D): void {
    model.traverse((object) => {
        if (object instanceof THREE.InstancedMesh) {
            object.dispose();
        }
        if (object instanceof THREE.LineSegments) {
            const geometry: THREE.BufferGeometry = object.geometry;
            Object.keys(geometry.attributes).filter((name) => name !== 'instance')
                .forEach((name) => geometry.deleteAttribute(name)); // Or their buffers go too
            geometry.dispose();
        }
    });
}

function surfaceMaterials(faces: Faces, color: ColorRef, seeThrough: boolean, materials: Materials, { bfc, shading, textureUrl, clearer, paint }: SceneOptions) {
    if (paint) {
        return [faces.certified ? paint.certified : paint.other];
    }
    if (bfc) {
        return faces.certified
            ? [materials.flat(BFC_FRONT, THREE.FrontSide), materials.flat(BFC_BACK, THREE.BackSide)]
            : [materials.flat(BFC_UNKNOWN, THREE.DoubleSide)];
    }
    const url = faces.texmap && textureUrl(faces.texmap.file);
    const texture = faces.texmap && url ? { texmap: faces.texmap, url } : null;
    // Light loses its colour once for each wall in photo mode, so there only the print shows its back
    const bothSides = (faces.seeThrough || seeThrough) && !(shading === 'photo' && materials.isTransparent(color));
    const oneSided = faces.certified && !bothSides;
    return [materials.surface(color, shading, oneSided ? THREE.FrontSide : THREE.DoubleSide, texture, clearer)];
}

function surfaceGeometry({ positions, texturePositions }: Faces, { normals, index, vertices }: Smoothed): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    if (texturePositions.length > 0) {
        // Corners in the same place can be in different places on the texture
        geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
        geometry.setAttribute('texturePosition', new THREE.Float32BufferAttribute(texturePositions, 3));
        return geometry;
    }
    const points = new Float32Array(vertices * 3), directions = new Float32Array(vertices * 3);
    for (let corner = 0; corner < index.length; corner++) {
        const from = corner * 3, to = index[corner] * 3;
        for (let axis = 0; axis < 3; axis++) {
            points[to + axis] = positions[from + axis];
            directions[to + axis] = normals[from + axis];
        }
    }
    geometry.setAttribute('position', new THREE.BufferAttribute(points, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(directions, 3));
    geometry.setIndex(new THREE.BufferAttribute(vertices > 0xFFFF ? index : Uint16Array.from(index), 1));
    return geometry;
}

function lineGeometry({ positions, controls }: Lines, conditional: boolean): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    if (conditional) {
        const { length } = positions;
        const other = new Float32Array(length), control1 = new Float32Array(length), control2 = new Float32Array(length);
        for (let i = 0; i < length; i++) {
            const start = i - i % 6, axis = i % 3;
            other[i] = positions[i % 6 < 3 ? i + 3 : i - 3];
            control1[i] = controls[start + axis];
            control2[i] = controls[start + 3 + axis];
        }
        geometry.setAttribute('other', new THREE.BufferAttribute(other, 3));
        geometry.setAttribute('control1', new THREE.BufferAttribute(control1, 3));
        geometry.setAttribute('control2', new THREE.BufferAttribute(control2, 3));
    }
    return geometry;
}
