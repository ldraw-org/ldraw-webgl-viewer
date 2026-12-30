/**
 * The viewer as an HTML tag. Importing this file is enough to use it:
 *
 *   <ldraw-viewer src="/webgl/part/123" main="3001.dat"></ldraw-viewer>
 */
import { fetchSource } from './sources';
import { LDrawViewer, type Mode, type ModelSource, type Parts, type ViewerEvents, type ViewState } from './viewer';

const SOURCE = ['src', 'main', 'library', 'ldconfig'];
const TOGGLES: Record<string, 'photo' | 'studLogos' | 'origin' | 'coloredLines' | 'texmapFallback' | 'viewCube' | 'lightDial'> = {
    'photo': 'photo', 'stud-logos': 'studLogos', 'origin': 'origin', 'colored-lines': 'coloredLines', 'texture-fallback': 'texmapFallback',
    'view-cube': 'viewCube', 'light-dial': 'lightDial',
};
/** These are on without the attribute. */
const SWITCHES: Record<string, 'originArrows' | 'originLabels'> = { 'no-origin-arrows': 'originArrows', 'no-origin-labels': 'originLabels' };
const EVENTS: (keyof ViewerEvents)[] = ['loadstart', 'load', 'error', 'viewchange', 'camerachange', 'partclick', 'render'];

// The size comes from the page: a rule for `ldraw-viewer` there goes before :host
const STYLE = ':host{display:block;height:400px}:host([hidden]){display:none}div{width:100%;height:100%;overflow:hidden}canvas{display:block;outline-offset:-2px}';

export class LDrawViewerElement extends HTMLElement {
    static readonly observedAttributes = [...SOURCE, 'mode', 'background', 'main-color', ...Object.keys(TOGGLES), ...Object.keys(SWITCHES)];

    private current: LDrawViewer | null = null;
    /** Set by load(), so that it is shown again when the tag is moved to another place in the page. */
    private given: ModelSource | null = null;
    private sourceChanged = false;
    private requests = 0;

    /** Everything the viewer can do. There is one as long as the tag is in the page. */
    get viewer(): LDrawViewer {
        if (!this.current) {
            throw new Error('<ldraw-viewer> is not in the page, or the browser has no WebGL');
        }
        return this.current;
    }

    get parts() { return this.viewer.parts; }
    get state() { return this.viewer.state; }
    get overlay() { return this.viewer.overlay; }
    update(change: Partial<ViewState>): Promise<void> { return this.viewer.update(change); }
    reset(): Promise<void> { return this.viewer.reset(); }
    hide(parts: Parts): void { this.viewer.hide(parts); }
    show(parts?: Parts): void { this.viewer.show(parts); }
    recolor(parts: Parts, color: number | null): void { this.viewer.recolor(parts, color); }
    highlight(...args: Parameters<LDrawViewer['highlight']>): void { this.viewer.highlight(...args); }

    /** Show a model from JavaScript, instead of the one in `src`. */
    load(source: ModelSource): Promise<void> {
        this.given = source;
        this.requests++;
        return this.viewer.load(source);
    }

    addEventListener<K extends keyof ViewerEvents>(
        type: K, listener: ((event: CustomEvent<ViewerEvents[K]>) => void) | null, options?: AddEventListenerOptions | boolean,
    ): void;
    addEventListener<K extends keyof HTMLElementEventMap>(
        type: Exclude<K, keyof ViewerEvents>, listener: (event: HTMLElementEventMap[K]) => void, options?: AddEventListenerOptions | boolean,
    ): void;
    addEventListener(type: string, listener: EventListenerOrEventListenerObject | null, options?: AddEventListenerOptions | boolean): void;
    addEventListener(type: string, listener: unknown, options?: AddEventListenerOptions | boolean): void {
        super.addEventListener(type, listener as EventListener, options);
        if (type === 'parthover' && !this.hoverWanted) {
            this.hoverWanted = true;
            this.current?.addEventListener(type, this.forward);
        }
    }

