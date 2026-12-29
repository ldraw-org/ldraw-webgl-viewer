import 'ldraw-viewer/element'; // Makes <ldraw-viewer> work
import * as THREE from 'three';

const $ = (id) => document.getElementById(id);
const viewer = $('viewer');
let selected = null;

// ---- Events
viewer.addEventListener('load', ({ detail: { parts, missing } }) => {
    $('status').textContent = `${parts.length} parts` + (missing.length ? `, missing: ${missing.join(', ')}` : '');
    $('parts').replaceChildren(...parts.map((part) => {
        const item = document.createElement('li'), button = document.createElement('button');
        button.textContent = part.description || part.file;
        button.title = `${part.file} in ${part.submodel}, colour ${part.color}`;
        button.onclick = () => select(part);
        button.onpointerenter = () => point(part);
        button.onpointerleave = () => point(null);
        item.append(button);
        return item;
    }));
});
viewer.addEventListener('error', ({ detail: { error } }) => $('status').textContent = error.message);
viewer.addEventListener('partclick', ({ detail: { part } }) => select(part));
viewer.addEventListener('parthover', ({ detail: { part } }) => point(part));
for (const type of ['loadstart', 'load', 'error', 'viewchange', 'partclick', 'parthover']) {
    viewer.addEventListener(type, ({ detail }) => {
        const line = document.createElement('li');
        line.textContent = type + ('part' in detail ? ` ${detail.part?.file ?? 'none'}` : '');
        $('log').prepend(line);
    });
}

// ---- Parts
const point = (part) => viewer.highlight(part ?? selected);

function select(part) {
    selected = part;
    viewer.highlight(part);
    $('selection').disabled = !part;
    $('selected').textContent = part ? part.description : 'Click a part';
    $('color').value = '';
    [...$('parts').querySelectorAll('button')].forEach((button, i) => button.setAttribute('aria-pressed', viewer.parts[i] === part));
    $('label').hidden = !part;
    $('label').textContent = part?.file;
    drawBox();
}
$('color').onchange = ({ target }) => viewer.recolor(selected, target.value === '' ? null : Number(target.value));
$('hide').onclick = () => {
    viewer.hide(selected);
    listHidden();
    select(null);
};
$('show').onclick = () => {
    viewer.show();
    listHidden();
};
function listHidden() {
    const buttons = [...$('parts').querySelectorAll('button')];
    buttons.forEach((button, i) => button.classList.toggle('hidden', viewer.viewer.isHidden(viewer.parts[i])));
    $('show').disabled = !buttons.some((button) => button.classList.contains('hidden'));
}

// ---- A label that follows the part, in plain HTML
viewer.addEventListener('render', () => {
    if (selected) {
        const { x, y } = viewer.viewer.project(selected.matrix.slice(0, 3));
        $('label').style.transform = `translate(${x}px, ${y}px) translate(-50%, -150%)`;
    }
});

// ---- Your own three.js objects, in LDraw coordinates
function drawBox() {
    viewer.overlay.clear();
    if (selected && $('box').checked) {
        const { min, max } = viewer.viewer.boundsOf(selected);
        viewer.overlay.add(new THREE.Box3Helper(new THREE.Box3(new THREE.Vector3(...min), new THREE.Vector3(...max)), 0xE0007A));
    }
    viewer.viewer.render();
}
$('box').onchange = drawBox;

// ---- View
$('mode').onchange = ({ target }) => viewer.setAttribute('mode', target.value);
document.querySelectorAll('[data-view]').forEach((box) => {
    box.onchange = () => viewer.update({ [box.dataset.view]: box.checked });
});
