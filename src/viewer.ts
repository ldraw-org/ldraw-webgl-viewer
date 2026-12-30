import * as THREE from 'three';
import type { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { buildModel, modelBounds, studLogoFiles, type Batch, type Bounds, type PartCache } from './ldraw/build';
import { lookupColor, parseColors, type ColorTable } from './ldraw/colors';
import { Library, type LibraryOptions } from './ldraw/library';
import type { Mat, Vec3 } from './ldraw/matrix';
import type { Preview } from './ldraw/parse';
import { pickInstance, type Hit } from './ldraw/pick';
import { Axes, axisWidth } from './render/axes';
import { isMetal, Materials } from './render/materials';
import { PASSES, passLights, Refiner, type PassLight } from './render/refine';
import { Rounding } from './render/rounding';
import { createModelObject, disposeModelObject, GeometryCache } from './render/scene';
import { isClear, markOverlay, TransparentPass } from './render/transparency';
import { CameraControls } from './camera-controls';
import { LightDial } from './light-dial';
import { ViewCube } from './view-cube';

export type Mode = 'default' | 'harlequin' | 'bfc';

export interface ViewState {
    mode: Mode;
    /** Another whole number gives other colours in harlequin mode. */
    shuffle: number;
    photo: boolean;
    /** Improve the picture in photo mode while nothing moves. Without it, the picture is the same moving and still. */
    refine: boolean;
    /** Transparent parts in photo mode filter the light behind them, instead of covering it with their colour. */
    clearer: boolean;
    /** How much each of their walls covers what is behind it, 0 to 1. */
    haze: number;
    /** How far the light in photo mode, and what is reflected, is turned around the model: in degrees, counterclockwise from above. */
    lightAngle: number;
    studLogos: boolean;
    texmapFallback: boolean;
    origin: boolean;
    /** Thickness of the axes at the origin in CSS pixels, or 'auto' to follow the zoom. */
    originWidth: number | 'auto';
    /** Arrowheads at the ends of the axes. */
    originArrows: boolean;
    /** The names +X, −Y and +Z at the ends of the axes. */
    originLabels: boolean;
    /** LDraw colour code for what has the main colour, 16. Null: as the !PREVIEW line of the file says, or else ViewerOptions.color. */
    mainColor: number | null;
    /** Edge lines in the colours LDConfig.ldr gives them, instead of black. */
    coloredLines: boolean;
    /** A cube in the corner that turns the camera, with a button that resets it. */
    viewCube: boolean;
    /** In photo mode, a strip at the bottom to drag sideways, which changes lightAngle. */
    lightDial: boolean;
}

export interface ViewerOptions {
    /** What differs from the usual view at the start and after reset(). */
    view?: Partial<ViewState>;
    background?: THREE.ColorRepresentation;
    /** LDraw colour code of the main model. */
    color?: number;
    /** Called when the camera moves, but not for setCamera(). */
    onCameraChange?: (camera: CameraView) => void;
}

/** Where the camera looks. The same values show the same picture in any viewer of the same size. */
export interface CameraView {
    /** From the target towards the camera, length 1. Y is up. */
    direction: [number, number, number];
    /** The point in the middle of the picture, relative to the centre of the model. */
    target: [number, number, number];
    /** Pixels per LDraw unit. */
    zoom: number;
}

export interface ModelSource extends LibraryOptions {
    main: string;
    /** Contents of LDConfig.ldr. */
    ldconfig: string;
}

/** A part as placed in the model. */
export interface Part {
    /** In the order of the model; stays the same in every view. 0 is the file that was loaded, for what it draws itself. */
    readonly id: number;
    /** As written in the model, like `3001.dat`. */
    readonly file: string;
    /** The first line of its file, like `Brick  2 x  4`. */
    readonly description: string;
    /** LDraw colour code it has in the model. */
    readonly color: number;
    /** The file that places it: the model itself or one of its submodels. */
    readonly submodel: string;
    /** x y z a b c d e f g h i, as on an LDraw line of type 1, from the part to the whole model. */
    readonly matrix: Mat;
}

/** One or more parts, as objects or by id. */
export type Parts = number | Part | Iterable<number | Part>;

export interface PartHit {
    part: Part;
    /** In LDraw units, in the coordinates of the model. */
    point: Vec3;
}

/** Name of each event, and what is in its `detail`. */
export interface ViewerEvents {
    loadstart: { main: string };
    /** The model is ready, and drawn once the canvas has a size. `missing`: files that could not be found. */
    load: { parts: readonly Part[]; missing: string[] };
    /** Nothing could be shown. load() rejects with the same error. */
    error: { error: unknown };
    /** update() or reset() is done. */
    viewchange: { state: Readonly<ViewState> };
    /** The user moved the camera. Not for setCamera(). */
    camerachange: { camera: CameraView };
    /** A click or tap, not the end of a drag. Null beside the model. */
    partclick: { part: Part | null; point: Vec3 | null; pointer: PointerEvent };
    /** The mouse got to another part, or left them all. */
    parthover: { part: Part | null; point: Vec3 | null; pointer: PointerEvent };
    /** A new picture was drawn: the time to move things that are placed with project(). */
    render: Record<string, never>;
}

const INITIAL: ViewState = {
    mode: 'default', shuffle: 0, photo: false, refine: true, clearer: true, haze: 0.12, lightAngle: 0, studLogos: false, texmapFallback: false, origin: false, originWidth: 'auto', originArrows: true, originLabels: true, coloredLines: false,
    viewCube: false, lightDial: false, mainColor: null,
};
/** Changing these leaves the model as it is. */
const REDRAW_ONLY = ['origin', 'originWidth', 'originArrows', 'originLabels', 'refine', 'haze', 'lightAngle', 'viewCube', 'lightDial'];

/**
 * How much of a part's own colour each light shows. In normal mode they add up to at most 1 on any
 * side, so that nothing gets lighter than its official colour.
 */
interface Light {
    /** From everywhere: on top and underneath. Sides get the average. */
    sky: number;
    ground: number;
    /** From the camera, a little from the top left. */
    front: number;
    /** From SUN, with shadows. */
    above: number;
}

const LIGHT: Light = { sky: 0.62, ground: 0.45, front: 0.38, above: 0 };
/**
 * Mostly sun, so that shadows and sides are much darker than what it shines on: that is what makes studs
 * and gaps stand out on a model of one colour. Tops get a little lighter than their official colour.
 * The reflected room adds some more.
 */
const PHOTO_LIGHT: Light = { sky: 0.17, ground: 0.32, front: 0.17, above: 0.9 };
const ROOM = 0.18;
/** High up on the left in the default view, so that the shadows fall to the right. ViewState.lightAngle turns it. */
const SUN = [-0.35, 1.3, 0.45] as const;
/** How much of the canvas a model fills at first. */
const FIT = 0.9;
/** How far the pointer may move in a click, in CSS pixels. */
const CLICK = 5;
/** Pixels across the shadows. Large models need more to have shadows of single studs, but it takes 64 MB. */
const shadowSize = (radius: number) => radius > 500 ? 4096 : 2048;
/** In those pixels. */
const SHADOW_BLUR = 3;
/** How long nothing may change before the picture in photo mode is refined, in milliseconds. */
const REST = 100;

/** 30 degrees up and 45 to the right of the front, as in https://www.ldraw.org/article/398.html */
const STANDARD_VIEW = [1, Math.SQRT2 * Math.tan(Math.PI / 6), 1] as const;
/** Half a turn around x, from LDraw's coordinates to those of three.js. */
const FLIP = new THREE.Quaternion(1, 0, 0, 0);

/** The turn in a !PREVIEW line, in the coordinates of three.js. None for a matrix that does more than turn. */
export function turnOf(preview?: Preview): THREE.Quaternion {
    const turn = new THREE.Quaternion();
    if (preview) {
        const [, , , a, b, c, d, e, f, g, h, i] = preview.matrix;
        const matrix = new THREE.Matrix4().set(a, b, c, 0, d, e, f, 0, g, h, i, 0, 0, 0, 0, 1);
        const [x, y, z] = [0, 1, 2].map((column) => new THREE.Vector3().setFromMatrixColumn(matrix, column));
        const square = [x.dot(y), y.dot(z), z.dot(x), x.length() - 1, y.length() - 1, z.length() - 1].every((v) => Math.abs(v) < 0.01);
        if (square && matrix.determinant() > 0) {
            turn.setFromRotationMatrix(matrix).normalize().premultiply(FLIP).multiply(FLIP.clone().invert());
        }
    }
    return turn;
}

export class LDrawViewer extends EventTarget {
    /** The three.js objects underneath, for what this class has no method for. Call render() after changing something. */
    readonly renderer: THREE.WebGLRenderer;
    readonly scene = new THREE.Scene();
    readonly camera = new THREE.OrthographicCamera();
    readonly controls: OrbitControls;
    /** Put your own three.js objects in here, in LDraw coordinates (-Y is up), then call render(). They stay when a model is loaded. */
    readonly overlay = new THREE.Group();
    private readonly pass: TransparentPass;
    private readonly refiner: Refiner;
    private readonly rounding: Rounding;
    private readonly resizeObserver: ResizeObserver;
    private readonly container: HTMLElement;
    /** Turns LDraw's -Y-is-up into three.js' +Y-is-up, and centres the model. */
    private readonly stage = new THREE.Group();
    private readonly axes = new Axes();
    /** Casts the shadows in photo mode. Stays above the model, or the shadows would slide over it when it turns. */
    private readonly sun = new THREE.DirectionalLight(0xFFFFFF);
    /** Takes the place of the sun while refining. Has shadows too, so that it can use the same shaders. */
    private readonly passLight = new THREE.DirectionalLight(0xFFFFFF);
    private passLights: PassLight[] = [];
    /** Follows the camera, so whichever side is looked at is lit. */
    private readonly headlight = new THREE.DirectionalLight(0xFFFFFF);
    private readonly ambient = new THREE.HemisphereLight(0xFFFFFF, 0xFFFFFF);
    private readonly color: number;

    private readonly initial: ViewState;
    private view: ViewState;
    private cube: ViewCube | null = null;
    private dial: LightDial | null = null;
    private library: Library | null = null;
    /** Kept while the same model is shown, so changing the view is quick. */
    private flattened: PartCache = new Map();
    private readonly geometries = new GeometryCache();
    private main = '';
    /** How the model is turned before the camera looks at it: its !PREVIEW line. */
    private readonly turned = new THREE.Quaternion();
    private colors: ColorTable = new Map();
    private materials: Materials | null = null;
    private model: THREE.Group | null = null;
    private bounds: Bounds | null = null;
    /** All parts in the current view, also hidden ones, and the settings they were built with. */
    private batches: Batch[] = [];
    private batchKey = '';
    private partList: Part[] | null = null;
    private readonly hidden = new Set<number>();
    private readonly recolored = new Map<number, number>();
    /** The model has to be put together again before it is drawn. */
    private partsChanged = false;
    private highlighted: { ids: Set<number>; color: THREE.ColorRepresentation } | null = null;
    private highlightModel: THREE.Group | null = null;
    private highlightChanged = false;
    private readonly paint = {
        certified: new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.55, depthWrite: false, toneMapped: false }),
        other: new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.55, depthWrite: false, toneMapped: false, side: THREE.DoubleSide }),
    };
    /** Picking for every move of the mouse is only worth it when somebody listens. */
    private hoverWanted = false;
    private hovered: number | null = null;
    private hoverFrame = 0;
    private readonly listening = new AbortController();
    private environment: THREE.Texture | null = null;
    private fitted = false;
    /** Half the width and height of the model from the default side, in LDraw units. */
    private readonly extent = new THREE.Vector2(1, 1);
    private disposed = false;
    private frame = 0;
    private restTimer = 0;
    private refineFrame = 0;
    // Bumped on every load and rebuild, so stale async work can tell it was superseded
    private loads = 0;
    private builds = 0;

    constructor(canvas: HTMLCanvasElement, options: ViewerOptions = {}) {
        super();
        this.color = options.color ?? 16;
        this.initial = { ...INITIAL, ...options.view };
        this.view = this.initial;
        this.container = canvas.parentElement ?? canvas;
        this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
        this.pass = new TransparentPass(this.renderer);
        this.refiner = new Refiner(this.renderer);
        this.rounding = new Rounding(this.renderer);
        this.renderer.setPixelRatio(window.devicePixelRatio);
        this.renderer.shadowMap.enabled = true;
        // Asking makes the browser wait for each shader in turn. Set to true when working on them
        this.renderer.debug.checkShaderErrors = false;

        this.scene.background = new THREE.Color(options.background ?? 0xFFFFFF);
        this.axes.visible = false;
        this.stage.add(this.axes, this.overlay);
        for (const light of [this.sun, this.passLight]) {
            light.castShadow = true;
            // The model does not move, so the shadows only change with the model and the angle of the light
            light.shadow.autoUpdate = false;
        }
        this.passLight.visible = false;
        this.headlight.position.set(-0.4, 0.8, 1);
        this.camera.add(this.headlight, this.headlight.target);
        for (const light of [this.sun, this.passLight, this.headlight, this.ambient]) {
            light.layers.enableAll();
        }
        this.scene.add(this.stage, this.camera, this.ambient, this.sun, this.passLight);

        const controls = new CameraControls(this.camera, canvas);
        controls.pivotAt = (x, y) => this.pivotAt(x, y);
        this.controls = controls;
        this.controls.addEventListener('start', () => this.cube?.stop());
        const cameraMoved = () => {
            const camera = this.getCamera();
            options.onCameraChange?.(camera);
            this.emit('camerachange', { camera });
        };
        this.controls.addEventListener('change', () => {
            this.requestRender();
            cameraMoved();
        });
        if (this.container !== canvas) {
            this.cube = new ViewCube(this.container, {
                get: () => this.getCamera(),
                set: (camera) => {
                    this.moveCamera(camera);
                    cameraMoved();
                },
                home: () => this.homeCamera(),
                turned: () => this.turned,
            });
            this.dial = new LightDial(this.container, {
                get: () => this.view.lightAngle,
                set: (lightAngle) => void this.update({ lightAngle }),
            });
        }
        this.resizeObserver = new ResizeObserver(() => {
            this.resize();
            this.drawPending(); // The canvas is blank now, and would be shown like that until the next frame
        });
        this.resizeObserver.observe(this.container);
        this.watchPointer(canvas);
    }

    addEventListener<K extends keyof ViewerEvents>(
        type: K, listener: ((event: CustomEvent<ViewerEvents[K]>) => void) | null, options?: AddEventListenerOptions | boolean,
    ): void;
    addEventListener(type: string, listener: EventListenerOrEventListenerObject | null, options?: AddEventListenerOptions | boolean): void;
    addEventListener(type: string, listener: unknown, options?: AddEventListenerOptions | boolean): void {
        this.hoverWanted ||= type === 'parthover';
        super.addEventListener(type, listener as EventListener, options);
    }

    private emit<K extends keyof ViewerEvents>(type: K, detail: ViewerEvents[K]): void {
        this.dispatchEvent(new CustomEvent(type, { detail }));
    }

    get state(): Readonly<ViewState> {
        return this.view;
    }

    /** The LDraw colour code that the main colour, 16, is shown in now. */
    get mainColor(): number {
        return this.view.mainColor ?? this.library?.get(this.main)?.preview?.color ?? this.color;
    }

    /** Files that were referred to but could not be found. */
    get missing(): string[] {
        return [...(this.library?.missing ?? [])];
    }

    /** Every part in the model, in its order. */
    get parts(): readonly Part[] {
        this.partList ??= this.batches
            .flatMap(({ name, instances }) => {
                const description = this.library?.get(name)?.description ?? '';
                return instances.map(({ id, own, submodel, matrix }): Part => ({ id, file: name, description, color: own.code, submodel, matrix }));
            })
            .sort((a, b) => a.id - b.id);
        return this.partList;
    }

    /** Leave parts out of the picture. The model stays where it is. */
    hide(parts: Parts): void {
        idsOf(parts).forEach((id) => this.hidden.add(id));
        this.changeParts();
    }

    /** Bring back hidden parts, or all of them. */
    show(parts: Parts = [...this.hidden]): void {
        idsOf(parts).forEach((id) => this.hidden.delete(id));
        this.changeParts();
    }

    isHidden(part: number | Part): boolean {
        return this.hidden.has(idOf(part));
    }

    /** Give parts another LDraw colour, or their own again with null. Colours fixed inside a part stay. */
    recolor(parts: Parts, color: number | null): void {
        idsOf(parts).forEach((id) => color === null ? this.recolored.delete(id) : this.recolored.set(id, color));
        this.changeParts();
    }

    /** Lay a colour over these parts and no others. Null or nothing takes it away. */
    highlight(parts: Parts | null = null, color: THREE.ColorRepresentation = 0xFFB000): void {
        const ids = new Set(parts === null ? [] : idsOf(parts));
        this.highlighted = ids.size > 0 ? { ids, color } : null;
        this.highlightChanged = true;
        this.requestRender();
    }

    /** What is at this place in the browser window, as in the clientX and clientY of a mouse event. */
    pick(clientX: number, clientY: number): PartHit | null {
        const hit = this.hitAt(clientX, clientY);
        const part = hit && this.parts.find(({ id }) => id === hit.id);
        return part ? { part, point: hit.point } : null;
    }

    private hitAt(clientX: number, clientY: number): Hit | null {
        const box = this.renderer.domElement.getBoundingClientRect();
        if (!this.model || box.width === 0 || box.height === 0) {
            return null;
        }
        this.camera.updateMatrixWorld();
        const start = new THREE.Vector3(2 * (clientX - box.left) / box.width - 1, 1 - 2 * (clientY - box.top) / box.height, -1);
        const end = start.clone().setZ(1);
        for (const point of [start, end]) {
            this.stage.worldToLocal(point.unproject(this.camera));
        }
        return pickInstance(this.batches, start.toArray(), end.sub(start).normalize().toArray(), (id) => this.hidden.has(id));
    }

    /**
     * What to turn the model around when it is grabbed here. Zoomed in, that is the spot under the pointer, or else what is
     * in the middle of the canvas. With the whole model in view it is the middle of the model, so it does not swing away.
     */
    private pivotAt(clientX: number, clientY: number): THREE.Vector3 | null {
        if (this.camera.zoom * FIT <= this.fitZoom()) {
            return new THREE.Vector3();
        }
        const { left, top, width, height } = this.renderer.domElement.getBoundingClientRect();
        const hit = this.hitAt(clientX, clientY) ?? this.hitAt(left + width / 2, top + height / 2);
        return hit && this.stage.localToWorld(new THREE.Vector3(...hit.point));
    }

    /** Where a point of the model is on the canvas, in CSS pixels from its top left. For labels: see the `render` event. */
    project([x, y, z]: Vec3): { x: number; y: number } {
        const { clientWidth, clientHeight } = this.renderer.domElement;
        this.camera.updateMatrixWorld();
        const point = this.stage.localToWorld(new THREE.Vector3(x, y, z)).project(this.camera);
        return { x: (point.x + 1) / 2 * clientWidth, y: (1 - point.y) / 2 * clientHeight };
    }

    /** The box around parts, along the axes of the model. Null when they draw nothing. */
    boundsOf(parts: Parts): Bounds | null {
        const ids = new Set(idsOf(parts));
        return modelBounds(this.batches.map((batch) => ({ ...batch, instances: batch.instances.filter(({ id }) => ids.has(id)) })));
    }

    /** Draw again in the next frame, after a change to `overlay` or the three.js objects. */
    render(): void {
        this.requestRender();
    }

    setBackground(color: THREE.ColorRepresentation): void {
        (this.scene.background as THREE.Color).set(color);
        this.requestRender();
    }

    /** Load and show a model. Resolves once it is on screen, or superseded by a newer call. */
    async load(source: ModelSource): Promise<void> {
        const current = ++this.loads;
        this.emit('loadstart', { main: source.main });
        try {
            await this.open(source, current);
        } catch (error) {
            if (current === this.loads && !this.disposed) {
                this.emit('error', { error });
            }
            throw error;
        }
        if (current === this.loads && !this.disposed) {
            this.emit('load', { parts: this.parts, missing: this.missing });
        }
    }

    private async open(source: ModelSource, current: number): Promise<void> {
        const library = new Library(source);
        await library.load(source.main);
        if (current !== this.loads || this.disposed) {
            return;
        }
        if (!library.get(source.main)) {
            throw new Error(`Could not load ${source.main}`);
        }
        this.library = library;
        this.flattened = new Map();
        this.batchKey = '';
        this.hidden.clear();
        this.recolored.clear();
        this.highlighted = null;
        this.main = source.main;
        this.turned.copy(turnOf(library.get(source.main)?.preview));
        this.colors = parseColors(source.ldconfig);
        this.materials?.dispose();
        this.materials = new Materials(this.colors, this.requestRender);
        this.fitted = false;
        await this.rebuild();
        // Takes longer than the rest of the switch to photo mode, so have it ready. Safari lacks requestIdleCallback
        const whenIdle = window.requestIdleCallback ?? ((callback: () => void) => setTimeout(callback, 200));
        whenIdle(() => this.prepareEnvironment());
    }

    /** Change any part of how the model is shown. */
    async update(change: Partial<ViewState>): Promise<void> {
        this.view = { ...this.view, ...change };
        if (this.model && Object.keys(change).every((key) => REDRAW_ONLY.includes(key))) {
            this.axes.visible = this.view.origin;
            this.showControls();
            if (change.lightAngle !== undefined && this.view.photo) {
                this.aimLight();
            }
            this.requestRender();
        } else {
            await this.rebuild();
        }
        if (!this.disposed) {
            this.emit('viewchange', { state: this.view });
        }
    }

    /** Back to the default mode, toggles and camera. */
    async reset(): Promise<void> {
        this.fitted = false;
        this.cube?.stop();
        await this.update(this.initial);
    }

    getCamera(): CameraView {
        const { camera, controls } = this;
        return {
            direction: camera.position.clone().sub(controls.target).normalize().toArray(),
            target: controls.target.toArray(),
            zoom: camera.zoom,
        };
    }

    setCamera(view: CameraView): void {
        this.cube?.stop();
        this.moveCamera(view);
    }

    private moveCamera({ direction, target, zoom }: CameraView): void {
        const { camera, controls } = this;
        const distance = camera.position.distanceTo(controls.target);
        controls.target.set(...target);
        camera.position.set(...direction).setLength(distance).add(controls.target);
        camera.lookAt(controls.target);
        camera.zoom = zoom;
        camera.updateProjectionMatrix();
        this.requestRender();
    }

    /** Show the whole model from the default side. */
    fitCamera(): void {
        this.cube?.stop();
        this.fitted = false;
        this.resize();
    }

    /** Where fitCamera() would put the camera. */
    private homeCamera(): CameraView {
        const now = this.getCamera();
        this.fitted = false;
        this.resize();
        const home = this.getCamera();
        this.moveCamera(now);
        return home;
    }

    private showControls(): void {
        if (this.cube) {
            this.cube.visible = this.view.viewCube && this.model !== null;
        }
        if (this.dial) {
            this.dial.visible = this.view.lightDial && this.view.photo && this.model !== null;
        }
    }

    dispose(): void {
        this.disposed = true;
        cancelAnimationFrame(this.frame);
        cancelAnimationFrame(this.hoverFrame);
        this.listening.abort();
        this.stopRefining();
        this.resizeObserver.disconnect();
        this.controls.dispose();
        this.cube?.dispose();
        this.dial?.dispose();
        this.clearModel();
        this.paint.certified.dispose();
        this.paint.other.dispose();
        this.geometries.prune([]);
        this.materials?.dispose();
        this.environment?.dispose();
        this.pass.dispose();
        this.refiner.dispose();
        this.rounding.dispose();
        this.passLight.dispose();
        this.axes.dispose();
        this.sun.dispose();
        this.headlight.dispose();
        // Blank the canvas: the page may hand it to a new viewer, so its context stays alive
        this.renderer.clear();
        this.renderer.dispose();
    }

    private async rebuild(): Promise<void> {
        const { library, materials } = this;
        if (!library || !materials) {
            return;
        }
        const current = ++this.builds;
        const { mode, photo, shuffle, studLogos, texmapFallback, origin } = this.view;
        const raisedLogos = studLogos && photo;
        const color = this.mainColor;
        if (studLogos) {
            await Promise.all(studLogoFiles(library, photo).map((name) => library.load(name)));
            if (current !== this.builds || this.disposed) {
                return;
            }
        }

        const harlequin = mode === 'harlequin' ? shuffle : undefined;
        const key = `${harlequin}|${texmapFallback}|${studLogos}|${raisedLogos}|${color}`;
        if (key !== this.batchKey) {
            this.batches = buildModel(library, this.main, {
                color, harlequin, texmapFallback, studLogos, raisedLogos, parts: this.flattened,
                isTransparent: (code) => lookupColor(this.colors, code).alpha < 255,
            });
            this.batchKey = key;
            this.partList = null;
            this.bounds = modelBounds(this.batches);
        }
        this.assemble();
        this.geometries.prune(this.batches);
        this.place();
        this.axes.visible = origin;
        this.axes.scale.setScalar(this.radius / 2);
        this.resize();
        this.showControls();
        if (this.frame !== 0) {
            this.renderer.compile(this.scene, this.camera); // Starts on all shaders at once
            this.drawPending();
        }
    }

    /** Make the three.js objects for the parts that are shown. */
    private assemble(): void {
        const { library, materials } = this;
        const { mode, photo, coloredLines, clearer } = this.view;
        if (!library || !materials) {
            return;
        }
        this.clearModel();
        this.model = createModelObject(this.shownBatches(), materials, this.geometries, {
            bfc: mode === 'bfc',
            shading: photo ? 'photo' : 'standard',
            coloredLines,
            clearer,
            textureUrl: (name) => library.texture(name),
        });
        this.stage.add(this.model);
        this.light(photo);
        this.partsChanged = false;
        this.highlightChanged = true;
    }

    private shownBatches(): Batch[] {
        const { hidden, recolored } = this;
        if (hidden.size + recolored.size === 0) {
            return this.batches;
        }
        return this.batches.map((batch) => ({
            ...batch,
            instances: batch.instances.filter(({ id }) => !hidden.has(id)).map((instance) => {
                const code = recolored.get(instance.id);
                return code === undefined ? instance : { ...instance, color: { code, edge: false } };
            }),
        })).filter(({ instances }) => instances.length > 0);
    }

    private assembleHighlight(): void {
        this.highlightChanged = false;
        this.clearHighlight();
        const { highlighted, materials, hidden, paint } = this;
        if (!highlighted || !materials) {
            return;
        }
        paint.certified.color.set(highlighted.color);
        paint.other.color.set(highlighted.color);
        const batches = this.batches.map((batch) => ({
            ...batch, instances: batch.instances.filter(({ id }) => highlighted.ids.has(id) && !hidden.has(id)),
        })).filter(({ instances }) => instances.length > 0);
        this.highlightModel = createModelObject(batches, materials, this.geometries, {
            bfc: false, shading: 'standard', coloredLines: false, clearer: false, textureUrl: () => null, paint,
        });
        this.stage.add(this.highlightModel);
    }

    private changeParts(): void {
        this.partsChanged = this.model !== null;
        this.requestRender();
    }

    private clearModel(): void {
        this.clearHighlight();
        if (this.model) {
            this.stage.remove(this.model);
            disposeModelObject(this.model);
            this.model = null;
        }
    }

    private clearHighlight(): void {
        if (this.highlightModel) {
            this.stage.remove(this.highlightModel);
            disposeModelObject(this.highlightModel);
            this.highlightModel = null;
        }
    }

    private watchPointer(canvas: HTMLCanvasElement): void {
        const { signal } = this.listening;
        let pressed: PointerEvent | null = null;
        canvas.addEventListener('pointerdown', (event) => {
            pressed = event.isPrimary && event.button === 0 ? event : null; // A second finger makes it a pinch
        }, { signal });
        canvas.addEventListener('pointerup', (event) => {
            const click = pressed?.pointerId === event.pointerId
                && Math.hypot(event.clientX - pressed.clientX, event.clientY - pressed.clientY) <= CLICK;
            pressed = null;
            if (click) {
                const { part = null, point = null } = this.pick(event.clientX, event.clientY) ?? {};
                this.emit('partclick', { part, point, pointer: event });
            }
        }, { signal });
        const hover = (pointer: PointerEvent, hit: PartHit | null) => {
            const { part = null, point = null } = hit ?? {};
            if ((part?.id ?? null) !== this.hovered) {
                this.hovered = part?.id ?? null;
                this.emit('parthover', { part, point, pointer });
            }
        };
        canvas.addEventListener('pointermove', (event) => {
            if (!this.hoverWanted || event.pointerType === 'touch' || event.buttons !== 0) {
                return;
            }
            cancelAnimationFrame(this.hoverFrame); // Once per picture is enough
            this.hoverFrame = requestAnimationFrame(() => hover(event, this.pick(event.clientX, event.clientY)));
        }, { signal });
        canvas.addEventListener('pointerleave', (event) => {
            cancelAnimationFrame(this.hoverFrame);
            hover(event, null);
        }, { signal });
    }

    private get radius(): number {
        if (!this.bounds) {
            return 1;
        }
        const { min, max } = this.bounds;
        return Math.max(1, Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) / 2);
    }

    private place(): void {
        const { min, max } = this.bounds ?? { min: [0, 0, 0], max: [0, 0, 0] };
        this.stage.quaternion.copy(this.turned).multiply(FLIP);
        this.stage.position.set(min[0] + max[0], min[1] + max[1], min[2] + max[2]).multiplyScalar(-0.5).applyQuaternion(this.stage.quaternion);
        this.stage.updateMatrixWorld();
    }

    private light(photo: boolean): void {
        const { sun, radius } = this;
        if (photo) {
            this.prepareEnvironment();
        }
        this.scene.environment = photo ? this.environment : null;
        this.scene.environmentIntensity = ROOM;
        if (photo) {
            this.model?.traverse((object) => {
                const material = (object as THREE.Mesh).material;
                for (const shiny of [material ?? []].flat()) {
                    if (isMetal(shiny) || isClear(shiny)) {
                        shiny.envMap = this.environment;
                        shiny.envMapIntensity = 0.8;
                        shiny.envMapRotation = this.scene.environmentRotation; // The same one, so it follows aimLight()
                    }
                }
            });
        }
        this.renderer.toneMapping = photo ? THREE.NeutralToneMapping : THREE.NoToneMapping;

        const { ambient, headlight } = this;
        const { sky, ground, front, above } = photo ? PHOTO_LIGHT : LIGHT;
        ambient.intensity = Math.PI;
        ambient.color.setScalar(sky);
        ambient.groundColor.setScalar(ground);
        headlight.intensity = Math.PI * front;
        sun.intensity = Math.PI * above;
        sun.visible = photo;
        this.setShadow(sun.shadow, shadowSize(radius));
        this.setShadow(this.passLight.shadow, 2048); // Enough, as every pass has its pixels elsewhere
        // About one LDraw unit, or the edges of all these shadows show as steps close up
        this.passLight.shadow.radius = THREE.MathUtils.clamp(2048 / (2 * radius), SHADOW_BLUR, 20);
        if (photo) {
            this.aimLight();
        } else {
            this.refiner.free();
            this.rounding.free();
        }
    }

    /** Turn the sun and what is reflected to where lightAngle says. */
    private aimLight(): void {
        const angle = THREE.MathUtils.degToRad(this.view.lightAngle);
        const { sun, scene, materials } = this;
        sun.position.set(...SUN).applyAxisAngle(THREE.Object3D.DEFAULT_UP, angle).setLength(2 * this.radius);
        sun.shadow.needsUpdate = true;
        this.passLights = passLights(sun.position, PHOTO_LIGHT);
        scene.environmentRotation.y = angle;
        if (materials) {
            materials.layers.lampAngle.value = angle;
        }
    }

    private setShadow(shadow: THREE.DirectionalLightShadow, size: number): void {
        const { radius } = this;
        if (shadow.mapSize.x !== size) {
            shadow.mapSize.set(size, size);
            shadow.map?.dispose(); // three.js keeps the old size otherwise
            shadow.map = null;
        }
        shadow.radius = SHADOW_BLUR;
        shadow.camera.left = shadow.camera.bottom = -radius;
        shadow.camera.right = shadow.camera.top = radius;
        shadow.camera.near = 0;
        shadow.camera.far = 4 * radius;
        shadow.normalBias = 3 * radius / size; // One and a half pixels
        shadow.camera.updateProjectionMatrix();
    }

    /** The room that is reflected in photo mode. */
    private prepareEnvironment(): void {
        if (this.environment || this.disposed) {
            return;
        }
        const generator = new THREE.PMREMGenerator(this.renderer);
        const room = new RoomEnvironment();
        // Its floor is as white as the walls, so the front of a shiny part would look the same as its top
        const floor = new THREE.Mesh(new THREE.CircleGeometry(20), new THREE.MeshBasicMaterial({ color: 0x404040 }));
        floor.rotation.x = -Math.PI / 2;
        floor.position.y = -0.8;
        room.add(floor);
        this.environment = generator.fromScene(room, 0.04).texture;
        room.dispose();
        generator.dispose();
    }

    private resize(): void {
        const style = getComputedStyle(this.container);
        const width = this.container.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
        const height = this.container.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
        // Zero while a modal is closed: wait for the observer to report a real size
        if (!this.model || width <= 0 || height <= 0) {
            return;
        }
        const size = this.renderer.getSize(new THREE.Vector2());
        if (size.x !== width || size.y !== height) {
            this.renderer.setSize(width, height); // Also clears the canvas
        }
        this.camera.left = -width / 2;
        this.camera.right = width / 2;
        this.camera.top = height / 2;
        this.camera.bottom = -height / 2;
        if (!this.fitted) {
            this.fit();
        }
        this.camera.updateProjectionMatrix();
        this.requestRender();
    }

    /** The standard view of the !PREVIEW specification, with the whole model in the frame. */
    private fit(): void {
        const { camera, controls, radius } = this;
        const distance = 10 * radius;
        controls.target.set(0, 0, 0);
        camera.position.set(...STANDARD_VIEW).setLength(distance);
        camera.near = 0;
        camera.far = 2 * distance;
        controls.update();
        camera.updateMatrixWorld();

        const extent = this.extent.set(1, 1);
        if (this.bounds) {
            const { min, max } = this.bounds;
            const corner = new THREE.Vector3();
            for (let i = 0; i < 8; i++) {
                corner.set(i & 1 ? max[0] : min[0], i & 2 ? max[1] : min[1], i & 4 ? max[2] : min[2])
                    .applyMatrix4(this.stage.matrixWorld).applyMatrix4(camera.matrixWorldInverse);
                extent.max(new THREE.Vector2(Math.abs(corner.x), Math.abs(corner.y)));
            }
        }
        camera.zoom = this.fitZoom();
        this.fitted = true;
    }

    /** The zoom that shows the whole model from the default side. */
    private fitZoom(): number {
        return FIT * Math.min(this.camera.right / this.extent.x, this.camera.top / this.extent.y);
    }

    private draw(): void {
        this.stopRefining();
        if (this.partsChanged) {
            this.assemble();
        }
        if (this.highlightChanged) {
            this.assembleHighlight();
        }
        this.overlay.traverse(markOverlay); // Whatever was added since
        const { originWidth, originArrows, originLabels } = this.view;
        this.axes.fit(originWidth === 'auto' ? axisWidth(this.camera.zoom) : originWidth, this.camera.zoom, { arrows: originArrows, labels: originLabels });
        this.cube?.draw();
        this.dial?.draw();
        this.materials?.scaleLines(this.camera.zoom, this.renderer.getPixelRatio());
        const { photo, refine, haze } = this.view;
        if (this.materials) {
            this.materials.layers.haze.value = haze;
            this.materials.layers.lampDistance.value = 1.2 * this.radius;
        }
        if (photo && !refine) {
            this.round(true);
        }
        this.pass.render(this.scene, this.camera, this.model, this.materials?.layers ?? null);
        if (this.materials) {
            this.materials.passes.rounding.value = false;
        }
        if (photo && refine && this.model && this.refiner.supported) {
            this.restTimer = window.setTimeout(this.refine, REST);
        }
        this.emit('render', {});
    }

    /** Round the edges of the opaque parts in what is drawn next. */
    private round(again: boolean): void {
        const { scene, camera, model, materials, rounding } = this;
        if (!model || !materials || !rounding.supported || this.view.mode === 'bfc') {
            return;
        }
        const layers = camera.layers.mask;
        camera.layers.set(0);
        materials.passes.rounded.value = rounding.find(scene, camera, model, again);
        camera.layers.mask = layers;
        materials.passes.rounding.value = true;
    }

    private stopRefining(): void {
        clearTimeout(this.restTimer);
        cancelAnimationFrame(this.refineFrame);
        this.refiner.passes = 0;
    }

    /** Add a pass in every frame until the picture is finished. */
    private readonly refine = (): void => {
        this.refineFrame = requestAnimationFrame(() => {
            const { refiner, scene, camera, materials, model } = this;
            if (this.frame !== 0 || !materials) {
                return; // About to be drawn again
            }
            const start = refiner.passes === 0;
            this.pass.render(scene, camera, model, materials.layers, () => {
                if (start) {
                    this.renderer.render(scene, camera);
                    refiner.start();
                    this.round(false);
                    materials.passes.rounding.value = false;
                }
                this.drawPass(this.passLights[refiner.passes], refiner.dim);
                refiner.addPass();
            }, !start);
            if (refiner.passes < PASSES) {
                this.refine();
            }
        });
    };

    /** Draw the opaque parts with another light instead of the sun and the light from everywhere. */
    private drawPass({ direction, strength }: PassLight, dim: number): void {
        const { scene, sun, passLight, ambient } = this;
        const { background } = scene;
        const visible = (pass: boolean) => {
            sun.visible = !pass;
            passLight.visible = pass;
            ambient.intensity = pass ? 0 : Math.PI;
        };
        visible(true);
        passLight.intensity = Math.PI * strength;
        passLight.position.copy(direction).setLength(2 * this.radius);
        passLight.shadow.needsUpdate = true;
        const { passes } = this.materials!;
        passes.dim.value = dim;
        passes.noiseShift.value = 5.588 * this.refiner.passes;
        passes.rounding.value = passes.rounded.value !== null && this.view.mode !== 'bfc';
        scene.background = (background as THREE.Color).clone().multiplyScalar(dim);
        this.renderer.render(scene, this.camera);
        scene.background = background;
        passes.dim.value = 1;
        passes.noiseShift.value = 0;
        passes.rounding.value = false;
        visible(false);
    }

    /** Draw what was asked for now, instead of in the next frame. */
    private drawPending(): void {
        if (this.frame !== 0) {
            cancelAnimationFrame(this.frame);
            this.frame = 0;
            this.draw();
        }
    }

    private readonly requestRender = (): void => {
        if (this.frame === 0 && !this.disposed) {
            this.stopRefining();
            this.frame = requestAnimationFrame(() => {
                this.frame = 0;
                this.draw();
            });
        }
    };
}

const idOf = (part: number | Part): number => typeof part === 'number' ? part : part.id;
const idsOf = (parts: Parts): number[] =>
    typeof parts === 'object' && Symbol.iterator in parts ? Array.from(parts, idOf) : [idOf(parts)];
