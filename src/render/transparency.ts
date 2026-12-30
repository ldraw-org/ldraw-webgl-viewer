import * as THREE from 'three';

/**
 * Transparent surfaces have to be blended from back to front. Sorting objects or triangles cannot do that
 * for surfaces that surround each other, and lets them jump when their order changes, so sort every pixel
 * instead ("depth peeling"): first store the depth of the nearest surface, the one behind it, and so on.
 * Then draw all surfaces once per layer, farthest layer first, keeping only the pixels of that layer.
 */

/** Whatever lies behind these layers is hardly visible, and drawn unsorted as the last one. */
const LAYERS = 8;
/** Objects on this three.js layer are drawn by TransparentPass. */
const TRANSPARENT = 1;
/** And these on top of everything. */
const OVERLAY = 2;

export interface LayerUniforms {
    layerFront: { value: THREE.Texture | null };
    layerBack: { value: THREE.Texture | null };
    /** Whether there is a limit in front and at the back. */
    layerLimits: { value: THREE.Vector2 };
    /** For clear(): whether to draw what the surface adds, instead of what it lets through. */
    adding: { value: boolean };
    /** For clear(): how much of what is behind a surface is covered by its colour, 0 to 1. */
    haze: { value: number };
    /** For clear(): distance from the middle of the model to the lights it mirrors. */
    lampDistance: { value: number };
    /** How far they are turned around the model, in radians. */
    lampAngle: { value: number };
    /** And how much they lighten a surface that faces the camera, 0 to 1. Slanted ones get up to twice as much. */
    lampStrength: { value: number };
}

export const layerUniforms = (): LayerUniforms => ({
    layerFront: { value: null },
    layerBack: { value: null },
    layerLimits: { value: new THREE.Vector2() },
    adding: { value: false },
    haze: { value: 0 },
    lampDistance: { value: 1 },
    lampAngle: { value: 0 },
    lampStrength: { value: 0.16 },
});

const LAYER_TEST = /* glsl */`
uniform highp sampler2D layerFront;
uniform highp sampler2D layerBack;
uniform vec2 layerLimits;
bool outsideLayer() {
    const float ROUNDING = 2e-6; // Of the depth range
    ivec2 pixel = ivec2(gl_FragCoord.xy);
    return (layerLimits.x > 0.0 && gl_FragCoord.z <= texelFetch(layerFront, pixel, 0).r + ROUNDING)
        || (layerLimits.y > 0.0 && gl_FragCoord.z > texelFetch(layerBack, pixel, 0).r + ROUNDING);
}
`;

/** Make a transparent material draw only the current layer. */
export function limitToLayer(material: THREE.Material, uniforms: LayerUniforms): void {
    const before = material.onBeforeCompile, key = material.customProgramCacheKey();
    material.onBeforeCompile = (shader, renderer) => {
        before.call(material, shader, renderer);
        Object.assign(shader.uniforms, uniforms);
        shader.fragmentShader = LAYER_TEST
            + shader.fragmentShader.replace('#include <clipping_planes_fragment>', 'if (outsideLayer()) discard;');
    };
    material.customProgramCacheKey = () => `${key}|layer`;
}

/**
 * Make a transparent material look like clear plastic: it filters what is behind it by its colour, and only adds
 * reflections and a little haze. Ordinary blending covers it with the colour instead, which makes clear parts look like fog.
 * One surface takes two steps, as WebGL can't multiply and add at once. (As in Kinebrick Studio, but a little lighter.)
 */
export function clear(material: THREE.MeshPhysicalMaterial, uniforms: LayerUniforms): void {
    material.userData.clear = true;
    material.toneMapped = false;
    material.blending = THREE.CustomBlending;
    // Keep the picture itself opaque, or the page shows through
    material.blendSrcAlpha = THREE.ZeroFactor;
    material.blendDstAlpha = THREE.OneFactor;
    const before = material.onBeforeCompile, key = material.customProgramCacheKey();
    material.onBeforeCompile = (shader, renderer) => {
        before.call(material, shader, renderer);
        const { adding, haze, lampDistance, lampAngle, lampStrength } = uniforms;
        Object.assign(shader.uniforms, { adding, haze, lampDistance, lampAngle, lampStrength });
        shader.fragmentShader = CLEAR_UNIFORMS + LAMPS + shader.fragmentShader.replace('#include <colorspace_fragment>', CLEAR);
    };
    material.customProgramCacheKey = () => `${key}|clear`;
}

