import React, { useEffect, useRef, useState } from 'react';

// The landing page's background: a sunlit sky with a resume folded into a paper plane.
// The sky is a small WebGL shader; the plane is a real 3D shape drawn on a 2D canvas above it.
// It stops when off screen, in a hidden tab, when paused, and for people who ask for reduced motion.

const VERT = 'attribute vec2 p; void main(){ gl_Position = vec4(p, 0.0, 1.0); }';
const FRAG = `precision mediump float;
uniform vec2 r; uniform float t; uniform vec3 deep, shade, light;
float h(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y); }
float fbm(vec2 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++) { s += a * n(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p; a *= 0.5; } return s; }
void main(){
  vec2 uv = gl_FragCoord.xy / r; vec2 p = uv * vec2(r.x / r.y, 1.0) * 1.7; float s = t * 0.022;
  vec2 q = vec2(fbm(p + vec2(s, 0.0)), fbm(p + vec2(4.2, 1.3 - s)));
  float c = fbm(p + 1.5 * q + vec2(s * 1.6, 0.0));
  float cloud = smoothstep(0.42, 0.74, c + (0.34 - uv.y) * 0.24);
  vec3 sky = mix(shade, deep, smoothstep(0.1, 1.0, uv.y) * 0.85);
  vec3 col = mix(sky, light, cloud);
  col = mix(col, light, 0.35 * smoothstep(0.62, 0.9, c));
  gl_FragColor = vec4(col, 1.0);
}`;

// Theme colours as [r, g, b] in 0-255, whatever notation the CSS uses.
const readColor = (() => {
  const c = document.createElement('canvas');
  c.width = 1; c.height = 1;
  const x = c.getContext('2d', { willReadFrequently: true });
  return (name) => {
    x.fillStyle = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    x.fillRect(0, 0, 1, 1);
    return [...x.getImageData(0, 0, 1, 1).data].slice(0, 3);
  };
})();

const startSky = (canvas, colors) => {
  const gl = canvas.getContext('webgl', { antialias: false, alpha: false });
  if (!gl) return null;   // no WebGL: the CSS sky behind the canvas shows instead
  const prog = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]]) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    gl.attachShader(prog, sh);
  }
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
  gl.useProgram(prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const at = gl.getAttribLocation(prog, 'p');
  gl.enableVertexAttribArray(at);
  gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
  const loc = (n) => gl.getUniformLocation(prog, n);
  for (const [n, c] of Object.entries(colors)) gl.uniform3fv(loc(n), c.map((v) => v / 255));
  const r = loc('r');
  const t = loc('t');
  return (time) => {
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(r, canvas.width, canvas.height);
    gl.uniform1f(t, time);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
};

// The folded sheet. x runs from the tail to the nose, y is up, z is out along the wings.
const NOSE = [1.65, 0, 0];
const KEEL = [-1.15, -0.5, 0];
const wing = (side) => ({ root: [-1.15, 0.12, 0.09 * side], tip: [-1.25, 0.34, 1.2 * side], fold: [-1.21, 0.215, 0.6 * side] });
const LEFT = wing(-1);
const RIGHT = wing(1);
const FACES = [
  { pts: [NOSE, LEFT.root, KEEL], tone: 0.42 },
  { pts: [NOSE, RIGHT.root, KEEL], tone: 0.42 },
  { pts: [NOSE, LEFT.root, LEFT.tip], w: LEFT },
  { pts: [NOSE, RIGHT.root, RIGHT.tip], w: RIGHT },
];
const mix3 = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);
// Lines of the resume, printed across each wing: how far back, and where the line starts and ends on it.
const PRINT = [[0.44, 0.16, 0.7, 2.4], [0.53, 0.14, 0.52, 1.1], [0.62, 0.12, 0.86, 1], [0.68, 0.12, 0.8, 1], [0.74, 0.12, 0.88, 1], [0.84, 0.1, 0.45, 1.8], [0.9, 0.1, 0.9, 1], [0.95, 0.1, 0.78, 1]];

