/* ---------------------------------------------------------------------------
   The spider.

   One low-poly spider that crawls over the page itself, in a layer fixed to
   the viewport, and does what it likes: strolling, scuttling, dropping on a
   thread and climbing back. Nothing here follows the pointer. It goes wherever
   it likes on the page, edge to edge, and stops wherever it happens to stop,
   including on top of a line of text.

   Why WebGL rather than a sprite or CSS 3D: the creature has to turn, walk in
   any direction and be lit, and a pre-rendered sequence would fix the camera
   and the direction of travel. The whole scene is about 900 triangles drawn
   into a canvas a few hundred pixels wide, at 30 frames a second, and it stops
   when it is off screen, when the tab is hidden, or when the visitor kills it.

   No library, no shader files, no external requests. ~13 KB, ~4 KB over the
   wire. Under prefers-reduced-motion it draws one still frame and never starts
   a loop.
   --------------------------------------------------------------------------- */
(function () {
  'use strict';

  var hosts = document.querySelectorAll('[data-spider]');
  if (!hosts.length) return;
  /* Nothing touches WebGL until the page has loaded and settled. Creating the
     context and compiling the shaders is the only real cost this adds, and it
     has no business landing in the middle of the first paint. */
  function later(fn) { setTimeout(fn, 1600); }
  later(function () {
    for (var hi = 0; hi < hosts.length; hi++) build(hosts[hi]);
  });

  function build(host) {
  var canvas = host.querySelector('[data-spider-canvas]');
  var statusEl = host.querySelector('[data-spider-status]');
  var killBtn = host.querySelector('[data-spider-kill]');
  if (!canvas) return;

  var gl = null;
  try {
    gl = canvas.getContext('webgl', {
      alpha: true, antialias: true, depth: true,
      premultipliedAlpha: false, powerPreference: 'low-power'
    });
  } catch (err) { gl = null; }
  if (!gl) {
    host.className += ' is-flat';
    if (statusEl) statusEl.textContent = 'no webgl';
    return;
  }

  /* ---------------------------------------------------------------- maths */

  function m4() { return new Float32Array(16); }

  function ident(o) {
    o[0] = 1; o[1] = 0; o[2] = 0; o[3] = 0;
    o[4] = 0; o[5] = 1; o[6] = 0; o[7] = 0;
    o[8] = 0; o[9] = 0; o[10] = 1; o[11] = 0;
    o[12] = 0; o[13] = 0; o[14] = 0; o[15] = 1;
    return o;
  }

  function mul(a, b, o) {
    for (var c = 0; c < 4; c++) {
      for (var r = 0; r < 4; r++) {
        o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
      }
    }
    return o;
  }

  function perspective(fovy, aspect, near, far, o) {
    var f = 1 / Math.tan(fovy / 2), nf = 1 / (near - far);
    ident(o);
    o[0] = f / aspect; o[5] = f; o[10] = (far + near) * nf; o[11] = -1;
    o[14] = 2 * far * near * nf; o[15] = 0;
    return o;
  }

  function lookAt(eye, centre, up, o) {
    var zx = eye[0] - centre[0], zy = eye[1] - centre[1], zz = eye[2] - centre[2];
    var zl = Math.hypot(zx, zy, zz) || 1;
    zx /= zl; zy /= zl; zz /= zl;
    var xx = up[1] * zz - up[2] * zy, xy = up[2] * zx - up[0] * zz, xz = up[0] * zy - up[1] * zx;
    var xl = Math.hypot(xx, xy, xz) || 1;
    xx /= xl; xy /= xl; xz /= xl;
    var yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
    o[0] = xx; o[1] = yx; o[2] = zx; o[3] = 0;
    o[4] = xy; o[5] = yy; o[6] = zy; o[7] = 0;
    o[8] = xz; o[9] = yz; o[10] = zz; o[11] = 0;
    o[12] = -(xx * eye[0] + xy * eye[1] + xz * eye[2]);
    o[13] = -(yx * eye[0] + yy * eye[1] + yz * eye[2]);
    o[14] = -(zx * eye[0] + zy * eye[1] + zz * eye[2]);
    o[15] = 1;
    return o;
  }

  /* a matrix that takes +Y to `dir`, then scales, then moves to `from` */
  function placeY(from, dir, radius, length, o) {
    var dx = dir[0], dy = dir[1], dz = dir[2];
    var dl = Math.hypot(dx, dy, dz) || 1;
    dx /= dl; dy /= dl; dz /= dl;
    var axisX = dz, axisY = 0, axisZ = -dx;              /* cross(+Y, dir) */
    var al = Math.hypot(axisX, axisY, axisZ);
    var r0, r1, r2, r3, r4, r5, r6, r7, r8;
    if (al < 1e-6) {
      if (dy > 0) { r0 = 1; r1 = 0; r2 = 0; r3 = 0; r4 = 1; r5 = 0; r6 = 0; r7 = 0; r8 = 1; }
      else { r0 = 1; r1 = 0; r2 = 0; r3 = 0; r4 = -1; r5 = 0; r6 = 0; r7 = 0; r8 = -1; }
    } else {
      axisX /= al; axisZ /= al;
      var ang = Math.acos(Math.max(-1, Math.min(1, dy)));
      var c = Math.cos(ang), s = Math.sin(ang), t = 1 - c;
      var x = axisX, y = axisY, z = axisZ;
      r0 = t * x * x + c;      r1 = t * x * y - s * z;  r2 = t * x * z + s * y;
      r3 = t * x * y + s * z;  r4 = t * y * y + c;      r5 = t * y * z - s * x;
      r6 = t * x * z - s * y;  r7 = t * y * z + s * x;  r8 = t * z * z + c;
    }
    /* columns, not rows: column 1 is where +Y has to land */
    o[0] = r0 * radius; o[1] = r3 * radius; o[2] = r6 * radius; o[3] = 0;
    o[4] = r1 * length; o[5] = r4 * length; o[6] = r7 * length; o[7] = 0;
    o[8] = r2 * radius; o[9] = r5 * radius; o[10] = r8 * radius; o[11] = 0;
    o[12] = from[0]; o[13] = from[1]; o[14] = from[2]; o[15] = 1;
    return o;
  }

  function placeBlob(centre, rx, ry, rz, yaw, o) {
    var c = Math.cos(yaw), s = Math.sin(yaw);
    o[0] = c * rx; o[1] = s * rx; o[2] = 0; o[3] = 0;
    o[4] = -s * ry; o[5] = c * ry; o[6] = 0; o[7] = 0;
    o[8] = 0; o[9] = 0; o[10] = rz; o[11] = 0;
    o[12] = centre[0]; o[13] = centre[1]; o[14] = centre[2]; o[15] = 1;
    return o;
  }

  /* rotation-only normal matrix from a model matrix */
  function normals(model, o) {
    var a = Math.hypot(model[0], model[1], model[2]) || 1;
    var b = Math.hypot(model[4], model[5], model[6]) || 1;
    var c = Math.hypot(model[8], model[9], model[10]) || 1;
    o[0] = model[0] / a; o[1] = model[1] / a; o[2] = model[2] / a;
    o[3] = model[4] / b; o[4] = model[5] / b; o[5] = model[6] / b;
    o[6] = model[8] / c; o[7] = model[9] / c; o[8] = model[10] / c;
    return o;
  }

  function ease(t) { return t * t * (3 - 2 * t); }
  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function lerp(a, b, t) { return a + (b - a) * t; }

  /* -------------------------------------------------------------- shaders */

  function compile(type, src) {
    var s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      if (window.console) console.error(gl.getShaderInfoLog(s));
      return null;
    }
    return s;
  }

  function program(vs, fs) {
    var p = gl.createProgram();
    var v = compile(gl.VERTEX_SHADER, vs), f = compile(gl.FRAGMENT_SHADER, fs);
    if (!v || !f) return null;
    gl.attachShader(p, v); gl.attachShader(p, f); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) return null;
    return p;
  }

  var lit = program(
    'attribute vec3 aPos; attribute vec3 aNor;' +
    'uniform mat4 uProj, uView, uModel; uniform mat3 uNorm;' +
    'varying vec3 vNor; varying vec3 vWorld;' +
    'void main(){ vec4 w = uModel * vec4(aPos, 1.0); vWorld = w.xyz; vNor = uNorm * aNor;' +
    ' gl_Position = uProj * uView * w; }',
    'precision mediump float;' +
    'varying vec3 vNor; varying vec3 vWorld;' +
    'uniform vec3 uBase, uRim, uEye; uniform float uRimPow, uAlpha;' +
    'void main(){' +
    ' vec3 N = normalize(vNor); vec3 V = normalize(uEye - vWorld);' +
    ' vec3 L = normalize(vec3(-0.38, 0.46, 0.80));' +
    ' vec3 H = normalize(L + V);' +
    ' float d = max(dot(N, L), 0.0);' +
    ' float spec = pow(max(dot(N, H), 0.0), 110.0) * 0.16;' +
    ' float rim = pow(1.0 - max(dot(N, V), 0.0), 2.1);' +
    ' vec3 col = uBase * (0.14 + 0.92 * d) + vec3(spec) + uRim * rim * uRimPow;' +
    ' gl_FragColor = vec4(col, uAlpha); }'
  );

  var flat = program(
    'attribute vec3 aPos; uniform mat4 uProj, uView, uModel;' +
    'void main(){ gl_Position = uProj * uView * uModel * vec4(aPos, 1.0); }',
    'precision mediump float; uniform vec4 uColor;' +
    'void main(){ gl_FragColor = uColor; }'
  );

  if (!lit || !flat) { host.className += ' is-flat'; if (statusEl) statusEl.textContent = 'no webgl'; return; }

  var L = {
    aPos: gl.getAttribLocation(lit, 'aPos'), aNor: gl.getAttribLocation(lit, 'aNor'),
    uProj: gl.getUniformLocation(lit, 'uProj'), uView: gl.getUniformLocation(lit, 'uView'),
    uModel: gl.getUniformLocation(lit, 'uModel'), uNorm: gl.getUniformLocation(lit, 'uNorm'),
    uBase: gl.getUniformLocation(lit, 'uBase'), uRim: gl.getUniformLocation(lit, 'uRim'),
    uEye: gl.getUniformLocation(lit, 'uEye'), uRimPow: gl.getUniformLocation(lit, 'uRimPow'),
    uAlpha: gl.getUniformLocation(lit, 'uAlpha')
  };
  var F = {
    aPos: gl.getAttribLocation(flat, 'aPos'),
    uProj: gl.getUniformLocation(flat, 'uProj'), uView: gl.getUniformLocation(flat, 'uView'),
    uModel: gl.getUniformLocation(flat, 'uModel'), uColor: gl.getUniformLocation(flat, 'uColor')
  };

  /* ------------------------------------------------------------- geometry */

  function sphereMesh(rings, segs) {
    var pos = [], nor = [], idx = [];
    for (var i = 0; i <= rings; i++) {
      var phi = Math.PI * i / rings, sp = Math.sin(phi), cp = Math.cos(phi);
      for (var j = 0; j <= segs; j++) {
        var th = 2 * Math.PI * j / segs;
        var nx = sp * Math.cos(th), ny = cp, nz = sp * Math.sin(th);
        pos.push(nx, ny, nz);
        nor.push(nx, ny, nz);
      }
    }
    for (i = 0; i < rings; i++) {
      for (j = 0; j < segs; j++) {
        var a = i * (segs + 1) + j, b = a + segs + 1;
        idx.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }
    return { pos: pos, nor: nor, idx: idx, n: idx.length };
  }

  function tubeMesh(segs) {
    var pos = [], nor = [], idx = [], j, th, cx, cz;
    for (j = 0; j <= segs; j++) {
      th = 2 * Math.PI * j / segs;
      cx = Math.cos(th); cz = Math.sin(th);
      pos.push(cx, 0, cz); nor.push(cx, 0, cz);
      pos.push(cx, 1, cz); nor.push(cx, 0, cz);
    }
    for (j = 0; j < segs; j++) {
      var a = j * 2, b = a + 2;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
    return { pos: pos, nor: nor, idx: idx, n: idx.length };
  }

  function meshBuffers(m) {
    var p = gl.createBuffer(), n = gl.createBuffer(), i = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, p);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(m.pos), gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, n);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(m.nor), gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, i);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(m.idx), gl.STATIC_DRAW);
    return { pos: p, nor: n, idx: i, n: m.n };
  }

  var ball = meshBuffers(sphereMesh(10, 14));
  var tube = meshBuffers(tubeMesh(7));

  /* ------------------------------------------------------------------ web */

  var webBuffer = gl.createBuffer(), threadBuffer = gl.createBuffer();

  /* ------------------------------------------------------------- creature */

  /* ppu: creature units to pixels. ky: how much the tilted camera squashes the
     page plane vertically, so world y and screen y line up. */
  var view = {
    halfW: 20, halfH: 14, eye: [0, 1.4, 2.4], ppu: 28, ky: 0.78,
    vw: 800, vh: 600, span: 60, size: 260, dropU: 4
  };
  var cam = { x: 0, y: 0 };

  var HIPS = [[0.24, 0.11], [0.10, 0.14], [-0.10, 0.14], [-0.24, 0.11]];
  /* feet planted closer in than before, so the legs stay bent through the whole
     step instead of reaching out straight at the end of the stance */
  var FEET = [[0.46, 0.40], [0.24, 0.56], [-0.16, 0.58], [-0.40, 0.42]];
  var FEMUR = 0.46, TIBIA = 0.54;
  var REACH = FEMUR + TIBIA - 0.02;

  var legs = [];
  for (var side = 1; side >= -1; side -= 2) {
    for (var li = 0; li < 4; li++) {
      legs.push({
        hip: [HIPS[li][0], HIPS[li][1] * side],
        home: [FEET[li][0], FEET[li][1] * side],
        foot: [FEET[li][0], FEET[li][1] * side, 0],
        from: [0, 0, 0], to: [0, 0, 0],
        air: 0, group: (li % 2), side: side
      });
    }
  }

  var SPEED = 2.6;                     /* creature units a second, one pace */
  var body = { x: 0, y: 0, z: 0.40, yaw: 0.4, vx: 0, vy: 0, bob: 0 };
  var hangY = 0;
  var state = 'rest', stateT = 1.2, stateLen = 2.2, hang = 0, hangAnchor = [0, 0, 0], locked = false;
  var vel = { x: 0, y: 0 };

  function bounds() {
    return { x: Math.max(0.5, view.halfW), y: Math.max(0.5, view.halfH) };
  }

  function resetLegs() {
    for (var i = 0; i < legs.length; i++) {
      var lg = legs[i];
      var wx = body.x + lg.home[0] * Math.cos(body.yaw) - lg.home[1] * Math.sin(body.yaw);
      var wy = body.y + lg.home[0] * Math.sin(body.yaw) + lg.home[1] * Math.cos(body.yaw);
      lg.foot = [wx, wy, 0];
      lg.air = 0;
    }
  }

  /* ------------------------------------------------------- the page itself */

  /* The spider reads the page it is crawling on: the heading of the section in
     view, the nav link for the page you are on, how you are scrolling, and
     whether the gutter is wide enough to spin a web in. All of it is read on a
     state change or a scroll, never per frame. */
  var pending = null;              /* a heading to drop onto on arrival */
  var dropLen = 1.2;               /* how far this drop goes, in units */
  var ride = 0;                    /* impulse from scrolling back up */
  var lastScrollY = window.pageYOffset || 0;
  var lastScrollAt = Date.now();
  var webEl = null, webSection = -1, lastCheck = 0;

  function px(x, y) {              /* viewport pixels to creature units */
    return { x: (x - view.vw / 2) / view.ppu, y: (view.vh / 2 - y) / (view.ky * view.ppu) };
  }

  function sectionIndex() {
    var list = document.querySelectorAll('main h2, main h3'), idx = -1, mid = view.vh * 0.5;
    for (var i = 0; i < list.length; i++) {
      if (list[i].getBoundingClientRect().top < mid) idx = i;
    }
    return idx;
  }

  /* the heading of the section you are reading: the last one that has reached
     the screen, whether or not it is near the top of it */
  function currentHeading() {
    var list = document.querySelectorAll('h1, h2, h3'), found = null;
    for (var i = 0; i < list.length; i++) {
      var r = list[i].getBoundingClientRect();
      if (r.height > 0 && r.top < view.vh * 0.8 && r.bottom > 30) found = list[i];
    }
    return found;
  }

  /* the nav link for where you are: the current page on the inner pages, the
     section you have scrolled into on the home page */
  function navSpot() {
    var a = document.querySelector('.nav a[aria-current="page"]');
    if (!a) {
      var links = document.querySelectorAll('.nav a[href^="#"]'), mid = view.vh * 0.5, hit = null;
      for (var i = 0; i < links.length; i++) {
        var href = links[i].getAttribute('href');
        if (!href || href.length < 2) continue;
        var el = document.getElementById(href.slice(1));
        if (el && el.getBoundingClientRect().top < mid) hit = links[i];
      }
      a = hit;
    }
    if (!a) return null;
    var r = a.getBoundingClientRect();
    if (r.bottom < 0 || r.top > view.vh * 0.4) return null;
    return px(r.left + r.width * 0.5, r.top + r.height + 16);
  }

  function startHeadingApproach() {
    var el = currentHeading();
    if (!el) return false;
    var b = bounds(), r = el.getBoundingClientRect(), p = px(r.left + 44, r.top - 10);
    setState('walk');
    pending = el;
    stateLen = 14;                 /* it keeps going until it gets there */
    target = { x: clamp(p.x, -b.x, b.x), y: body.y };
    return true;
  }

  function startDrop() {
    var el = pending;
    pending = null;
    hangAnchor = [body.x, body.y, body.z];
    hangY = body.y;
    dropLen = 1.2;
    if (el) {
      /* read the heading again: the page may have scrolled on the way over */
      var want = px(0, el.getBoundingClientRect().top - 6).y;
      dropLen = Math.max(0.7, Math.min(6, hangY - want));
    }
    setState('drop');
    stateLen = 2.4;
  }

  /* ---- the web ---- */

  function gutterWidth() {
    var col = document.querySelector('main');
    if (!col) return 0;
    return Math.max(0, view.vw - col.getBoundingClientRect().right);
  }

  function spinWeb() {
    if (webEl || reduced || dead) return false;
    var size = Math.min(190, Math.floor(gutterWidth() * 0.78));
    if (size < 130) return false;
    var c = size / 2, spokes = 11, rings = 5, i, k, d = '';
    for (i = 0; i < spokes; i++) {
      var a = (i / spokes) * Math.PI * 2 + 0.27;
      d += 'M' + c.toFixed(1) + ' ' + c.toFixed(1) + 'L' +
           (c + Math.cos(a) * (c - 2)).toFixed(1) + ' ' + (c + Math.sin(a) * (c - 2)).toFixed(1);
    }
    for (k = 1; k <= rings; k++) {
      var f = Math.pow(k / rings, 1.2) * (c - 2);
      for (i = 0; i < spokes; i++) {
        var a1 = (i / spokes) * Math.PI * 2 + 0.27, a2 = ((i + 1) / spokes) * Math.PI * 2 + 0.27;
        d += 'M' + (c + Math.cos(a1) * f).toFixed(1) + ' ' + (c + Math.sin(a1) * f).toFixed(1) +
             'L' + (c + Math.cos(a2) * f).toFixed(1) + ' ' + (c + Math.sin(a2) * f).toFixed(1);
      }
    }
    webEl = document.createElement('div');
    webEl.className = 'spider-web';
    webEl.setAttribute('aria-hidden', 'true');
    webEl.style.width = size + 'px';
    webEl.style.height = size + 'px';
    webEl.innerHTML = '<svg viewBox="0 0 ' + size + ' ' + size + '" width="' + size + '" height="' + size + '">' +
      '<path d="' + d + '" fill="none" stroke="currentColor" stroke-width="1"/></svg>';
    host.appendChild(webEl);
    var el = webEl;
    requestAnimationFrame(function () { if (el) el.classList.add('on'); });
    var r = webEl.getBoundingClientRect(), p = px(r.left + r.width / 2, r.top + r.height / 2);
    setState('walk');
    target = { x: p.x, y: p.y };
    return true;
  }

  function takeWebDown() {
    if (!webEl) return;
    var el = webEl;
    webEl = null;
    el.classList.remove('on');
    setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 800);
  }

  /* the page scrolling back up sends it down the screen */
  window.addEventListener('scroll', function () {
    var y = window.pageYOffset || 0, d = y - lastScrollY;
    lastScrollY = y;
    lastScrollAt = Date.now();
    if (d < 0) ride = Math.min(2.6, ride + (-d) * 0.6 / (view.ky * view.ppu));
    if (webEl && Math.abs(d) > 140) takeWebDown();
  }, { passive: true });

  function pickTarget() {
    var b = bounds(), nav = navSpot();
    if (nav && Math.random() < 0.45) {
      return { x: clamp(nav.x, -b.x, b.x), y: clamp(nav.y, -b.y, b.y) };
    }
    return { x: (Math.random() * 2 - 1) * b.x, y: (Math.random() * 2 - 1) * b.y };
  }
  var target = { x: 0, y: 0 };

  function setState(s) {
    state = s;
    stateT = 0;
    if (s === 'rest') stateLen = 1.6 + Math.random() * 2.6;
    else if (s === 'walk') stateLen = 1.2 + Math.random() * 2.4;
    else if (s === 'prowl') stateLen = 0.9 + Math.random() * 1.1;
    else if (s === 'drop') stateLen = 2.6 + Math.random() * 1.8;
    else if (s === 'climb') stateLen = 1.7;
    if (s === 'walk' || s === 'prowl') target = pickTarget();
    if (s === 'drop') { hangAnchor = [body.x, body.y, body.z]; hangY = body.y; }
    if (statusEl) statusEl.textContent = s;
  }

  function think(dt) {
    stateT += dt;
    if (!locked && stateT >= stateLen && !pending) {
      var r = Math.random();
      if (state === 'rest') {
        if (r < 0.45 && startHeadingApproach()) { /* off to a heading */ }
        else setState(r < 0.8 ? 'walk' : 'prowl');
      } else if (state === 'walk') {
        setState(r < 0.3 ? 'rest' : 'walk');
      } else if (state === 'prowl') {
        setState(r < 0.6 ? 'rest' : 'walk');
      } else if (state === 'drop') {
        setState('climb');
      } else {
        setState(r < 0.6 ? 'rest' : 'walk');
      }
    }

    var b = bounds(), speed = 0;
    /* one steady walk, wherever it is */
    if (state === 'walk' || state === 'prowl') speed = SPEED;

    if (speed > 0) {
      var dx = target.x - body.x, dy = target.y - body.y;
      var d = Math.hypot(dx, dy);
      if (d < 0.25) {
        if (pending) startDrop(); else setState('rest');
      }
      else {
        vel.x = dx / d * speed; vel.y = dy / d * speed;
        body.x += vel.x * dt; body.y += vel.y * dt;
        var want = Math.atan2(vel.y, vel.x);
        var diff = ((want - body.yaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
        body.yaw += clamp(diff, -8 * dt, 8 * dt);
      }
    } else {
      vel.x *= 0.86; vel.y *= 0.86;
    }

    if (state === 'drop') {
      hang = Math.min(1, hang + dt / 1.1);
    } else if (state === 'climb') {
      hang = Math.max(0, hang - dt / 0.9);
    } else if (hang > 0) {
      hang = Math.max(0, hang - dt / 0.9);
    }

    body.x = clamp(body.x, -b.x, b.x);
    body.y = clamp(body.y, -b.y, b.y);

    /* it walks the page plane, and hangs straight down it on a thread */
    body.z = lerp(0.40, -0.55, hang);
    if (hang > 0) body.y = lerp(hangY, hangY - dropLen, hang);

    /* scrolled back up: it runs down the screen against the page */
    if (ride > 0.001) {
      var step = Math.min(ride, dt * 6);
      body.y -= step;
      ride -= step;
    }
    /* it rises and settles twice a cycle, once for each set of feet landing */
    body.bob = Math.sin(phase * Math.PI * 4) * 0.022 * (1 - hang);
  }

  /* One gait cycle is STRIDE creature units of travel. A foot is planted for
     DUTY of the cycle and swings for the rest, and the eight legs are split
     into the two diagonal sets, half a cycle apart, so four feet are always
     down. The phase advances with distance walked rather than with time, so
     the feet keep pace with the body at any speed instead of being dragged,
     and each foot stays exactly where it landed while the body passes it. */
  var STRIDE = 0.62, DUTY = 0.6, LIFT = 0.24, phase = 0;

  function gait(dt) {
    var c = Math.cos(body.yaw), s = Math.sin(body.yaw);
    var tuck = hang;
    var sp = Math.hypot(vel.x, vel.y);
    var ux = sp > 1e-4 ? vel.x / sp : 0, uy = sp > 1e-4 ? vel.y / sp : 0;
    /* how far the body travels while a foot is in the air, and how far ahead
       of the hip that foot should land so its whole stance is centred there */
    var reach = STRIDE * (1 - DUTY);
    var land = reach + DUTY * STRIDE / 2;

    if (sp > 0.05) phase = (phase + sp * dt / STRIDE) % 1;

    for (var i = 0; i < legs.length; i++) {
      var lg = legs[i];
      var hx = lg.home[0] * (1 - tuck * 0.72), hy = lg.home[1] * (1 - tuck * 0.72);
      var wx = body.x + hx * c - hy * s;
      var wy = body.y + hx * s + hy * c;
      var wz = 0;
      if (tuck > 0.02) wz = lerp(0, body.z - 0.10, tuck);

      var p = (phase + (lg.group ? 0.5 : 0)) % 1;
      if (sp <= 0.05) {
        /* standing still: every foot comes down where it is going */
        if (lg.air) { lg.air = 0; lg.foot = lg.to.slice(); }
        continue;
      }
      if (p > DUTY) {
        if (!lg.air) {
          /* lift off from where the foot is and aim for where the body will
             have got to by the time it lands, one reach ahead again */
          lg.air = 1;
          lg.from = lg.foot.slice();
          lg.to = [wx + ux * land, wy + uy * land, wz];
        }
        var t = (p - DUTY) / (1 - DUTY);
        lg.foot[0] = lerp(lg.from[0], lg.to[0], ease(t));
        lg.foot[1] = lerp(lg.from[1], lg.to[1], ease(t));
        lg.foot[2] = lerp(lg.from[2], lg.to[2], ease(t)) + Math.sin(Math.PI * t) * LIFT * (1 - tuck);
      } else if (lg.air) {
        /* touch down, and stay put while the body walks past */
        lg.air = 0;
        lg.foot = lg.to.slice();
        lg.foot[2] = wz;
      }
    }
  }

  /* Two fixed segments, femur and tibia, meeting at a knee. Given the hip and
     the point the foot is heading for, this puts the knee where both segments
     keep their length: the triangle is solved, never stretched. */
  function knee(hip, foot, out) {
    var ux = foot[0] - hip[0], uy = foot[1] - hip[1], uz = foot[2] - hip[2];
    var d = Math.hypot(ux, uy, uz) || 0.001;
    /* a unit direction from the real distance, and a triangle solved at a
       distance the two segments can actually span */
    ux /= d; uy /= d; uz /= d;
    var d2 = clamp(d, Math.abs(FEMUR - TIBIA) + 0.02, REACH);
    var a = (FEMUR * FEMUR - TIBIA * TIBIA + d2 * d2) / (2 * d2);
    var hh = Math.sqrt(Math.max(0, FEMUR * FEMUR - a * a));
    /* perpendicular to the leg, in the up direction */
    var px = -ux * uz, py = -uy * uz, pz = 1 - uz * uz;
    var pl = Math.hypot(px, py, pz);
    if (pl < 1e-5) { px = 0; py = 0; pz = 1; pl = 1; }
    px /= pl; py /= pl; pz /= pl;
    out[0] = hip[0] + ux * a + px * hh;
    out[1] = hip[1] + uy * a + py * hh;
    out[2] = hip[2] + uz * a + pz * hh;
    return out;
  }

  /* ------------------------------------------------------------- drawing */

  var proj = m4(), viewM = m4(), model = m4(), normM = new Float32Array(9);
  var tmp = m4(), tmp2 = m4();

  function resize() {
    var vw = Math.max(1, window.innerWidth), vh = Math.max(1, window.innerHeight);
    /* a small creature: about 68 px across on a desktop, 46 on a phone */
    var span = Math.min(116, Math.max(76, Math.min(vw, vh) * 0.115));
    var size = Math.round(span * 2.6);
    /* line art on black: 1.25x is sharp and keeps the pixels down */
    var dpr = Math.min(window.devicePixelRatio || 1, 1.25);
    var ppu = span / 2.4;
    var dir = [0, 0.80, 1], dl = Math.hypot(dir[0], dir[1], dir[2]);

    view.vw = vw; view.vh = vh; view.span = span; view.size = size;
    view.ppu = ppu; view.ky = dir[2] / dl;

    if (canvas.width !== Math.round(size * dpr) || canvas.height !== Math.round(size * dpr)) {
      canvas.width = Math.round(size * dpr);
      canvas.height = Math.round(size * dpr);
    }
    canvas.style.width = size + 'px';
    canvas.style.height = size + 'px';

    /* the canvas is small, so the camera only ever frames a few units */
    var halfH = size / 2 / ppu;
    var fov = 30 * Math.PI / 180;
    var dist = (halfH * 1.06) / Math.tan(fov / 2);
    view.eye = [dir[0] / dl * dist, dir[1] / dl * dist, dir[2] / dl * dist];
    perspective(fov, 1, 0.1, 200, proj);

    /* the whole viewport, less a leg's reach at the edges */
    view.halfW = Math.max(1, (vw / 2) / ppu - 1.0);
    view.halfH = Math.max(1, (vh / 2) / (view.ky * ppu) - 1.0);
    gl.viewport(0, 0, canvas.width, canvas.height);
  }

  /* put the canvas where the creature is, so it can roam the whole page */
  function place() {
    cam.x = hang > 0 ? hangAnchor[0] : body.x;
    cam.y = hang > 0 ? hangAnchor[1] : body.y;
    var sx = view.vw / 2 + cam.x * view.ppu;
    var sy = view.vh / 2 - cam.y * view.ky * view.ppu;
    var half = view.size / 2;
    canvas.style.transform = 'translate3d(' + Math.round(sx - half) + 'px,' + Math.round(sy - half) + 'px,0)';
  }

  function drawMesh(mesh, mat, base, rimPow, alpha) {
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.pos);
    gl.enableVertexAttribArray(L.aPos);
    gl.vertexAttribPointer(L.aPos, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.nor);
    gl.enableVertexAttribArray(L.aNor);
    gl.vertexAttribPointer(L.aNor, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.idx);
    gl.uniformMatrix4fv(L.uModel, false, mat);
    gl.uniformMatrix3fv(L.uNorm, false, normals(mat, normM));
    gl.uniform3fv(L.uBase, base);
    gl.uniform1f(L.uRimPow, rimPow);
    gl.uniform1f(L.uAlpha, alpha);
    gl.drawElements(gl.TRIANGLES, mesh.n, gl.UNSIGNED_SHORT, 0);
  }

  var BODY = [0.030, 0.011, 0.008];
  var LEG = [0.150, 0.048, 0.032];
  var RIM = [1.0, 0.314, 0.247];

  function drawBody() {
    var c = Math.cos(body.yaw), s = Math.sin(body.yaw);
    var bz = body.z + body.bob;
    placeBlob([body.x, body.y, bz], 0.22, 0.19, 0.10, body.yaw, model);
    drawMesh(ball, model, BODY, 0.85, 1);
    var ax = body.x - 0.27 * c, ay = body.y - 0.27 * s;
    placeBlob([ax, ay, bz + 0.03], 0.30, 0.21, 0.16, body.yaw, model);
    drawMesh(ball, model, BODY, 0.95, 1);
    /* eyes: two small hot points at the front */
    for (var e = -1; e <= 1; e += 2) {
      var ex = body.x + 0.22 * c - 0.055 * e * s, ey = body.y + 0.22 * s + 0.055 * e * c;
      placeBlob([ex, ey, bz + 0.04], 0.024, 0.024, 0.024, body.yaw, model);
      drawMesh(ball, model, [1.0, 0.36, 0.28], 1.6, 1);
    }
  }

  var footAt = [0, 0, 0];

  function drawLegs() {
    var kn = [0, 0, 0], dir = [0, 0, 0], hip = [0, 0, 0];
    var c = Math.cos(body.yaw), s = Math.sin(body.yaw);
    for (var i = 0; i < legs.length; i++) {
      var lg = legs[i];
      hip[0] = body.x + lg.hip[0] * c - lg.hip[1] * s;
      hip[1] = body.y + lg.hip[0] * s + lg.hip[1] * c;
      hip[2] = body.z + body.bob - 0.02;
      /* if the plant point is out of reach, draw the foot at the edge of it:
         a leg never grows to get there */
      var dx = lg.foot[0] - hip[0], dy = lg.foot[1] - hip[1], dz = lg.foot[2] - hip[2];
      var dd = Math.hypot(dx, dy, dz) || 0.001;
      var k = dd > REACH ? REACH / dd : 1;
      footAt[0] = hip[0] + dx * k;
      footAt[1] = hip[1] + dy * k;
      footAt[2] = hip[2] + dz * k;
      knee(hip, footAt, kn);
      dir[0] = kn[0] - hip[0]; dir[1] = kn[1] - hip[1]; dir[2] = kn[2] - hip[2];
      placeY(hip, dir, 0.055, FEMUR, model);
      drawMesh(tube, model, LEG, 1.15, 1);
      dir[0] = footAt[0] - kn[0]; dir[1] = footAt[1] - kn[1]; dir[2] = footAt[2] - kn[2];
      placeY(kn, dir, 0.034, TIBIA, model);
      drawMesh(tube, model, LEG, 1.0, 1);
    }
  }

  function drawLines(points, colour, width, buf) {
    gl.useProgram(flat);
    /* every other array must be off: an enabled array still pointing at the
       last mesh's buffer aborts the draw once that buffer is too small */
    for (var a = 0; a < 4; a++) if (a !== F.aPos) gl.disableVertexAttribArray(a);
    gl.bindBuffer(gl.ARRAY_BUFFER, buf || webBuffer);
    gl.enableVertexAttribArray(F.aPos);
    gl.vertexAttribPointer(F.aPos, 3, gl.FLOAT, false, 0, 0);
    gl.uniformMatrix4fv(F.uProj, false, proj);
    gl.uniformMatrix4fv(F.uView, false, viewM);
    gl.uniformMatrix4fv(F.uModel, false, ident(tmp2));
    gl.uniform4fv(F.uColor, colour);
    gl.lineWidth(width);
    gl.drawArrays(gl.LINES, 0, points / 3);
  }

  function drawThread() {
    if (hang <= 0.01) return;
    var pts = [hangAnchor[0], hangAnchor[1], hangAnchor[2], body.x, body.y, body.z];
    gl.bindBuffer(gl.ARRAY_BUFFER, threadBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(pts), gl.DYNAMIC_DRAW);
    drawLines(6, [0.94, 0.31, 0.25, 0.55], 1, threadBuffer);
  }

  function frame() {
    place();
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

    /* the eye rides above the creature, so it is drawn the same everywhere */
    lookAt([cam.x, cam.y + view.eye[1], view.eye[2]], [cam.x, cam.y, 0], [0, 1, 0], viewM);

    gl.useProgram(lit);
    gl.uniformMatrix4fv(L.uProj, false, proj);
    gl.uniformMatrix4fv(L.uView, false, viewM);
    gl.uniform3fv(L.uEye, view.eye);
    gl.uniform3fv(L.uRim, RIM);

    drawThread();
    gl.useProgram(lit);
    gl.uniformMatrix4fv(L.uProj, false, proj);
    gl.uniformMatrix4fv(L.uView, false, viewM);
    gl.uniform3fv(L.uEye, view.eye);
    gl.uniform3fv(L.uRim, RIM);
    drawLegs();
    drawBody();
  }

  /* --------------------------------------------------------------- clock */

  var now = 0, last = 0, acc = 0, raf = 0, running = false, dead = false;
  /* 24 steps a second while it moves, 8 while it sits still */
  var STEP = 1 / 24, REST_STEP = 1 / 8, FAST_STEP = 1 / 30;

  function loop(ts) {
    if (!running) return;
    if (!last) last = ts;
    var dt = Math.min(0.05, (ts - last) / 1000);
    last = ts;
    acc += dt;
    if (acc >= (state === 'rest' ? REST_STEP : state === 'prowl' ? FAST_STEP : STEP)) {
      now += acc;
      if (now - lastCheck > 1) {
        lastCheck = now;
        if (!dead && !reduced && !locked) {
          var sec = sectionIndex();
          if (webEl && sec !== webSection) takeWebDown();
          else if (!webEl && sec >= 0 && Date.now() - lastScrollAt > 7000) {
            if (spinWeb()) webSection = sec;
          }
        }
      }
      think(acc);
      gait(acc);
      acc = 0;
      frame();
    }
    raf = requestAnimationFrame(loop);
  }

  function start() {
    if (running || dead || reduced) return;
    running = true;
    host.classList.add('is-live');
    last = 0;
    raf = requestAnimationFrame(loop);
  }

  function stop() {
    running = false;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  }

  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ------------------------------------------------------------- lifecycle */

  /* Everything below runs after the page has loaded and gone idle, so the
     spider never competes with the text for the main thread. */
  function boot() {
  resize();
  resetLegs();
  target = pickTarget();
  if (reduced) {
    /* one still frame, out of the way of the reading column */
    var b = bounds();
    body.x = b.x * 0.8;
    body.y = -b.y * 0.8;
    resetLegs();
    if (statusEl) statusEl.textContent = 'still';
    frame();
  } else {
    start();
  }

  var visible = true;
  if (window.IntersectionObserver) {
    new IntersectionObserver(function (entries) {
      visible = entries[0].isIntersecting;
      if (visible && !dead) start(); else stop();
    }, { threshold: 0.05 }).observe(host);
  }
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) stop(); else if (visible && !dead) start();
  });

  var resizeTimer = 0;
  function onResize() {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () {
      resize();
      takeWebDown();
      resetLegs();
      if (!running) frame();
    }, 120);
  }
  window.addEventListener('resize', onResize, { passive: true });

  if (killBtn) {
    killBtn.addEventListener('click', function () {
      dead = !dead;
      if (dead) {
        /* stop where it stands: the last frame stays on screen, still */
        stop();
        takeWebDown();
        if (statusEl) statusEl.textContent = 'killed';
        killBtn.textContent = 'revive';
        killBtn.setAttribute('aria-pressed', 'true');
      } else {
        if (statusEl) statusEl.textContent = state;
        killBtn.textContent = 'kill';
        killBtn.setAttribute('aria-pressed', 'false');
        if (reduced) frame(); else start();
      }
    });
  }

  if (window.__spiderDebug) {
    (window.__spiders = window.__spiders || []).push({
      host: host,
      set: function (s) { setState(s); },
      lock: function (v) { locked = !!v; },
      at: function (x, y) { body.x = x; body.y = y; resetLegs(); frame(); },
      heading: function () { return startHeadingApproach(); },
      nav: function () { var p = navSpot(); if (!p) return false; setState('walk'); pending = null; stateLen = 14; target = p; return true; },
      web: function () { return spinWeb(); },
      ride: function (v) { ride = v; },
      segs: function () {
        var out = [], kn = [0, 0, 0], c = Math.cos(body.yaw), s = Math.sin(body.yaw);
        for (var i = 0; i < legs.length; i++) {
          var lg = legs[i];
          var hip = [body.x + lg.hip[0] * c - lg.hip[1] * s,
                     body.y + lg.hip[0] * s + lg.hip[1] * c,
                     body.z + body.bob - 0.02];
          var dx = lg.foot[0] - hip[0], dy = lg.foot[1] - hip[1], dz = lg.foot[2] - hip[2];
          var dd = Math.hypot(dx, dy, dz) || 0.001;
          var kk = dd > REACH ? REACH / dd : 1;
          var fa = [hip[0] + dx * kk, hip[1] + dy * kk, hip[2] + dz * kk];
          knee(hip, fa, kn);
          out.push({
            fem: Math.hypot(kn[0] - hip[0], kn[1] - hip[1], kn[2] - hip[2]),
            tib: Math.hypot(fa[0] - kn[0], fa[1] - kn[1], fa[2] - kn[2]),
            reach: dd
          });
        }
        return out;
      },
      step: function (n) { for (var i = 0; i < (n || 1); i++) { think(0.033); gait(0.033); } frame(); },
      state: function () { return state; },
      dump: function () {
        return {
          err: gl.getError(), view: view, cam: cam,
          body: { x: body.x, y: body.y, z: body.z, yaw: body.yaw },
          legs: legs.map(function (l) { return { hip: l.hip, foot: [Math.round(l.foot[0] * 100) / 100, Math.round(l.foot[1] * 100) / 100, Math.round(l.foot[2] * 100) / 100], swing: Math.round(l.swing * 100) / 100 }; }),
          canvas: [canvas.width, canvas.height],
          locs: { aPos: F.aPos, uProjNull: F.uProj === null, uViewNull: F.uView === null, uModelNull: F.uModel === null, uColorNull: F.uColor === null,
                  litA: [L.aPos, L.aNor], litUNull: [L.uProj === null, L.uView === null, L.uModel === null, L.uNorm === null, L.uEye === null] }
        };
      }
    });
  }
  }

  if (document.readyState === 'complete') idle(boot);
  else window.addEventListener('load', function () { idle(boot); }, { once: true });
  }

  function idle(fn) { fn(); }

  if (window.__spiderDebug) {
    window.__spider = {
      set: function (s) { window.__spiders.forEach(function (x) { x.set(s); }); },
      lock: function (v) { window.__spiders.forEach(function (x) { x.lock(v); }); },
      at: function (x, y) { window.__spiders.forEach(function (c) { c.at(x, y); }); },
      heading: function () { return window.__spiders[0].heading(); },
      nav: function () { return window.__spiders[0].nav(); },
      web: function () { return window.__spiders[0].web(); },
      ride: function (v) { window.__spiders.forEach(function (c) { c.ride(v); }); },
      step: function (n) { window.__spiders.forEach(function (x) { x.step(n); }); },
      state: function () { return window.__spiders.map(function (x) { return x.state(); }); }
    };
  }
})();
