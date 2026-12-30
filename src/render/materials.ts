import * as THREE from 'three';
import type { ColorRef } from '../ldraw/build';
import { lookupColor, type ColorTable } from '../ldraw/colors';
import { projection, type Texmap } from '../ldraw/texmap';
import { passUniforms, refinable } from './refine';
import { clear, layerUniforms, limitToLayer } from './transparency';

export type Shading = 'standard' | 'photo';

/** three.js materials for LDraw colours, created on demand and shared. */
export class Materials {
    readonly layers = layerUniforms();
    readonly passes = passUniforms();
    private readonly lineStrength = { value: 1 };
    private readonly fineLineStrength = { value: 1 };
    private readonly fineLines = new Set<THREE.Material>();
    private readonly cache = new Map<string, THREE.Material>();
    private readonly textures = new Map<string, THREE.Texture>();

    constructor(private readonly colors: ColorTable, private readonly onTextureLoad: () => void) {}

    surface(ref: ColorRef, shading: Shading, side: THREE.Side, texture: { texmap: Texmap; url: string } | null, clearer = false): THREE.Material {
        const key = `s|${clearer}|${ref.code}|${ref.edge}|${shading}|${side}|${JSON.stringify(texture)}`;
        return this.cached(key, () => {
            const color = lookupColor(this.colors, ref.code);
            const opacity = ref.edge ? 1 : color.alpha / 255;
            const common = {
                color: ref.edge ? color.edge : color.value,
                side,
                transparent: opacity < 1,
                opacity,
                depthWrite: opacity === 1,
                forceSinglePass: true, // No need to draw the backs first: transparency.ts sorts every pixel
                // Leave room for the edge lines
                polygonOffset: true,
                polygonOffsetFactor: 1,
                polygonOffsetUnits: 1,
            };
            const material = shading === 'photo'
                ? new THREE.MeshPhysicalMaterial({ ...common, ...finish(color.finish) })
                : new THREE.MeshLambertMaterial(common);
            // Pales bright colours, but without it clear parts disappear into a white background
            material.toneMapped = shading === 'photo' && (isMetal(material) || opacity < 1);
            if (color.luminance > 0) {
                material.emissive.setHex(color.value);
                material.emissiveIntensity = color.luminance / 255;
            }
            if (texture) {
                const { texmap, url } = texture;
                const fullTurn = texmap.method !== 'PLANAR' && texmap.a > 2 * Math.PI - 1e-4;
                applyTexmap(material, texmap, this.texture(url, fullTurn));
            }
            if (material.transparent) {
                // Milky and glowing colours are nearly opaque
                if (clearer && material instanceof THREE.MeshPhysicalMaterial && opacity < 0.75) {
                    material.roughness = 0.08;
                    material.specularIntensity = 1;
                    clear(material, this.layers);
                }
                limitToLayer(material, this.layers);
            } else if (shading === 'photo') {
                refinable(material, this.passes);
            }
            return material;
        });
    }

    isTransparent({ code, edge }: ColorRef): boolean {
        return !edge && lookupColor(this.colors, code).alpha < 255;
    }

    /** One of the fixed colours of the BFC view. */
    flat(color: number, side: THREE.Side): THREE.Material {
        return this.cached(`b|${color}|${side}`, () => new THREE.MeshLambertMaterial({
            color, side, toneMapped: false, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
        }));
    }

    /** Fit the edge lines to the size of the model on screen. */
    scaleLines(zoom: number, pixelRatio: number): void {
        this.lineStrength.value = lineStrength(zoom, pixelRatio);
        this.fineLineStrength.value = fineLineStrength(zoom, pixelRatio);
        this.fineLines.forEach((material) => material.visible = this.fineLineStrength.value > 0.02); // Many, so worth skipping
    }

    line(ref: ColorRef, { conditional, colored, fine }: { conditional: boolean; colored: boolean; fine: boolean }): THREE.Material {
        return this.cached(`l|${ref.code}|${ref.edge}|${conditional}|${colored}|${fine}`, () => {
            const color = lookupColor(this.colors, ref.code);
            const material = new THREE.ShaderMaterial({
                uniforms: {
                    color: { value: new THREE.Color(!ref.edge ? color.value : colored ? color.edge : plainEdge(color.value)) },
                    conditional: { value: conditional },
                    dim: this.passes.dim,
                    strength: fine ? this.fineLineStrength : this.lineStrength,
                },
                // Blended, but still drawn with the opaque parts, before the transparent ones
                blending: THREE.CustomBlending,
                // Keep the picture itself opaque, or the page shows through
                blendSrcAlpha: THREE.ZeroFactor,
                blendDstAlpha: THREE.OneFactor,
                vertexShader: LINE_VERTEX,
                fragmentShader: LINE_FRAGMENT,
            });
            if (fine) {
                this.fineLines.add(material);
            }
            return material;
        });
    }

