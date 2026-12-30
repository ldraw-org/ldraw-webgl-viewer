import * as THREE from 'three';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { markOverlay } from './transparency';

type Triple = [number, number, number];

/** As drawn in the LDraw specification, where -Y is up. The names are darker, to be easy to read. */
const AXES: { name: string; to: Triple; color: THREE.Color; ink: string }[] = [
    { name: '+X', to: [1, 0, 0], color: new THREE.Color('#E8302A'), ink: '#C00000' },
    { name: '\u2212Y', to: [0, -1, 0], color: new THREE.Color('#1FBF3A'), ink: '#007000' },
    { name: '+Z', to: [0, 0, 1], color: new THREE.Color('#2A6BFF'), ink: '#0000E0' },
];
/** In CSS pixels: the size of a label, and how far beyond the tip of its arrow its middle is. */
const WIDTH = 32, HEIGHT = 24, GAP = 14;

/** The origin: x red, -y green, z blue, each with length 1, and if wanted an arrowhead and its name. Ordinary lines are always one pixel wide, so these are strips. */
export class Axes extends LineSegments2 {
    private readonly head = new THREE.ConeGeometry(1, 1, 24);
    private readonly ends = AXES.map(({ name, to, color, ink }) => {
        const axis = new THREE.Vector3(...to);
        const arrow = new THREE.Mesh(this.head, new THREE.MeshBasicMaterial({ color, depthTest: false, toneMapped: false, transparent: true }));
        arrow.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), axis);
        arrow.renderOrder = 2;
        return { axis, arrow, sprite: label(name, ink) };
    });

    constructor() {
        super(
            new LineSegmentsGeometry()
                .setPositions(AXES.flatMap(({ to }) => [0, 0, 0, ...to]))
                .setColors(AXES.flatMap(({ color }) => [...color.toArray(), ...color.toArray()])),
            // Drawn over the model: the origin is usually inside the part
            new LineMaterial({ vertexColors: true, depthTest: false, toneMapped: false, transparent: true }),
        );
        this.renderOrder = 2;
        this.add(...this.ends.flatMap(({ arrow, sprite }) => [arrow, sprite]));
        this.traverse(markOverlay);
    }

    /** Give the lines a thickness in CSS pixels, with arrowheads to match, and keep the labels the same size on screen. */
    fit(width: number, zoom: number, { arrows, labels }: { arrows: boolean; labels: boolean }): void {
        this.material.linewidth = width;
        const pixel = 1 / (zoom * this.scale.x), radius = 3 + width, length = arrows ? 2.4 * radius : 0;
        for (const { axis, arrow, sprite } of this.ends) {
            arrow.visible = arrows;
            if (arrows) {
                arrow.scale.set(radius * pixel, length * pixel, radius * pixel);
                arrow.position.copy(axis).multiplyScalar(1 + length / 2 * pixel);
            }
            sprite.visible = labels;
            sprite.scale.set(WIDTH * pixel, HEIGHT * pixel, 1);
            sprite.position.copy(axis).multiplyScalar(1 + (length + GAP) * pixel);
        }
    }

    dispose(): void {
        this.geometry.dispose();
        this.material.dispose();
        this.head.dispose();
        for (const { arrow, sprite } of this.ends) {
            arrow.material.dispose();
            sprite.material.map?.dispose();
            sprite.material.dispose();
        }
    }
}

/** Text that always faces the camera, with a white edge to stand out from the model. */
function label(text: string, color: string): THREE.Sprite {
    const SHARPNESS = 4; // Enough for a screen with 3 pixels per CSS pixel
    const canvas = document.createElement('canvas');
    canvas.width = WIDTH * SHARPNESS;
    canvas.height = HEIGHT * SHARPNESS;
    const context = canvas.getContext('2d')!;
    context.scale(SHARPNESS, SHARPNESS);
    context.font = 'bold 15px system-ui, sans-serif';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.lineJoin = 'round';
    context.lineWidth = 4;
    context.strokeStyle = 'white';
    context.strokeText(text, WIDTH / 2, HEIGHT / 2);
    context.fillStyle = color;
    context.fillText(text, WIDTH / 2, HEIGHT / 2);
    const map = new THREE.CanvasTexture(canvas);
    map.colorSpace = THREE.SRGBColorSpace;
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map, depthTest: false, toneMapped: false }));
    sprite.renderOrder = 3; // Over the lines
    return sprite;
}

/** Thickness in CSS pixels that suits the size of the model on screen. Grows more slowly than the model, to stay visible on large ones and not hide small ones. */
export function axisWidth(zoom: number): number {
    const THINNEST = 1.5, THICKEST = 6;
    return Math.min(THICKEST, Math.max(THINNEST, 2 * Math.sqrt(zoom)));
}
