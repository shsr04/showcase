/** The desk with its drawers as a 3D model. Units are free, a drawer front is one unit high. */
import * as THREE from "../vendor/three.module.js";
import { numeral } from "./logic.js";

const FRONT = 1;
const GAP = 0.07;
const FRAME = 0.12;
const BODY_DEPTH = 0.62;
const BOX_DEPTH = 1.5;
const TRAVEL = 1.3;
const PEEK = 0.07;
const PITCH = 0.5;
const DISTANCE = 44;
const HOVER_MS = 140;
const GLOW = { idle: 0.45, hover: 0.85, open: 1.15 };
const NEON = [0x00d5ff, 0xff1fb4];
const DISK_COLORS = [0x1d2f63, 0x6d1b57, 0x1f5a4b, 0x5b4a16];

const ease = (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);

function roundedRect(width, height, radius) {
    const shape = new THREE.Shape();
    const x = width / 2;
    const y = height / 2;
    shape.moveTo(-x + radius, -y);
    shape.lineTo(x - radius, -y);
    shape.quadraticCurveTo(x, -y, x, -y + radius);
    shape.lineTo(x, y - radius);
    shape.quadraticCurveTo(x, y, x - radius, y);
    shape.lineTo(-x + radius, y);
    shape.quadraticCurveTo(-x, y, -x, y - radius);
    shape.lineTo(-x, -y + radius);
    shape.quadraticCurveTo(-x, -y, -x + radius, -y);
    return shape;
}

/** Plate with a bevelled edge. Its back lies on z = 0. */
function bevelled(shape, depth, bevel) {
    const geometry = new THREE.ExtrudeGeometry(shape, {
        depth: depth - bevel * 2, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelOffset: -bevel, bevelSegments: 3, curveSegments: 6,
    });
    geometry.translate(0, 0, bevel);
    return geometry;
}

const LETTERS = {
    I: { width: 0.09, points: [[0, 0], [0.09, 0], [0.09, 1], [0, 1]] },
    V: { width: 0.5, points: [[0.2, 0], [0.3, 0], [0.5, 1], [0.39, 1], [0.25, 0.22], [0.11, 1], [0, 1]] },
    X: { width: 0.5, points: [[0, 0], [0.12, 0], [0.25, 0.36], [0.38, 0], [0.5, 0], [0.31, 0.5], [0.5, 1], [0.38, 1], [0.25, 0.64], [0.12, 1], [0, 1], [0.19, 0.5]] },
};

/** Outlines of a Roman numeral, centred on the origin. */
function numeralHoles(text, height) {
    const space = 0.15;
    const letters = [...text].map((sign) => LETTERS[sign]);
    const total = letters.reduce((sum, letter) => sum + letter.width, 0) + space * (letters.length - 1);
    let left = -total / 2;
    const holes = letters.map(({ width, points }) => {
        const path = new THREE.Path(points.map(([x, y]) => new THREE.Vector2((left + x) * height, (y - 0.5) * height)));
        path.closePath();
        left += width + space;
        return path;
    });
    return { holes, width: total * height };
}

/** Fine horizontal scratches for the metal. */
function brushedTexture() {
    const image = document.createElement("canvas");
    image.width = 256;
    image.height = 256;
    const context = image.getContext("2d");
    context.fillStyle = "#a8a8a8";
    context.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 2600; i++) {
        const tone = 130 + Math.random() * 110;
        context.fillStyle = `rgba(${tone}, ${tone}, ${tone}, 0.2)`;
        context.fillRect(Math.random() * 356 - 100, Math.floor(Math.random() * 256), 60 + Math.random() * 190, 1);
    }
    const texture = new THREE.CanvasTexture(image);
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(0.5, 1.6);
    texture.anisotropy = 8;
    return texture;
}

/** Soft spot of light, bright in the middle. */
function haloTexture() {
    const image = document.createElement("canvas");
    image.width = 128;
    image.height = 128;
    const context = image.getContext("2d");
    const gradient = context.createRadialGradient(64, 64, 0, 64, 64, 64);
    gradient.addColorStop(0, "rgba(255, 255, 255, 1)");
    gradient.addColorStop(0.35, "rgba(255, 255, 255, 0.32)");
    gradient.addColorStop(1, "rgba(255, 255, 255, 0)");
    context.fillStyle = gradient;
    context.fillRect(0, 0, 128, 128);
    return new THREE.CanvasTexture(image);
}

