import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js';
import { markOverlay } from './transparency';

/** The origin: x red, y green, z blue, each with length 1. Ordinary lines are always one pixel wide, so these are strips. */
export class Axes extends LineSegments2 {
    constructor() {
        super(
            new LineSegmentsGeometry()
                .setPositions([0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1])
                .setColors([1, 0, 0, 1, 0.6, 0, 0, 1, 0, 0.6, 1, 0, 0, 0, 1, 0, 0.6, 1]),
            // Drawn over the model: the origin is usually inside the part
            new LineMaterial({ vertexColors: true, depthTest: false, toneMapped: false, transparent: true }),
        );
        this.renderOrder = 2;
        markOverlay(this);
    }

    dispose(): void {
        this.geometry.dispose();
        this.material.dispose();
    }
}

/** Thickness in CSS pixels that suits the size of the model on screen. Grows more slowly than the model, to stay visible on large ones and not hide small ones. */
export function axisWidth(zoom: number): number {
    const THINNEST = 1.5, THICKEST = 6;
    return Math.min(THICKEST, Math.max(THINNEST, 2 * Math.sqrt(zoom)));
}