    dispose(): void {
        this.cache.forEach((material) => material.dispose());
        this.textures.forEach((texture) => texture.dispose());
        this.cache.clear();
        this.textures.clear();
    }

    private cached(key: string, create: () => THREE.Material): THREE.Material {
        let material = this.cache.get(key);
        if (!material) {
            material = create();
            this.cache.set(key, material);
        }
        return material;
    }

    private texture(url: string, repeat: boolean): THREE.Texture {
        const key = `${repeat}|${url}`;
        let texture = this.textures.get(key);
        if (!texture) {
            texture = new THREE.TextureLoader().load(url, this.onTextureLoad, undefined,
                () => console.error('3D viewer: could not load texture ' + url.slice(0, 80)));
            texture.colorSpace = THREE.SRGBColorSpace;
            texture.anisotropy = 8;
            texture.premultiplyAlpha = true; // Keeps the hidden colour of transparent pixels out of the filtering
            texture.wrapS = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
            this.textures.set(key, texture);
        }
        return texture;
    }
}

/**
 * Lines can't be drawn thinner than one pixel, but a pixel at half strength looks like a line half as wide.
 * They get thinner even faster than the model gets smaller, or a large model would be mostly lines.
 * The width is in CSS pixels, so it looks the same on screens with small and large pixels.
 */
export function lineStrength(zoom: number, pixelRatio: number): number {
    const WEAKEST = 0.1;
    return Math.min(1, Math.max(WEAKEST, lineWidth(zoom / 0.6) * pixelRatio));
}

/** For stud logos, whose lines are so close together that they need to be much larger. Too small to read, they go away. */
export function fineLineStrength(zoom: number, pixelRatio: number): number {
    return Math.min(1, lineWidth(zoom / 4) * pixelRatio);
}

const lineWidth = (scale: number) => 0.5 * scale ** 1.5;

/** Black, but grey on parts that are so dark themselves that black would not show. */
export function plainEdge(value: number): number {
    const { r, g, b } = new THREE.Color(value); // Linear
    return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.03 ? 0x808080 : 0x000000;
}

/** Reflections are white, so at full strength they wash out the colour under them. */
const GLOSS = 0.2;

/** Metals show nothing but reflections, so they are lit and tone mapped apart from the rest. */
export const isMetal = (material: THREE.Material): material is THREE.MeshPhysicalMaterial =>
    material instanceof THREE.MeshPhysicalMaterial && material.metalness > 0.5;

function finish(name: string | null): THREE.MeshPhysicalMaterialParameters {
    switch (name?.split(/\s/)[0].toUpperCase()) {
        // Real chrome only reflects, but this room is so even that all sides of a brick would look the same
        case 'CHROME': return { metalness: 0.6, roughness: 0.1 };
        case 'METAL': return { metalness: 0.6, roughness: 0.3 };
        case 'MATTE_METALLIC': return { metalness: 0.6, roughness: 0.55 };
        case 'PEARLESCENT': return { metalness: 0.35, roughness: 0.35, specularIntensity: GLOSS };
        case 'RUBBER': return { metalness: 0, roughness: 0.9, specularIntensity: GLOSS };
        // "MATERIAL GLITTER|SPECKLE ..." draws as its base colour for now
        default: return { metalness: 0, roughness: 0.25, specularIntensity: GLOSS };
    }
}

/**
 * LDraw textures lie on top of the part, whose colour shows through alpha and outside the image.
 * The projection is evaluated for every pixel: corners alone would bend the image on curved
 * surfaces, and have no single angle at a sphere's pole or on the seam behind the texture.
 */
