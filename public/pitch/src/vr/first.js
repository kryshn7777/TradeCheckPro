/**
 * PITCH - vr/first.js: only in the app for a headset, before everything else (tools/pitch/pack.mjs puts it into the page). An app in a headset has no page with a button: it must
 * show something that stays where it is when you turn your head within four seconds, and the cave takes longer. So: the session at once, and in it nothing but the dark, the name,
 * and how far it is. No three.js, it is not here yet. When the cave is there, headset.js takes the session over.
 */
const W = 1024;
const H = 512;
const first = (window.FIRST = { k: 0, session: null, step: (k) => (first.k = Math.max(first.k, k)), take });
let gl = null;
let beat = 0;
let pen = null;
let drawn = -1;

/** the session, without the sign: whoever takes it draws the next picture */
function take() {
  const s = first.session;
  first.session = null;
  if (beat) s?.cancelAnimationFrame(beat);
  beat = 0;
  const old = gl;
  gl = null;
  setTimeout(() => old?.getExtension('WEBGL_lose_context')?.loseContext(), 4000); // (not before the other one has drawn)
  return s;
}

function sheet() {
  const k = Math.round(first.k * 100);
  if (k === drawn) return false;
  drawn = k;
  pen.fillStyle = '#000';
  pen.fillRect(0, 0, W, H);
  pen.textAlign = 'center';
  pen.fillStyle = '#e9dcc0';
  pen.font = '300 120px system-ui, sans-serif';
  pen.fillText('Pitch', W / 2, 190);
  pen.fillStyle = '#2a2620';
  pen.fillRect(212, 270, 600, 6);
  pen.fillStyle = '#c9a869';
  pen.fillRect(212, 270, 600 * first.k, 6);
  pen.fillStyle = '#8d8472';
  pen.font = '34px system-ui, sans-serif';
  pen.fillText('Loading the cave', W / 2, 340);
  pen.fillText('It sees your light.', W / 2, 430);
  return true;
}

async function begin() {
  const s = await navigator.xr.requestSession('immersive-vr', { optionalFeatures: ['local-floor', 'bounded-floor'] });
  gl = document.createElement('canvas').getContext('webgl2', { xrCompatible: true, alpha: false, antialias: true });
  await gl.makeXRCompatible?.();
  s.updateRenderState({ baseLayer: new XRWebGLLayer(s, gl, { framebufferScaleFactor: 0.8 }) });
  const space = await s.requestReferenceSpace('local');
  first.session = s;
  s.addEventListener('end', () => first.session === s && take());
  const make = (kind, text) => {
    const o = gl.createShader(kind);
    gl.shaderSource(o, `#version 300 es\nprecision highp float;\n${text}`);
    gl.compileShader(o);
    return o;
  };
  const prog = gl.createProgram();
  gl.attachShader(prog, make(gl.VERTEX_SHADER, 'uniform mat4 uP, uE; uniform vec4 uAt; out vec2 u; void main(){ vec2 c = vec2(gl_VertexID & 1, gl_VertexID >> 1); u = vec2(c.x, 1. - c.y); c -= .5; vec3 p = uAt.xyz + vec3(cos(uAt.w), 0., -sin(uAt.w)) * c.x * 1.5 + vec3(0., c.y * .75, 0.); gl_Position = uP * vec4(transpose(mat3(uE)) * (p - uE[3].xyz), 1.); }'));
  gl.attachShader(prog, make(gl.FRAGMENT_SHADER, 'uniform sampler2D t; in vec2 u; out vec4 c; void main(){ c = vec4(texture(t, u).rgb, 1.); }'));
  gl.linkProgram(prog);
  gl.useProgram(prog);
  const at = (n) => gl.getUniformLocation(prog, n);
  const [uP, uE, uAt] = [at('uP'), at('uE'), at('uAt')];
  const c = Object.assign(document.createElement('canvas'), { width: W, height: H });
  pen = c.getContext('2d');
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  let put = null;
  const draw = (t, frame) => {
    if (!gl || first.session !== s) return;
    beat = s.requestAnimationFrame(draw);
    const pose = frame.getViewerPose(space);
    const layer = s.renderState.baseLayer;
    gl.bindFramebuffer(gl.FRAMEBUFFER, layer.framebuffer);
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    if (!pose) return;
    if (sheet()) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
    if (!put) {
      const m = pose.transform.matrix;
      const yaw = Math.atan2(m[8], m[10]); // (before you, wherever you looked first, and there it stays)
      put = [m[12] - Math.sin(yaw) * 2.2, m[13] - 0.05, m[14] - Math.cos(yaw) * 2.2, yaw];
    }
    gl.uniform4fv(uAt, put);
    for (const v of pose.views) {
      const r = layer.getViewport(v);
      gl.viewport(r.x, r.y, r.width, r.height);
      gl.uniformMatrix4fv(uP, false, v.projectionMatrix);
      gl.uniformMatrix4fv(uE, false, v.transform.matrix);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    first.seen = (first.seen || 0) + 1;
  };
  beat = s.requestAnimationFrame(draw);
  return true;
}

// (false: this browser wants a click first. Then the page has its button, as ever)
first.ready = navigator.xr
  ? begin().catch((e) => (console.warn('[pitch] no headset yet:', e.message), false)).then((ok) => ok && !!first.session)
  : Promise.resolve(false);