    connectedCallback(): void {
        if (this.current) {
            return; // Only moved
        }
        const root = this.shadowRoot ?? this.attachShadow({ mode: 'open' });
        root.innerHTML = `<style>${STYLE}</style><div><canvas></canvas></div>`;
        try {
            this.current = new LDrawViewer(root.querySelector('canvas')!, {
                background: this.getAttribute('background') ?? undefined,
                view: { viewCube: this.hasAttribute('view-cube'), lightDial: this.hasAttribute('light-dial') }, // Stay after reset()
            });
        } catch (error) {
            root.innerHTML = '<slot></slot>'; // What the page has between the tags
            // Later, so that a script that has just made this tag can still start listening
            queueMicrotask(() => this.dispatchEvent(new CustomEvent('error', { detail: { error } })));
            return;
        }
        EVENTS.forEach((type) => this.current!.addEventListener(type, this.forward));
        if (this.hoverWanted) {
            this.current.addEventListener('parthover', this.forward);
        }
        const view: Partial<ViewState> = { mode: this.mode, mainColor: this.mainColor };
        for (const [name, key] of Object.entries(TOGGLES)) {
            view[key] = this.hasAttribute(name);
        }
        for (const [name, key] of Object.entries(SWITCHES)) {
            view[key] = !this.hasAttribute(name);
        }
        this.run(this.current.update(view));
        if (this.given) {
            this.run(this.current.load(this.given));
        } else {
            this.loadSoon();
        }
    }

    disconnectedCallback(): void {
        // Moving a tag takes it out and puts it back at once
        queueMicrotask(() => {
            if (!this.isConnected && this.current) {
                const { current } = this;
                this.current = null;
                this.requests++;
                current.dispose();
                current.renderer.forceContextLoss(); // A page can only have a few
            }
        });
    }

    attributeChangedCallback(name: string, before: string | null, value: string | null): void {
        if (!this.current || before === value) {
            return;
        }
        if (SOURCE.includes(name)) {
            this.given = null;
            this.loadSoon();
        } else if (name === 'background') {
            this.current.setBackground(value ?? 0xFFFFFF);
        } else if (name === 'mode') {
            this.run(this.current.update({ mode: this.mode }));
        } else if (name === 'main-color') {
            this.run(this.current.update({ mainColor: this.mainColor }));
        } else if (name in SWITCHES) {
            this.run(this.current.update({ [SWITCHES[name]]: value === null }));
        } else {
            this.run(this.current.update({ [TOGGLES[name]]: value !== null }));
        }
    }

    private hoverWanted = false;

    private get mode(): Mode {
        const mode = this.getAttribute('mode');
        return mode === 'harlequin' || mode === 'bfc' ? mode : 'default';
    }

    private get mainColor(): number | null {
        const code = this.getAttribute('main-color')?.trim();
        return code && !Number.isNaN(Number(code)) ? Number(code) : null;
    }

    private readonly forward = (event: Event): void => {
        this.dispatchEvent(new CustomEvent(event.type, { detail: (event as CustomEvent).detail }));
    };

    /** Once, however many attributes change together. */
    private loadSoon(): void {
        if (!this.sourceChanged) {
            this.sourceChanged = true;
            queueMicrotask(() => {
                this.sourceChanged = false;
                this.run(this.loadAttributes());
            });
        }
    }

    private async loadAttributes(): Promise<void> {
        const src = this.getAttribute('src'), { current } = this;
        if (!src || !current || this.given) {
            return;
        }
        const request = ++this.requests;
        let source: ModelSource;
        try {
            source = await fetchSource(src, {
                main: this.getAttribute('main') ?? undefined,
                library: this.getAttribute('library')?.split(/\s+/).filter(Boolean),
                ldconfig: this.getAttribute('ldconfig') ?? undefined,
            });
        } catch (error) {
            if (request === this.requests) {
                this.dispatchEvent(new CustomEvent('error', { detail: { error } }));
            }
            throw error;
        }
        if (request === this.requests) {
            await current.load(source);
        }
    }

    /** The page gets an `error` event; this is for whoever looks at the console. */
    private run(work: Promise<void>): void {
        work.catch((error) => console.error('<ldraw-viewer>', error));
    }
}

declare global {
    interface HTMLElementTagNameMap { 'ldraw-viewer': LDrawViewerElement }
}

if (!customElements.get('ldraw-viewer')) {
    customElements.define('ldraw-viewer', LDrawViewerElement);
}