function applyTexmap(material: THREE.Material, texmap: Texmap, texture: THREE.Texture): void {
    const { origin, x, y, z } = projection(texmap);
    const uniforms = {
        texmap: { value: texture },
        texmapOrigin: { value: new THREE.Vector3(...origin) },
        texmapAxes: { value: new THREE.Matrix3().set(...x, ...y, ...z) },
        texmapAngles: { value: new THREE.Vector2(texmap.a, texmap.b) },
    };
    material.defines = { ...material.defines, [`TEXMAP_${texmap.method}`]: 1 };
    material.onBeforeCompile = (shader) => {
        Object.assign(shader.uniforms, uniforms);
        shader.vertexShader = 'attribute vec3 texturePosition;\nvarying vec3 vTexturePosition;\n'
            + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvTexturePosition = texturePosition;');
        shader.fragmentShader = TEXMAP_FRAGMENT
            + shader.fragmentShader.replace('#include <map_fragment>', 'diffuseColor = paintTexmap(diffuseColor);');
    };
    material.customProgramCacheKey = () => 'ldraw-texmap';
}

const TEXMAP_FRAGMENT = /* glsl */`
varying vec3 vTexturePosition;
uniform sampler2D texmap;
uniform vec3 texmapOrigin;
uniform mat3 texmapAxes;
uniform vec2 texmapAngles;
const float FULL_TURN = 6.28318530718;

// How much of a pixel lies within 0..1, so that the image's border is not jagged
float texmapCoverage(float t, float width) {
    return clamp(min(t, 1.0 - t) / max(width, 1e-6) + 0.5, 0.0, 1.0);
}

vec4 paintTexmap(vec4 base) {
    vec3 d = texmapAxes * (vTexturePosition - texmapOrigin);
    #ifdef TEXMAP_PLANAR
    vec2 uv = vec2(d.x, 1.0 - d.y);
    #else
    vec2 uv = vec2(0.5 + atan(d.x, d.z) / texmapAngles.x, d.y);
    #ifdef TEXMAP_SPHERICAL
    uv.y = 0.5 + atan(d.y, length(d.xz)) / texmapAngles.y;
    #endif
    #endif
    vec2 dx = dFdx(uv), dy = dFdy(uv);
    #ifndef TEXMAP_PLANAR
    // The angle jumps by a full turn behind the texture: take that out of its rate of change
    float turn = FULL_TURN / texmapAngles.x;
    dx.x -= turn * round(dx.x / turn);
    dy.x -= turn * round(dy.x / turn);
    #endif
    vec2 width = abs(dx) + abs(dy);
    float coverage = texmapCoverage(uv.y, width.y);
    #ifndef TEXMAP_PLANAR
    if (texmapAngles.x < FULL_TURN - 1e-4) // All the way round has no left or right border
    #endif
    coverage *= texmapCoverage(uv.x, width.x);
    vec4 texel = textureGrad(texmap, uv, dx, dy);
    // Undo premultiplyAlpha, which applies to the sRGB values
    vec3 color = sRGBTransferEOTF(vec4(min(sRGBTransferOETF(texel).rgb / max(texel.a, 1e-4), 1.0), 1.0)).rgb;
    float alpha = texel.a * coverage;
    return vec4(mix(base.rgb, color, alpha), max(base.a, alpha));
}
`;

// Conditional lines are drawn when both control points are on the same side of the line
// on screen. https://library.ldraw.org/documentation/ldraw-file-format
const LINE_VERTEX = /* glsl */`
attribute mat4 instance;
uniform bool conditional; // Not a define: one shader less to compile
attribute vec3 other;
attribute vec3 control1;
attribute vec3 control2;
vec2 onScreen(mat4 m, vec3 p) { vec4 clip = m * vec4(p, 1.0); return clip.xy / clip.w; }
void main() {
    mat4 m = projectionMatrix * modelViewMatrix * instance;
    gl_Position = m * vec4(position, 1.0);
    if (!conditional) {
        return;
    }
    // Both ends must reach the same answer, also when rounding decides it: use the same order
    vec3 d = other - position;
    bool isFirst = d.x != 0.0 ? d.x > 0.0 : d.y != 0.0 ? d.y > 0.0 : d.z > 0.0;
    vec2 a = onScreen(m, isFirst ? position : other);
    vec2 along = onScreen(m, isFirst ? other : position) - a;
    vec2 normal = vec2(-along.y, along.x);
    if (dot(normal, onScreen(m, control1) - a) * dot(normal, onScreen(m, control2) - a) < 0.0) {
        gl_Position = vec4(2.0, 2.0, 2.0, 1.0); // Outside the view: clipped away
    }
}`;

const LINE_FRAGMENT = /* glsl */`
uniform vec3 color;
uniform float strength;
uniform float dim;
void main() {
    gl_FragColor = vec4(color * dim, strength);
    #include <colorspace_fragment>
}`;