const rotate = ([x, y, z], yaw, pitch, roll) => {
  let [cy, sy] = [Math.cos(roll), Math.sin(roll)];
  [y, z] = [y * cy - z * sy, y * sy + z * cy];
  [cy, sy] = [Math.cos(pitch), Math.sin(pitch)];
  [x, y] = [x * cy - y * sy, x * sy + y * cy];
  [cy, sy] = [Math.cos(yaw), Math.sin(yaw)];
  return [x * cy + z * sy, y, -x * sy + z * cy];
};

const drawPlane = (ctx, w, h, time, away, c) => {
  const narrow = w < 760;
  const size = narrow ? w * 0.21 : Math.min(w * 0.145, h * 0.3, 270);
  const arrive = Math.min(1, time / 1.5);
  const e = 1 - (1 - arrive) ** 4;
  const cx = w * (narrow ? 0.54 : 0.725) + Math.sin(time * 0.42) * size * 0.16 - (1 - e) * size * 1.3 + away * w * 0.34;
  const cy = h * (narrow ? 0.76 : 0.46) + Math.sin(time * 0.61) * size * 0.13 + (1 - e) * size * 0.6 - away * h * 0.55;
  const yaw = 0.5 + Math.sin(time * 0.31) * 0.09;
  const pitch = 0.36 + Math.cos(time * 0.61) * 0.05 + away * 0.25;
  const roll = 0.78 + Math.sin(time * 0.42 + 0.8) * 0.13;
  const place = (p) => {
    const [x, y, z] = rotate(p, yaw, pitch, roll);
    const k = 5.2 / (5.2 - z);
    return [cx + x * k * size, cy - y * k * size, z];
  };
  const rgb = (v, a = 1) => `rgb(${v.map(Math.round).join(' ')} / ${a})`;

  // The path it flew: a thin line that fades out behind it.
  const tail = place([-1.2, 0.05, 0]);
  const from = narrow ? [-20, h * 0.99] : [w * 0.36, h * 1.02];
  const g = ctx.createLinearGradient(from[0], from[1], tail[0], tail[1]);
  g.addColorStop(0, rgb(c.light, 0));
  g.addColorStop(1, rgb(c.light, 0.95));
  ctx.strokeStyle = g;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(...from);
  ctx.quadraticCurveTo(from[0] + (tail[0] - from[0]) * 0.62, from[1] - (from[1] - tail[1]) * 0.12, tail[0], tail[1]);
  ctx.stroke();

  const faces = FACES.map((f) => {
    const pts = f.pts.map((p) => rotate(p, yaw, pitch, roll));
    const [a, b] = [pts[1].map((v, i) => v - pts[0][i]), pts[2].map((v, i) => v - pts[0][i])];
    let nrm = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const len = Math.hypot(...nrm) || 1;
    nrm = nrm.map((v) => v / len);
    if (nrm[2] < 0) nrm = nrm.map((v) => -v);
    const lit = Math.max(0, nrm[0] * -0.35 + nrm[1] * 0.78 + nrm[2] * 0.52);
    return { f, lit, z: (pts[0][2] + pts[1][2] + pts[2][2]) / 3 };
  }).sort((p, q) => p.z - q.z);

  for (const { f, lit } of faces) {
    const [a, b, d] = f.pts.map(place);
    const tone = f.tone ?? Math.min(1, 0.45 + lit * 0.62);
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(b[0], b[1]);
    ctx.lineTo(d[0], d[1]);
    ctx.closePath();
    ctx.fillStyle = rgb(mix3(c.fold, c.light, tone));
    ctx.fill();
    ctx.strokeStyle = rgb(mix3(c.fold, c.light, 0.3), 0.55);
    ctx.lineWidth = 1;
    ctx.stroke();
    if (!f.w) continue;
    ctx.lineCap = 'round';
    for (const [back, s0, s1, weight] of PRINT) {
      const root = mix3(NOSE, f.w.root, back);
      const tip = mix3(NOSE, f.w.tip, back);
      const [p, q] = [place(mix3(root, tip, s0)), place(mix3(root, tip, s1))];
      ctx.strokeStyle = rgb(c.ink, weight > 1.5 ? 0.62 : 0.26);
      ctx.lineWidth = weight * size * 0.011;
      ctx.beginPath();
      ctx.moveTo(p[0], p[1]);
      ctx.lineTo(q[0], q[1]);
      ctx.stroke();
    }
    const crease = place(f.w.fold);
    ctx.strokeStyle = rgb(c.fold, 0.75);
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(a[0], a[1]);
    ctx.lineTo(crease[0], crease[1]);
    ctx.stroke();
  }
};

