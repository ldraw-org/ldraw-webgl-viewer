import { expect, it } from 'vitest';

// Everything index.blade.php touches. If the page starts using more, add it here first.
it('provides the globals the library page uses', async () => {
    await import('../src/compat');
    const { LDR, LDrawOrg } = globalThis as any;
    expect(LDR.Options).toHaveProperty('bgColor');
    expect(LDR.Colors).toHaveProperty('envMapPrefix');
    expect(LDR.Colors).toHaveProperty('textureMaterialPrefix');
    for (const method of [
        'default_mode', 'togglePhysicalRendering', 'harlequin_mode', 'bfc_mode',
        'toggleStudLogos', 'toggleOrigin', 'toggleTexmapFallback', 'dispose',
    ]) {
        expect(LDrawOrg.Model.prototype[method], method).toBeTypeOf('function');
    }

    const url = 'data:text/plain,0 !COLOUR Black CODE 0 VALUE %23000000 EDGE %23FFFFFF';
    await new Promise<void>((resolve, reject) => LDR.Colors.load(resolve, reject, url));
    await new Promise((resolve) => LDR.Colors.load(() => {}, resolve, 'http://127.0.0.1:1/ldconfig.ldr'));
});
