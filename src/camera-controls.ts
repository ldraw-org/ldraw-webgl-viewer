import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

/** What OrbitControls does with a second finger. Not in its types. */
interface Touches {
    _handleTouchMoveDolly(event: PointerEvent): void;
    _getSecondPointerPosition(event: PointerEvent): { x: number; y: number };
    _updateZoomParameters(clientX: number, clientY: number): void;
}

const touches = OrbitControls.prototype as unknown as Touches;

/**
 * OrbitControls that zoom towards the pointer, or the middle between two fingers. OrbitControls itself takes the
 * place of the fingers on the page for their place on the screen, so it zooms towards somewhere else when the page is scrolled.
 */
export class CameraControls extends OrbitControls {
    override zoomToCursor = true;

    _handleTouchMoveDolly(this: CameraControls & Touches, event: PointerEvent): void {
        touches._handleTouchMoveDolly.call(this, event);
        const { pageX, pageY, clientX, clientY } = event;
        const other = this._getSecondPointerPosition(event);
        this._updateZoomParameters((pageX + other.x) / 2 - (pageX - clientX), (pageY + other.y) / 2 - (pageY - clientY));
    }
}