export const isClear = (material: THREE.Material): material is THREE.MeshPhysicalMaterial => material.userData.clear === true;

const CLEAR_UNIFORMS = 'uniform bool adding;\nuniform float haze;\nuniform float lampDistance;\nuniform float lampAngle;\nuniform float lampStrength;\n';

/**
 * Tall lamps in a circle around the model, as mirrored by a surface. A flat pane mirrors a single direction of a
 * room far away, which is one even tone. These are so close that their edges run across it, and move when it turns.
 * Few and faint: more of them look like stripes on the part, and brighter ones hide its shape.
 */
const LAMPS = /* glsl */`
float lamps(vec3 viewPosition, vec3 viewNormal) {
    mat3 toWorld = transpose(mat3(viewMatrix));
    vec3 from = toWorld * (viewPosition - viewMatrix[3].xyz) / lampDistance;
    vec3 ray = toWorld * reflect(vec3(0.0, 0.0, -1.0), viewNormal);
    // Where the ray leaves the circle
    float a = max(dot(ray.xz, ray.xz), 1e-3), b = dot(from.xz, ray.xz), c = min(dot(from.xz, from.xz) - 1.0, 0.0);
    vec3 hit = from + ray * (sqrt(b * b - a * c) - b) / a;
    float wave = cos(5.0 * (atan(hit.z, hit.x) + lampAngle) + 2.0 * clamp(hit.y, -4.0, 4.0)); // Leaning, or it looks like a frame
    float blur = max(fwidth(wave), 0.06);
    // Tubes and studs would get a stripe for every lamp
    float calm = 1.0 - 0.8 * smoothstep(0.05, 0.3, blur);
    return calm * smoothstep(0.6 - blur, 0.6 + blur, wave);
}
`;

const CLEAR = /* glsl */`
// A print on it is not transparent
float cover = mix(haze, 1.0, clamp((diffuseColor.a - opacity) / max(1.0 - opacity, 1e-3), 0.0, 1.0));
float facing = max(abs(normal.z), 1e-3);
if (adding) {
    float mirrored = 0.04 + 0.96 * pow(1.0 - facing, 5.0);
    vec3 shine = 0.4 * totalSpecular + totalEmissiveRadiance + 0.03 * totalDiffuse;
    // Added to sRGB values, where the exact 1 / 2.4 would make faint reflections much too bright
    vec3 added = min(pow(shine, vec3(1.0 / 1.5)), 0.35) + lampStrength * (1.0 + min(2.0 * mirrored, 1.0)) * lamps(-vViewPosition, normal);
    gl_FragColor = vec4(mix(added, sRGBTransferOETF(vec4(outgoingLight, 1.0)).rgb, cover), 1.0);
} else {
    // The more slanted, the longer the way through the wall, and the more is reflected: that outlines the part
    vec3 wall = mix(diffuse, vec3(1.0), 0.3) * 0.96;
    vec3 through = pow(wall, vec3(min(1.0 / facing, 3.0))) * (0.96 - 0.96 * pow(1.0 - facing, 5.0));
    gl_FragColor = vec4(sRGBTransferOETF(vec4(through, 1.0)).rgb * (1.0 - cover), 1.0);
}
`;

export function markTransparent(object: THREE.Object3D): void {
    object.layers.set(TRANSPARENT);
}

export function markOverlay(object: THREE.Object3D): void {
    object.layers.set(OVERLAY);
}

export class TransparentPass {
    private targets: THREE.WebGLRenderTarget[] = [];
    private readonly depthMaterials = new Map<THREE.Side, THREE.Material>();
    private readonly size = new THREE.Vector2();

    constructor(private readonly renderer: THREE.WebGLRenderer) {}

    /**
     * Draw the scene, whose lights must be on all layers.
     * @param opaque draws everything that is not transparent, when that takes more than drawing the scene
     * @param still whether neither the camera nor the model has changed since the last time
     */
    render(
        scene: THREE.Scene, camera: THREE.Camera, model: THREE.Object3D | null, uniforms: LayerUniforms | null,
        opaque?: () => void, still = false,
    ): void {
        const { renderer } = this;
        const meshes: THREE.Mesh[] = [];
        model?.traverse((object) => {
            if (object instanceof THREE.Mesh && object.layers.isEnabled(TRANSPARENT)) {
                meshes.push(object);
            }
        });
        const transparent = meshes.length > 0 && uniforms !== null;
        if (!transparent) {
            this.free();
        }
        if (!transparent && !opaque) {
            camera.layers.enableAll();
            renderer.render(scene, camera);
            return;
        }

        camera.layers.set(0);
        opaque ? opaque() : renderer.render(scene, camera);

        const { background } = scene;
        scene.background = null; // Or it is cleared again
        renderer.autoClear = false;
        if (transparent) {
            camera.layers.set(TRANSPARENT);
            this.drawLayers(scene, camera, meshes, uniforms, still);
        }
        camera.layers.set(OVERLAY);
        renderer.render(scene, camera);

        renderer.autoClear = true;
        scene.background = background;
        camera.layers.enableAll();
    }

