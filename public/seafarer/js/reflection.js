import * as THREE from 'three';

// Note: Planar mirror image of the ship (after three's Reflector), rendered from a camera mirrored in the mean sea surface.
// Note: Only objects on layer 1 are drawn; an oblique near plane cuts away everything below the water.
export const REFLECT_LAYER = 1;
// Note: Objects on layer 2 are drawn into the straight-on image the water refracts.
export const REFRACT_LAYER = 2;

export class ShipReflection {
  constructor(renderer, scale = 0.5) {
    this.renderer = renderer;
    this.scale = scale;
    this.rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false });
    this.camera = new THREE.PerspectiveCamera();
    this.camera.layers.set(REFLECT_LAYER);
    this.matrix = new THREE.Matrix4();
    this.y = 0;
    this._n = new THREE.Vector3(0, 1, 0);
    this._p = new THREE.Vector3();
    this._eye = new THREE.Vector3();
    this._look = new THREE.Vector3();
    this._rot = new THREE.Matrix4();
    this._plane = new THREE.Plane();
    this._clip = new THREE.Vector4();
    this._q = new THREE.Vector4();
    this._size = new THREE.Vector2();
  }

  // Note: Mirrors the camera in the plane y = planeY and renders the reflected layer into the target.
  update(scene, camera, planeY) {
    const r = this.renderer, cam = this.camera, n = this._n;
    r.getDrawingBufferSize(this._size);
    const w = Math.max(1, Math.round(this._size.x * this.scale)), h = Math.max(1, Math.round(this._size.y * this.scale));
    if (this.rt.width !== w || this.rt.height !== h) this.rt.setSize(w, h);
    this.y = planeY;
    this._eye.setFromMatrixPosition(camera.matrixWorld);
    this._p.set(this._eye.x, planeY, this._eye.z);
    const view = this._eye.clone().sub(this._p);
    // Note: Under the surface there is nothing to mirror.
    if (view.y <= 0) { this.clear(); return; }
    this._rot.extractRotation(camera.matrixWorld);
    this._look.set(0, 0, -1).applyMatrix4(this._rot).add(this._eye);
    const mirrored = this._p.clone().sub(this._eye).reflect(n).negate().add(this._p);
    const target = this._p.clone().sub(this._look).reflect(n).negate().add(this._p);
    cam.position.copy(mirrored);
    cam.up.set(0, 1, 0).applyMatrix4(this._rot).reflect(n);
    cam.lookAt(target);
    cam.far = camera.far;
    cam.updateMatrixWorld();
    cam.projectionMatrix.copy(camera.projectionMatrix);
    this.matrix.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
    this.matrix.multiply(cam.projectionMatrix).multiply(cam.matrixWorldInverse);
    // Note: Oblique near plane on the water surface (Lengyel), so the submerged hull stays out of the mirror.
    this._plane.setFromNormalAndCoplanarPoint(n, this._p).applyMatrix4(cam.matrixWorldInverse);
    const c = this._clip.set(this._plane.normal.x, this._plane.normal.y, this._plane.normal.z, this._plane.constant);
    const e = cam.projectionMatrix.elements, q = this._q;
    q.x = (Math.sign(c.x) + e[8]) / e[0];
    q.y = (Math.sign(c.y) + e[9]) / e[5];
    q.z = -1;
    q.w = (1 + e[10]) / e[14];
    c.multiplyScalar(2 / c.dot(q));
    e[2] = c.x; e[6] = c.y; e[10] = c.z + 1; e[14] = c.w;
    const prev = r.getRenderTarget(), autoShadow = r.shadowMap.autoUpdate;
    const clear = new THREE.Color(), alpha = r.getClearAlpha();
    r.getClearColor(clear);
    r.shadowMap.autoUpdate = false;
    r.setRenderTarget(this.rt);
    r.setClearColor(0x000000, 0);
    r.clear();
    r.render(scene, cam);
    r.setRenderTarget(prev);
    r.setClearColor(clear, alpha);
    r.shadowMap.autoUpdate = autoShadow;
  }

  clear() {
    const r = this.renderer, prev = r.getRenderTarget();
    const clear = new THREE.Color(), alpha = r.getClearAlpha();
    r.getClearColor(clear);
    r.setRenderTarget(this.rt);
    r.setClearColor(0x000000, 0);
    r.clear();
    r.setRenderTarget(prev);
    r.setClearColor(clear, alpha);
  }
}

// Note: The ship seen straight through the surface: its colour and depth from the main camera, so the water can show
// Note: the submerged hull, dimmed and tinted by the path the light takes through the sea.
export class ShipRefraction {
  constructor(renderer, scale = 1) {
    this.renderer = renderer;
    this.scale = scale;
    const depth = new THREE.DepthTexture(1, 1, THREE.FloatType);
    this.rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false, depthTexture: depth });
    this.layer = REFRACT_LAYER;
    this._size = new THREE.Vector2();
  }

  update(scene, camera) {
    const r = this.renderer;
    r.getDrawingBufferSize(this._size);
    const w = Math.max(1, Math.round(this._size.x * this.scale)), h = Math.max(1, Math.round(this._size.y * this.scale));
    if (this.rt.width !== w || this.rt.height !== h) this.rt.setSize(w, h);
    const mask = camera.layers.mask;
    camera.layers.set(this.layer);
    const prev = r.getRenderTarget(), autoShadow = r.shadowMap.autoUpdate;
    const clear = new THREE.Color(), alpha = r.getClearAlpha();
    r.getClearColor(clear);
    r.shadowMap.autoUpdate = false;
    r.setRenderTarget(this.rt);
    r.setClearColor(0x000000, 0);
    r.clear();
    r.render(scene, camera);
    r.setRenderTarget(prev);
    r.setClearColor(clear, alpha);
    r.shadowMap.autoUpdate = autoShadow;
    camera.layers.mask = mask;
  }
}