/** Small studio that the metal reflects. */
function createReflections(renderer) {
    const studio = new THREE.Scene();
    studio.background = new THREE.Color(0x10131f);
    const panel = (color, power, width, height, position) => {
        const mesh = new THREE.Mesh(
            new THREE.PlaneGeometry(width, height),
            new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power), side: THREE.DoubleSide }),
        );
        mesh.position.set(...position);
        mesh.lookAt(0, 0, 0);
        studio.add(mesh);
    };
    panel(0xf0f3ff, 6, 12, 2, [0, 6, 3]);
    panel(0xc9d2ea, 1.3, 12, 1, [0, 2.6, 8]);
    panel(0x5fdcff, 5, 2, 5, [-7, 1.5, 3]);
    panel(0xff4fd0, 4, 2, 5, [7, 1.5, 3]);
    panel(0x6f86c0, 2, 12, 1.4, [0, -2.4, 7]);
    const generator = new THREE.PMREMGenerator(renderer);
    const texture = generator.fromScene(studio, 0.03, 0.1, 40, { size: 64 }).texture;
    generator.dispose();
    studio.traverse((part) => {
        part.geometry?.dispose();
        part.material?.dispose();
    });
    return texture;
}

/**
 * Draws the desk. `counts` holds the number of diskettes per drawer.
 * Throws when WebGL is missing. Calls `onLost` when the context is lost.
 */
