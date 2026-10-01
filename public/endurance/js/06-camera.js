'use strict';
/* ==== 06-camera.js ==== */
window.__halcyonFile = "06-camera.js";
{ try {
// Note: camera state, projection, frustum planes and mode hooks (walk / intro / observe).
H.camera = (() => {
  const C = H.C, v3 = H.v3, m4 = H.m4;
  const cam = {
    mode: 'observe',
    override: null,
    pos: [0, 0, 0],
    forward: [1, 0, 0],
    up: [0, 1, 0],
    right: [0, 0, 1],
    fovY: 62 * C.DEG,
    walkFovY: 62 * C.DEG,
    near: C.CAM_NEAR,
    aspect: 16 / 9,
    bob: true,
    view: m4.create(),
    proj: m4.create(),
    viewProj: m4.create(),
    invViewProj: m4.create(),
    planes: new Float64Array(20),
    zone: 'ring',
    zoneId: 1,
    observeDist: 6200,
  };
  const tA = [0, 0, 0], tB = [0, 0, 0], tC = [0, 0, 0];

  cam.setMode = (mode) => {
    if (mode !== 'walk' && mode !== 'intro' && mode !== 'observe') { H.error('camera.setMode: unknown mode ' + mode); return; }
    const prev = cam.mode;
    if (prev === mode) return;
    cam.mode = mode;
    if (mode === 'walk') cam.override = null;
    H.events.emit('camera-mode', { mode, prev });
  };

  // Note: default inertial orbit used in observe mode when no module sets an override.
  cam.defaultObserve = (out) => {
    out = out || { pos: [0, 0, 0], forward: [0, 0, 0], up: [0, 1, 0], fovY: 40 * C.DEG };
    const t = H.time.real;
    const ph = H.time.orbitPhase;
    // Note: inertial camera direction slightly off the anti-planet line, so Calliope-3 fills the background behind the station.
    const b = 0.33 + 0.05 * Math.sin(t * 0.02), d = cam.observeDist;
    v3.set(tA, -Math.cos(ph) * Math.cos(b), -Math.sin(ph) * Math.cos(b) + 0.12, Math.sin(b));
    v3.normalize(tA, tA);
    v3.scale(tA, tA, d);
    v3.rotateY(out.pos, tA, -H.time.spin);
    v3.normalize(out.forward, v3.negate(tB, out.pos));
    v3.set(out.up, 0, 1, 0);
    out.fovY = 40 * C.DEG;
    return out;
  };
  const obs = { pos: [0, 0, 0], forward: [0, 0, 0], up: [0, 1, 0], fovY: 40 * C.DEG };

  cam.update = (alpha = 1) => {
    const P = H.player;
    if (cam.mode === 'walk' || !P) {
      if (P) {
        P.eyeInterpolated(alpha, cam.pos);
        // Note: the view frame uses the eased view up (platform up while attached); the heading is re-projected onto it.
        const up = P.viewUp || P.up;
        const f = v3.addScaled(tC, P.forward, up, -v3.dot(P.forward, up));
        if (v3.len(f) < 1e-5) v3.copy(f, P.forward);
        v3.normalize(f, f);
        const cp = Math.cos(P.pitch), sp = Math.sin(P.pitch);
        cam.forward[0] = f[0] * cp + up[0] * sp; cam.forward[1] = f[1] * cp + up[1] * sp; cam.forward[2] = f[2] * cp + up[2] * sp;
        cam.up[0] = up[0] * cp - f[0] * sp; cam.up[1] = up[1] * cp - f[1] * sp; cam.up[2] = up[2] * cp - f[2] * sp;
        if (cam.bob && P.grounded) {
          const ph = P.bobPhase, amp = Math.min(1, P.speed / 7);
          const b = Math.sin(ph * 2) * 0.022 * amp;
          cam.pos[0] += up[0] * b; cam.pos[1] += up[1] * b; cam.pos[2] += up[2] * b;
        }
      }
      cam.fovY = cam.walkFovY;
    } else {
      const o = cam.override || (cam.mode === 'observe' ? cam.defaultObserve(obs) : null);
      if (o) {
        v3.copy(cam.pos, o.pos);
        v3.normalize(cam.forward, o.forward);
        if (o.up) v3.copy(cam.up, o.up); else v3.set(cam.up, 0, 1, 0);
        if (o.fovY) cam.fovY = o.fovY;
      } else if (P) {
        P.eyeInterpolated(alpha, cam.pos);
      }
    }
    v3.normalize(cam.right, v3.cross(cam.right, cam.forward, cam.up));
    cam.zone = H.zone.at(cam.pos);
    cam.zoneId = H.zone.IDS[cam.zone];
  };

  cam.computeMatrices = (aspect) => {
    cam.aspect = aspect;
    m4.lookRotation(cam.view, cam.forward, cam.up);
    if (H.gl.reversedZ) m4.perspectiveReversedInf(cam.proj, cam.fovY, aspect, cam.near);
    else m4.perspectiveInf(cam.proj, cam.fovY, aspect, cam.near);
    m4.multiply(cam.viewProj, cam.proj, cam.view);
    m4.invert(cam.invViewProj, cam.viewProj);
    cam.extractPlanes(cam.viewProj, cam.planes, true);
  };

  // Note: planes (a, b, c, d) normalized, camera-relative; withNear adds the near plane as the 5th.
  cam.extractPlanes = (m, out, withNear) => {
    for (let i = 0; i < 4; i++) {
      const row = i >> 1, sg = i & 1 ? -1 : 1;
      out[i * 4] = m[3] + sg * m[row];
      out[i * 4 + 1] = m[7] + sg * m[4 + row];
      out[i * 4 + 2] = m[11] + sg * m[8 + row];
      out[i * 4 + 3] = m[15] + sg * m[12 + row];
    }
    if (withNear) {
      const sg = H.gl.reversedZ ? -1 : 1;
      out[16] = m[3] + sg * m[2]; out[17] = m[7] + sg * m[6]; out[18] = m[11] + sg * m[10]; out[19] = m[15] + sg * m[14];
    } else { out[16] = 0; out[17] = 0; out[18] = 0; out[19] = 1; }
    for (let i = 0; i < 20; i += 4) {
      const l = Math.hypot(out[i], out[i + 1], out[i + 2]) || 1;
      out[i] /= l; out[i + 1] /= l; out[i + 2] /= l; out[i + 3] /= l;
    }
    return out;
  };

  // Note: sphere test against camera-relative planes; c is an absolute station position.
  cam.sphereInPlanes = (planes, c, r, origin) => {
    const x = c[0] - origin[0], y = c[1] - origin[1], z = c[2] - origin[2];
    for (let i = 0; i < 20; i += 4) {
      if (planes[i] * x + planes[i + 1] * y + planes[i + 2] * z + planes[i + 3] < -r) return false;
    }
    return true;
  };
  cam.isVisible = (c, r) => cam.sphereInPlanes(cam.planes, c, r, cam.pos);
  cam.distanceTo = (c) => Math.hypot(c[0] - cam.pos[0], c[1] - cam.pos[1], c[2] - cam.pos[2]);
  return cam;
})();
} catch (e) { __halcyonFileError("06-camera.js", e); } }
