const pair = (p, test) => Array.isArray(p) && p.length === 2 && test(p[0]) && test(p[1]);
const safe = Number.isSafeInteger;
const positive = n => safe(n) && n > 0;

function validate(m) {
  if (m?.format !== 'meshmint.room-runtime.v1' || !positive(m.width) || !positive(m.height) || !Array.isArray(m.layers)) {
    throw new TypeError('Expected a meshmint.room-runtime.v1 manifest with positive dimensions and layers.');
  }
  if (m.background !== undefined && m.background !== 'transparent' && !/^#[0-9a-f]{6}$/i.test(m.background)) {
    throw new TypeError('Room background must be transparent or #RRGGBB.');
  }
  const limits = m.cameraLimits;
  if (limits !== undefined && (!pair(limits?.min, Number.isFinite) || !pair(limits?.max, Number.isFinite) || limits.min.some((v, i) => v > limits.max[i]))) {
    throw new TypeError('Room cameraLimits require ordered finite min and max pairs.');
  }
  const ids = new Set();
  const path = s => typeof s === 'string' && !!s.trim();
  for (const l of m.layers) {
    if (!l || !path(l.id) || ids.has(l.id) || !path(l.image) || !positive(l.width) || !positive(l.height) || !pair(l.origin, safe) || !(Number.isFinite(l.factor) || pair(l.factor, Number.isFinite))) {
      throw new TypeError('Invalid room layer: ' + (l?.id ?? '(missing id)'));
    }
    if (l.frames !== undefined && (!Array.isArray(l.frames) || !l.frames.length || !l.frames.every(path) || !Number.isFinite(l.fps) || l.fps <= 0)) {
      throw new TypeError('Invalid room animation for layer: ' + l.id);
    }
    ids.add(l.id);
  }
}