export function createDeskScene({ canvas, counts, onLost }) {
    const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, preserveDrawingBuffer: true });
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    renderer.shadowMap.enabled = true;
    renderer.localClippingEnabled = true;
    renderer.setClearColor(0x000000, 0);

    const scene = new THREE.Scene();
    scene.environment = createReflections(renderer);
    const camera = new THREE.PerspectiveCamera(10, 1, 20, 70);
    const hidden = new THREE.Plane(new THREE.Vector3(0, 0, 1), BODY_DEPTH - 0.04);
    const brushed = brushedTexture();
    const halo = haloTexture();
    const metal = (color, roughness, metalness = 0.9) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
    const clipped = (material) => Object.assign(material, { clippingPlanes: [hidden], side: THREE.DoubleSide });
    const materials = {
        body: Object.assign(metal(0x4a5166, 0.7, 0.6), { roughnessMap: brushed }),
        front: new THREE.MeshPhysicalMaterial({
            color: 0x5a6379, roughness: 0.62, metalness: 0.75, roughnessMap: brushed, bumpMap: brushed, bumpScale: 0.06, clearcoat: 0.3, clearcoatRoughness: 0.35,
        }),
        plate: metal(0x1c2336, 0.32),
        chrome: metal(0xd5e0f2, 0.16, 1),
        box: clipped(metal(0x3d465e, 0.5, 0.6)),
        rail: clipped(metal(0xa9b8d6, 0.24, 1)),
        floor: clipped(new THREE.MeshStandardMaterial({ color: 0x1a2340, roughness: 0.7, metalness: 0.3 })),
        disks: DISK_COLORS.map((color) => clipped(new THREE.MeshStandardMaterial({ color, roughness: 0.5, metalness: 0.15 }))),
        label: clipped(new THREE.MeshStandardMaterial({ color: 0xc9d8ec, roughness: 0.8 })),
        shutter: clipped(metal(0xb4c0d6, 0.3, 1)),
        bodyNeon: new THREE.MeshStandardMaterial({ color: 0x000000, emissive: NEON[1], emissiveIntensity: 0.9 }),
    };

    const key = new THREE.DirectionalLight(0xfff6ea, 3);
    key.position.set(-3, 8, 9);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 1024);
    key.shadow.bias = -0.0006;
    key.shadow.normalBias = 0.02;
    const rim = new THREE.DirectionalLight(0x37c8ff, 1.4);
    rim.position.set(8, 3, -4);
    const inside = new THREE.PointLight(NEON[0], 0, 4, 1.6);
    scene.add(key, key.target, rim, inside, new THREE.HemisphereLight(0xb4c0e0, 0x0a0716, 0.4));

    let model = null;
    let drawers = [];
    let unit = 0;
    let frame = 0;
    let gone = false;
    let ready = false;
    let hovered = null;
    let size = { width: 0, height: 0 };
    const motions = new Map();
    const state = counts.map(() => ({ open: 0, peek: 0, isOpen: false, contents: true }));

    const add = (parent, geometry, material, x = 0, y = 0, z = 0) => {
        const mesh = new THREE.Mesh(geometry, material);
        mesh.position.set(x, y, z);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        parent.add(mesh);
        return mesh;
    };
    const box = (parent, material, width, height, depth, x, y, z) => add(parent, new THREE.BoxGeometry(width, height, depth), material, x, y, z);

    function buildContents(count, width) {
        const contents = new THREE.Group();
        const columns = width > 2 ? 2 : 1;
        const rows = Math.ceil(count / columns);
        const wide = Math.min(0.72, (width - 0.3) / columns - 0.1);
        for (let i = 0; i < count; i++) {
            const disk = new THREE.Group();
            box(disk, materials.disks[(i * 3) % materials.disks.length], wide, 0.66, 0.045, 0, 0.33, 0);
            box(disk, materials.shutter, wide * 0.5, 0.17, 0.055, 0, 0.56, 0);
            box(disk, materials.label, wide * 0.78, 0.26, 0.052, 0, 0.2, 0);
            const column = i % columns;
            disk.position.set((column - (columns - 1) / 2) * (width / columns - 0.06), 0.1, -0.2 - Math.floor(i / columns) * ((BOX_DEPTH - 0.5) / Math.max(1, rows)));
            disk.rotation.set(-0.24, 0, ((i * 37) % 7 - 3) * 0.012);
            contents.add(disk);
        }
        return contents;
    }

    function buildDrawer(index, width) {
        const drawer = new THREE.Group();
        const neon = new THREE.MeshStandardMaterial({ color: 0x000000, emissive: NEON[0], emissiveIntensity: GLOW.idle });

        // Note: The front is cut open so the lit numeral lies deeper than the metal.
        const cut = numeralHoles(numeral(index + 1), 0.4);
        const plateWidth = Math.max(0.72, cut.width + 0.34);
        const plateShape = roundedRect(plateWidth, 0.54, 0.07);
        plateShape.holes.push(...cut.holes);
        const front = add(drawer, bevelled(roundedRect(width, FRONT, 0.07), 0.13, 0.035), materials.front, 0, FRONT / 2, 0);
        front.userData.isFront = true;
        add(drawer, bevelled(plateShape, 0.05, 0.006), materials.plate, 0, 0.66, 0.13);
        box(drawer, neon, cut.width + 0.1, 0.44, 0.012, 0, 0.66, 0.137);

        const grip = Math.min(1.5, width * 0.5);
        const bar = add(drawer, new THREE.CapsuleGeometry(0.052, grip, 6, 18), materials.chrome, 0, 0.27, 0.3);
        bar.rotation.z = Math.PI / 2;
        for (const side of [-1, 1]) {
            const post = add(drawer, new THREE.CylinderGeometry(0.036, 0.05, 0.18, 14), materials.chrome, side * grip * 0.42, 0.27, 0.21);
            post.rotation.x = Math.PI / 2;
            box(drawer, neon, 0.035, 0.52, 0.025, side * (width / 2 - 0.13), 0.55, 0.135);
            for (const y of [0.12, 0.9]) {
                const screw = add(drawer, new THREE.CylinderGeometry(0.03, 0.03, 0.02, 12), materials.chrome, side * (width / 2 - 0.25), y, 0.135);
                screw.rotation.x = Math.PI / 2;
            }
        }
        box(drawer, neon, width - 0.5, 0.035, 0.025, 0, 0.075, 0.135);

        const glow = new THREE.MeshBasicMaterial({
            color: NEON[0], map: halo, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending,
        });
        const shine = (wide, high, x, y) => {
            const mesh = add(drawer, new THREE.PlaneGeometry(wide, high), glow, x, y, 0.2);
            mesh.castShadow = false;
            mesh.receiveShadow = false;
        };
        shine(width * 1.05, 0.5, 0, 0.09);
        shine(cut.width + 0.8, 0.9, 0, 0.66);
        shine(0.34, 1, -width / 2 + 0.13, 0.55);
        shine(0.34, 1, width / 2 - 0.13, 0.55);

        const inner = width - 0.14;
        box(drawer, materials.floor, inner, 0.04, BOX_DEPTH, 0, 0.08, -BOX_DEPTH / 2);
        box(drawer, materials.box, inner, 0.74, 0.045, 0, 0.45, -BOX_DEPTH);
        for (const side of [-1, 1]) {
            box(drawer, materials.box, 0.045, 0.74, BOX_DEPTH, side * inner / 2, 0.45, -BOX_DEPTH / 2);
            box(drawer, materials.rail, 0.035, 0.09, BOX_DEPTH, side * (inner / 2 + 0.03), 0.42, -BOX_DEPTH / 2);
        }
        const contents = buildContents(counts[index], inner);
        drawer.add(contents);
        return { group: drawer, neon, glow, contents, width };
    }

    function buildModel(drawerWidth) {
        const group = new THREE.Group();
        const count = counts.length;
        const total = count * drawerWidth + (count - 1) * GAP + FRAME * 2;
        const middle = -BODY_DEPTH / 2;
        const top = add(group, bevelled(roundedRect(total + 0.12, BODY_DEPTH + 0.2, 0.06), 0.1, 0.03), materials.body, 0, FRONT + GAP, middle + 0.04);
        top.rotation.x = -Math.PI / 2;
        box(group, materials.body, total, 0.09, BODY_DEPTH + 0.08, 0, -0.09, middle);
        box(group, materials.body, total, FRONT + 0.16, 0.04, 0, FRONT / 2, -BODY_DEPTH);
        box(group, materials.bodyNeon, total - 0.2, 0.028, 0.02, 0, -0.09, 0.045);
        for (let i = 0; i <= count; i++) {
            const edge = i === 0 || i === count;
            const x = -total / 2 + FRAME + i * (drawerWidth + GAP) - (i === count ? GAP - FRAME / 2 : i === 0 ? FRAME / 2 : GAP / 2);
            box(group, materials.body, edge ? FRAME : GAP * 0.8, FRONT + 0.14, BODY_DEPTH, x, FRONT / 2, middle - 0.01);
        }
        drawers = counts.map((_, i) => {
            const drawer = buildDrawer(i, drawerWidth);
            drawer.x = -total / 2 + FRAME + drawerWidth / 2 + i * (drawerWidth + GAP);
            drawer.group.position.x = drawer.x;
            group.add(drawer.group);
            return drawer;
        });
        group.userData.total = total;
        return group;
    }

    function disposeModel() {
        model?.traverse((part) => part.geometry?.dispose());
        drawers.forEach(({ neon, glow }) => [neon, glow].forEach((material) => material.dispose()));
        model?.removeFromParent();
    }

    /** Bounds in projection space of everything that can ever be visible. */
    function reach() {
        const x = model.userData.total / 2 + 0.06;
        const corner = drawers.length ? drawers[0].x - drawers[0].width / 2 : -x;
        const points = [
            [-x, FRONT + GAP + 0.1, -BODY_DEPTH - 0.06], [x, FRONT + GAP + 0.1, -BODY_DEPTH - 0.06], [-x, FRONT + GAP + 0.1, 0.1], [-x, -0.14, 0.1],
            [corner, 0, TRAVEL + 0.13], [-corner, 0, TRAVEL + 0.13], [corner, FRONT, TRAVEL + 0.13],
        ].map((point) => new THREE.Vector3(...point).project(camera));
        return new THREE.Box3().setFromPoints(points);
    }

    /** Points the camera so the desk with an open drawer fills the canvas, and picks the drawer width for that. */
    function fit() {
        const { width, height } = size;
        let drawerWidth = 3;
        for (let round = 0; round < 6; round++) {
            disposeModel();
            model = buildModel(drawerWidth);
            scene.add(model);
            camera.aspect = width / height;
            camera.position.set(0, Math.sin(PITCH) * DISTANCE, Math.cos(PITCH) * DISTANCE);
            camera.lookAt(0, 0, 0);
            camera.updateProjectionMatrix();
            camera.updateMatrixWorld(true);
            const bounds = reach();
            const scale = 1.96 / (bounds.max.y - bounds.min.y);
            const fill = (bounds.max.x - bounds.min.x) * scale / 1.98;
            const shift = -(bounds.max.y + bounds.min.y) / 2 * scale;
            camera.projectionMatrix.premultiply(new THREE.Matrix4().set(scale, 0, 0, 0, 0, scale, 0, shift, 0, 0, 1, 0, 0, 0, 0, 1));
            camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
            unit = drawerWidth;
            if (Math.abs(fill - 1) < 0.004) break;
            drawerWidth = Math.max(0.9, drawerWidth / fill);
        }
        const half = model.userData.total / 2 + 0.6;
        Object.assign(key.shadow.camera, { left: -half, right: half, top: 3, bottom: -3, near: 1, far: 26 });
        key.shadow.camera.updateProjectionMatrix();
    }

    function pose() {
        let light = 0;
        state.forEach(({ open, peek, contents }, i) => {
            const drawer = drawers[i];
            drawer.group.position.z = open * TRAVEL + peek * PEEK * (1 - open);
            drawer.contents.visible = contents && open > 0;
            drawer.neon.emissiveIntensity = GLOW.idle + (GLOW.hover - GLOW.idle) * peek * (1 - open) + (GLOW.open - GLOW.idle) * open;
            drawer.glow.opacity = 0.1 + 0.16 * peek * (1 - open) + 0.3 * open;
            if (open > light) {
                light = open;
                inside.position.set(drawer.x, 0.75, drawer.group.position.z - 0.5);
            }
        });
        inside.intensity = light * 2.2;
    }

    /** Asks for one new picture. Several calls before the next frame share it. */
    function draw() {
        if (ready && !gone) frame ||= requestAnimationFrame(tick);
    }

    function tick(now) {
        frame = 0;
        for (const [name, motion] of [...motions]) {
            motion.start ??= now;
            const t = Math.min(1, (now - motion.start) / motion.ms);
            motion.apply(motion.from + (motion.to - motion.from) * ease(t));
            if (t === 1) {
                motions.delete(name);
                motion.done();
            }
        }
        pose();
        renderer.render(scene, camera);
        if (motions.size) draw();
    }

    function move(name, from, to, ms, apply) {
        end(name);
        if (gone || ms <= 0 || from === to) {
            apply(to);
            draw();
            return Promise.resolve();
        }
        return new Promise((done) => {
            motions.set(name, { from, to, ms, apply, done });
            draw();
        });
    }

    function end(name) {
        const motion = motions.get(name);
        if (!motion) return;
        motions.delete(name);
        motion.apply(motion.to);
        motion.done();
    }

    function finish() {
        const names = [...motions.keys()];
        names.forEach(end);
        if (names.length) draw();
    }

    /** Screen rectangle around corner points of one drawer. */
    function rect(index, corners) {
        const drawer = drawers[index];
        pose();
        drawer.group.updateMatrixWorld(true);
        const xs = [];
        const ys = [];
        for (const corner of corners) {
            const point = drawer.group.localToWorld(new THREE.Vector3(...corner)).project(camera);
            xs.push((point.x + 1) / 2 * size.width);
            ys.push((1 - point.y) / 2 * size.height);
        }
        const left = Math.min(...xs);
        const top = Math.min(...ys);
        return { left, top, width: Math.max(...xs) - left, height: Math.max(...ys) - top };
    }

    function resize() {
        const width = canvas.clientWidth;
        const height = canvas.clientHeight;
        if (gone || !width || !height || (width === size.width && height === size.height)) return;
        size = { width, height };
        renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
        renderer.setSize(width, height, false);
        fit();
        draw();
    }

    function dispose() {
        if (gone) return;
        gone = true;
        cancelAnimationFrame(frame);
        finish();
        canvas.removeEventListener("webglcontextlost", lose);
        disposeModel();
        [scene.environment, brushed, halo].forEach((texture) => texture.dispose());
        Object.values(materials).flat().forEach((material) => material.dispose());
        renderer.dispose();
    }

    function lose() {
        dispose();
        onLost();
    }

    canvas.addEventListener("webglcontextlost", lose);

    return {
        canvas,
        resize,
        finish,
        dispose,
        /** Builds the model and compiles its shaders in the background. Resolves to false if the context was lost. */
        async warmUp() {
            resize();
            await renderer.compileAsync(scene, camera);
            ready = true;
            draw();
            return !gone;
        },
        slide(index, open, ms) {
            const drawer = state[index];
            drawer.isOpen = open;
            return move(`slide ${index}`, drawer.open, open ? 1 : 0, ms, (value) => {
                drawer.open = value;
            });
        },
        setHover(index) {
            if (index === hovered) return;
            hovered = index;
            state.forEach((drawer, i) => {
                const to = i === index ? 1 : 0;
                if (drawer.peek !== to) move(`peek ${i}`, drawer.peek, to, HOVER_MS, (value) => {
                    drawer.peek = value;
                });
            });
        },
        showContents(index, visible) {
            state[index].contents = visible;
            draw();
        },
        frontRect(index) {
            const x = unit / 2;
            return rect(index, [[-x, 0, 0.13], [x, 0, 0.13], [-x, FRONT, 0.13], [x, FRONT, 0.13]]);
        },
        mouthRect(index) {
            const x = unit / 2 - 0.1;
            const back = Math.max(-BOX_DEPTH, -BODY_DEPTH - state[index].open * TRAVEL + 0.6);
            return rect(index, [[-x, 0.8, 0], [x, 0.8, 0], [-x, 0.8, back], [x, 0.8, back]]);
        },
    };
}
