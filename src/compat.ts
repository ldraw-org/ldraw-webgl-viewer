/**
 * Drop-in replacement for the buildinginstructions.js scripts on library.ldraw.org.
 *
 * Provides exactly what resources/views/components/3d-viewer/index.blade.php uses: the
 * globals LDR and LDrawOrg. Nothing else should depend on this file.
 */
import { LDrawViewer, type Mode } from './viewer';

interface ModelOptions {
    idToUrl: (id: string) => string[];
    idToTextureUrl: (id: string) => string;
}

let ldconfig = '';

const LDR = {
    Options: { bgColor: 0xFFFFFF },
    Colors: {
        // Set by the page, but not needed: reflections are generated
        envMapPrefix: '',
        textureMaterialPrefix: '',
        load(onLoad: () => void, onError?: (error: unknown) => void, url = 'ldconfig.ldr'): void {
            fetch(url)
                .then((response) => {
                    if (!response.ok) {
                        throw new Error('HTTP ' + response.status);
                    }
                    return response.text();
                })
                .then((text) => {
                    ldconfig = text;
                    onLoad();
                })
                .catch((error) => onError?.(error));
        },
    },
};

class Model {
    private readonly viewer: LDrawViewer;

    constructor(canvas: HTMLCanvasElement, main: string, options: ModelOptions) {
        this.viewer = new LDrawViewer(canvas, { background: LDR.Options.bgColor });
        this.run(this.viewer.load({
            main,
            ldconfig,
            resolveFile: options.idToUrl,
            resolveTexture: options.idToTextureUrl,
        }).then(() => {
            if (this.viewer.missing.length > 0) {
                console.warn('3D viewer: missing files', this.viewer.missing);
            }
        }));
    }

    default_mode(): void { this.run(this.viewer.reset()); }
    /** Other colours every time. */
    harlequin_mode(): void {
        this.run(this.viewer.update({ mode: 'harlequin', shuffle: this.viewer.state.shuffle + 1 + Math.floor(Math.random() * 1e6) }));
    }
    bfc_mode(): void { this.setMode('bfc'); }
    togglePhysicalRendering(): void { this.toggle('photo'); }
    toggleStudLogos(): void { this.toggle('studLogos'); }
    toggleOrigin(): void { this.toggle('origin'); }
    toggleTexmapFallback(): void { this.toggle('texmapFallback'); }
    /** Not in buildinginstructions.js' page script: for buttons of their own. */
    toggleColoredLines(): void { this.toggle('coloredLines'); }
    toggleRefine(): void { this.toggle('refine'); }
    dispose(): void { this.viewer.dispose(); }

    private setMode(mode: Mode): void {
        this.run(this.viewer.update({ mode }));
    }

    private toggle(key: 'photo' | 'studLogos' | 'origin' | 'texmapFallback' | 'coloredLines' | 'refine'): void {
        this.run(this.viewer.update({ [key]: !this.viewer.state[key] }));
    }

    private run(work: Promise<void>): void {
        work.catch((error) => console.error('3D viewer:', error));
    }
}

Object.assign(globalThis, { LDR, LDrawOrg: { Model } });
