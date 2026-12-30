import { Vector3, type BaseEvent } from 'three';
import { OrbitControls, type OrbitControlsEventMap } from 'three/addons/controls/OrbitControls.js';

/** What OrbitControls does with a mouse or fingers. Not in its types. */
interface Pointers {
    _handleMouseDownRotate(event: PointerEvent): void;
    _handleTouchStartRotate(event: PointerEvent): void;
    _handleTouchMoveDolly(event: PointerEvent): void;
    _getSecondPointerPosition(event: PointerEvent): { x: number; y: number };
    _updateZoomParameters(clientX: number, clientY: number): void;
}

const ROTATE = 0, TOUCH_ROTATE = 3; // Values of `state`
const pointers = OrbitControls.prototype as unknown as Pointers;

/**
 * OrbitControls that zoom towards the pointer, or the middle between two fingers. OrbitControls itself takes the
 * place of the fingers on the page for their place on the screen, so it zooms towards somewhere else when the page is scrolled.
 *
 * They can also turn the model around another point than the middle of the canvas: that point then stays where it is on the screen.
 */
export class CameraControls extends OrbitControls {
    override zoomToCursor = true;
    /** Asked when the user starts to turn the model: the point to turn around, in the world. Null for the middle of the canvas. */
    pivotAt: (clientX: number, clientY: number) => Vector3 | null = () => null;
    /** The middle of the model. What is looked at stays as far away as this, or the model would drift out of the camera's depth. */
    readonly center = new Vector3();
    private pivot: Vector3 | null = null;
    /** Where the camera saw the pivot before this step. */
    private seen: Vector3 | null = null;

    override update(deltaTime?: number | null): boolean {
        const turning = this.state === ROTATE || this.state === TOUCH_ROTATE;
        this.seen = turning && this.pivot ? this.fromCamera(this.pivot) : null;
        const changed = super.update(deltaTime);
        this.seen = null;
        return changed;
    }

    override dispatchEvent<T extends Extract<keyof OrbitControlsEventMap, string>>(event: BaseEvent<T> & OrbitControlsEventMap[T]): void {
        if (event.type === 'change' && this.seen && this.pivot) { // Before anyone hears where the camera is
            const { object: { position, quaternion }, target } = this;
            const shift = this.fromCamera(this.pivot).sub(this.seen).setZ(0).applyQuaternion(quaternion);
            const ahead = new Vector3(0, 0, -1).applyQuaternion(quaternion);
            shift.addScaledVector(ahead, this.center.clone().sub(target).sub(shift).dot(ahead));
            position.add(shift);
            target.add(shift);
            this.object.updateMatrixWorld();
        }
        super.dispatchEvent(event);
    }

    private fromCamera(point: Vector3): Vector3 {
        const { position, quaternion } = this.object;
        return point.clone().sub(position).applyQuaternion(quaternion.clone().invert());
    }

    _handleMouseDownRotate(event: PointerEvent): void {
        pointers._handleMouseDownRotate.call(this, event);
        this.pivot = this.pivotAt(event.clientX, event.clientY);
    }

    _handleTouchStartRotate(event: PointerEvent): void {
        pointers._handleTouchStartRotate.call(this, event);
        // The finger that is left after a pinch only has its place on the page
        this.pivot = this.pivotAt(event.clientX ?? event.pageX - window.scrollX, event.clientY ?? event.pageY - window.scrollY);
    }

    _handleTouchMoveDolly(this: CameraControls & Pointers, event: PointerEvent): void {
        pointers._handleTouchMoveDolly.call(this, event);
        const { pageX, pageY, clientX, clientY } = event;
        const other = this._getSecondPointerPosition(event);
        this._updateZoomParameters((pageX + other.x) / 2 - (pageX - clientX), (pageY + other.y) / 2 - (pageY - clientY));
    }
}