    private drawLayers(scene: THREE.Scene, camera: THREE.Camera, meshes: THREE.Mesh[], uniforms: LayerUniforms, still: boolean): void {
        const { renderer } = this;
        if (this.resize() || !still) {
            this.findLayers(scene, camera, meshes, uniforms);
        }
        const materials = [...new Set(meshes.map(({ material }) => material as THREE.Material))];
        const clear = materials.filter(isClear), others = materials.filter((material) => !isClear(material));
        for (let layer = LAYERS - 1; layer >= 0; layer--) {
            this.limit(uniforms, layer, layer < LAYERS - 1);
            clear.forEach((material) => {
                material.blendSrc = THREE.ZeroFactor;
                material.blendDst = THREE.SrcColorFactor;
            });
            renderer.render(scene, camera);
            if (clear.length === 0) {
                continue;
            }
            uniforms.adding.value = true;
            clear.forEach((material) => {
                material.blendSrc = THREE.OneFactor;
                material.blendDst = THREE.OneMinusSrcColorFactor;
            });
            others.forEach((material) => material.visible = false);
            renderer.render(scene, camera);
            others.forEach((material) => material.visible = true);
            uniforms.adding.value = false;
        }
    }

    private findLayers(scene: THREE.Scene, camera: THREE.Camera, meshes: THREE.Mesh[], uniforms: LayerUniforms): void {
        const { renderer } = this;
        renderer.autoClear = true;
        const materials = meshes.map((mesh) => mesh.material);
        for (const mesh of meshes) {
            mesh.material = this.depthMaterial((mesh.material as THREE.Material).side, uniforms);
        }
        this.targets.forEach((target, i) => {
            this.limit(uniforms, i, false);
            renderer.setRenderTarget(target);
            renderer.render(scene, camera);
        });
        renderer.setRenderTarget(null);

        meshes.forEach((mesh, i) => mesh.material = materials[i]);
        renderer.autoClear = false;
    }

    dispose(): void {
        this.free();
        this.depthMaterials.forEach((material) => material.dispose());
        this.depthMaterials.clear();
    }

    private limit({ layerFront, layerBack, layerLimits }: LayerUniforms, layer: number, back: boolean): void {
        layerFront.value = layer > 0 ? this.targets[layer - 1].depthTexture : null;
        layerBack.value = back ? this.targets[layer].depthTexture : null;
        layerLimits.value.set(layer > 0 ? 1 : 0, back ? 1 : 0);
    }

    /** Whether the layers have to be found again. */
    private resize(): boolean {
        const { x, y } = this.renderer.getDrawingBufferSize(this.size);
        if (this.targets[0]?.width === x && this.targets[0].height === y) {
            return false;
        }
        this.free();
        this.targets = Array.from({ length: LAYERS - 1 }, () => new THREE.WebGLRenderTarget(x, y, {
            format: THREE.RedFormat, // Unused, so as small as possible
            depthTexture: new THREE.DepthTexture(x, y, THREE.UnsignedIntType),
        }));
        return true;
    }

    private free(): void {
        for (const target of this.targets) {
            target.depthTexture?.dispose();
            target.dispose();
        }
        this.targets = [];
    }

    private depthMaterial(side: THREE.Side, uniforms: LayerUniforms): THREE.Material {
        let material = this.depthMaterials.get(side) as THREE.ShaderMaterial | undefined;
        if (!material) {
            material = new THREE.ShaderMaterial({
                side,
                colorWrite: false,
                vertexShader: 'void main() {\n#include <begin_vertex>\n#include <project_vertex>\n}',
                fragmentShader: `${LAYER_TEST}void main() { if (outsideLayer()) discard; gl_FragColor = vec4(1.0); }`,
            });
            this.depthMaterials.set(side, material);
        }
        Object.assign(material.uniforms, uniforms); // Each model has its own
        return material;
    }
}