const REDUCED = '(prefers-reduced-motion: reduce)';

const PaperPlaneSky = () => {
  const wrap = useRef(null);
  const sky = useRef(null);
  const plane = useRef(null);
  const [paused, setPaused] = useState(false);
  const pausedRef = useRef(false);
  const wake = useRef(() => {});

  useEffect(() => { pausedRef.current = paused; wake.current(); }, [paused]);

  useEffect(() => {
    const box = wrap.current;
    const ctx = plane.current.getContext('2d');
    const colors = { light: readColor('--color-light'), fold: readColor('--color-shade-2'), ink: readColor('--color-ink') };
    const paintSky = startSky(sky.current, { deep: readColor('--color-shade-2'), shade: readColor('--color-shade'), light: colors.light });
    if (!paintSky) sky.current.hidden = true;
    const still = window.matchMedia(REDUCED);
    let [frame, last, time, w, h, dpr, seen] = [0, 0, 0, 0, 0, 1, true];

    const paint = (at) => {
      if (!w || !h) return;
      paintSky?.(at + 20);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const away = still.matches ? 0 : Math.min(1, Math.max(0, window.scrollY / (h * 0.9)));
      drawPlane(ctx, w, h, at, away * away, colors);
    };
    const tick = (now) => {
      frame = 0;
      if (last) time += Math.min(0.05, (now - last) / 1000);
      last = now;
      paint(time);
      run();
    };
    const run = () => {
      const go = seen && !document.hidden && !still.matches && !pausedRef.current;
      if (go && !frame) frame = requestAnimationFrame(tick);
      if (!go) { cancelAnimationFrame(frame); frame = 0; last = 0; }
    };
    const resize = () => {
      if (!plane.current) return;
      ({ width: w, height: h } = box.getBoundingClientRect());
      dpr = Math.min(2, window.devicePixelRatio || 1);
      [plane.current.width, plane.current.height] = [Math.round(w * dpr), Math.round(h * dpr)];
      [sky.current.width, sky.current.height] = [Math.round(w / 2), Math.round(h / 2)];   // soft clouds do not need every pixel
      paint(still.matches ? 6 : time);
    };
    wake.current = run;
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(box);
    const io = new IntersectionObserver(([en]) => { seen = en.isIntersecting; run(); });
    io.observe(box);
    const change = () => { resize(); run(); };
    document.addEventListener('visibilitychange', run);
    still.addEventListener('change', change);
    run();
    return () => {
      cancelAnimationFrame(frame);
      ro.disconnect();
      io.disconnect();
      document.removeEventListener('visibilitychange', run);
      still.removeEventListener('change', change);
      wake.current = () => {};
    };
  }, []);

  return (
    <>
      <div className="sky" ref={wrap} aria-hidden="true">
        <canvas className="sky-light" ref={sky} />
        <canvas className="sky-plane" ref={plane} />
      </div>
      <button type="button" className="sky-pause" onClick={() => setPaused((v) => !v)}>{paused ? 'Play animation' : 'Pause animation'}</button>
    </>
  );
};

export default PaperPlaneSky;