export async function createRoomRenderer({ canvas, manifest, baseUrl, three } = {}) {
  validate(manifest);
  if (!canvas || typeof canvas.getContext !== 'function') throw new TypeError('Room renderer requires a canvas.');
  const base = new URL(baseUrl ?? '.',
    globalThis.document?.baseURI ?? globalThis.location?.href ?? import.meta.url);
  const T = three ?? await import('../dist/vendor/render/build/three.module.js');
  const { width, height } = manifest;
  const limits = manifest.cameraLimits;
  const renderer = new T.WebGLRenderer({ canvas, alpha: true, premultipliedAlpha: false, antialias: false });
  const resources = new Set();
  let disposed = false;
  function keep(item) { resources.add(item); return item; }
  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const resource of resources) resource.dispose();
    resources.clear();
    renderer.dispose();
  }
  try {
    renderer.setPixelRatio(1);
    renderer.outputColorSpace = T.SRGBColorSpace;
    renderer.toneMapping = T.NoToneMapping;
    const gl = renderer.getContext();
    const viewportMax = gl.getParameter(gl.MAX_VIEWPORT_DIMS);
    if (width > Math.min(renderer.capabilities.maxTextureSize, viewportMax[0]) || height > Math.min(renderer.capabilities.maxTextureSize, viewportMax[1])) {
      throw new RangeError('Room viewport exceeds this GPU’s render target limits.');
    }
    if (!gl.getExtension('EXT_color_buffer_float')) throw new Error('Room renderer requires WebGL2 EXT_color_buffer_float.');
    renderer.setSize(width, height, false);
    if (gl.drawingBufferWidth !== width || gl.drawingBufferHeight !== height) throw new RangeError('Canvas drawing buffer does not match room viewport.');
    const target = keep(new T.WebGLRenderTarget(width, height, {
      type: T.HalfFloatType, colorSpace: T.LinearSRGBColorSpace, minFilter: T.NearestFilter,
      magFilter: T.NearestFilter, generateMipmaps: false, depthBuffer: false, stencilBuffer: false,
    }));
    const clear = manifest.background ?? 'transparent';
    renderer.setClearColor(clear === 'transparent' ? 0 : clear, clear === 'transparent' ? 0 : 1);
    renderer.setRenderTarget(target);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
      throw new Error('Room renderer could not create a linear RGBA framebuffer.');
    }
    renderer.setRenderTarget(null);

    const scene = new T.Scene();
    const camera = new T.OrthographicCamera(0, width, height, 0, 0, 2);
    camera.position.z = 1;
    const loader = new T.TextureLoader();
    const cache = new Map();
    async function getTexture(relative, l) {
      const url = new URL(relative, base).href;
      if (!cache.has(url)) cache.set(url, loader.loadAsync(url).then(texture => {
        if (disposed) { texture.dispose(); throw new Error('Room renderer disposed during load.'); }
        keep(texture);
        texture.colorSpace = T.SRGBColorSpace;
        texture.minFilter = texture.magFilter = T.NearestFilter;
        texture.generateMipmaps = false;
        return texture;
      }));
      let texture;
      try { texture = await cache.get(url); }
      catch (e) { throw new Error('Could not load room layer ' + l.id + ': ' + url, { cause: e }); }
      if (texture.image.width !== l.width || texture.image.height !== l.height) throw new Error('Unexpected image dimensions for room layer ' + l.id + ': ' + url);
      return texture;
    }
    const geometry = keep(new T.PlaneGeometry(1, 1));
    const layers = await Promise.all(manifest.layers.map(async (layer, i) => {
      if (Math.max(layer.width, layer.height) > renderer.capabilities.maxTextureSize) throw new RangeError('Room layer exceeds this GPU’s texture limits: ' + layer.id);
      const textures = await Promise.all((layer.frames ?? [layer.image]).map(path => getTexture(path, layer)));
      const material = keep(new T.MeshBasicMaterial({
        map: textures[0], transparent: true, depthTest: false, depthWrite: false, toneMapped: false,
      }));
      const mesh = new T.Mesh(geometry, material);
      mesh.scale.set(layer.width, layer.height, 1);
      mesh.renderOrder = i;
      mesh.frustumCulled = false;
      scene.add(mesh);
      return { mesh, material, textures, origin: [...layer.origin], factor: Array.isArray(layer.factor) ? [...layer.factor] : [layer.factor, layer.factor], fps: layer.fps ?? 0 };
    }));
    const quadScene = new T.Scene();
    const quad = new T.Mesh(geometry, keep(new T.ShaderMaterial({
      uniforms: { room: { value: target.texture } },
      vertexShader: 'varying vec2 roomUv; void main(){ roomUv = uv; gl_Position = vec4(position.xy * 2.0, 0.0, 1.0); }',
      fragmentShader: `
        uniform sampler2D room; varying vec2 roomUv;
        void main() {
          vec4 linearRoom = texture2D(room, roomUv);
          gl_FragColor = linearRoom.a > 0.0 ? vec4(linearRoom.rgb / linearRoom.a, linearRoom.a) : vec4(0.0);
          #include <colorspace_fragment>
        }
      `,
      depthTest: false, depthWrite: false, blending: T.NoBlending, toneMapped: false,
    })));
    quad.frustumCulled = false;
    quadScene.add(quad);
    const quadCamera = new T.Camera();
    function render(x, y, time = 0) {
      if (disposed) throw new Error('Room renderer is disposed.');
      if (![x, y, time].every(Number.isFinite)) throw new RangeError('Room camera coordinates and time must be finite.');
      if (limits) {
        x = Math.max(limits.min[0], Math.min(limits.max[0], x));
        y = Math.max(limits.min[1], Math.min(limits.max[1], y));
      }
      for (const { mesh, material, textures, origin, factor, fps } of layers) {
        const sx = Math.round(x * factor[0]), sy = Math.round(y * factor[1]);
        if (!safe(sx) || !safe(sy)) throw new RangeError('Room camera is outside the supported pixel coordinate range.');
        const px = origin[0] - sx, py = origin[1] - sy;
        mesh.visible = px < width && py < height && px + mesh.scale.x > 0 && py + mesh.scale.y > 0;
        if (!mesh.visible) continue;
        mesh.position.set(px + mesh.scale.x / 2, height - py - mesh.scale.y / 2, 0);
        if (textures.length > 1) {
          const f = Math.floor(time * fps);
          if (!safe(f)) throw new RangeError('Room animation time is out of range.');
          material.map = textures[((f % textures.length) + textures.length) % textures.length];
        }
      }
      renderer.setRenderTarget(target);
      try { renderer.render(scene, camera); }
      finally { renderer.setRenderTarget(null); }
      renderer.render(quadScene, quadCamera);
    }
    return { render, dispose, renderer };
  } catch (error) {
    dispose();
    throw error;
  }
}
