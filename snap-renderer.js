/**
 * WebGL Directional Ash-Ember Dissolve Renderer + Synchronized Particle Layer
 * Transitions progressively from the upper-left face region down across the
 * head, neck, and shoulders with directional shards and warm ember highlights.
 */

const VERTEX_SHADER_SRC = `
  attribute vec2 a_position;
  varying vec2 v_uv;

  void main() {
    v_uv = a_position * 0.5 + 0.5;
    gl_Position = vec4(a_position, 0.0, 1.0);
  }
`;

const FRAGMENT_SHADER_SRC = `
  precision highp float;

  varying vec2 v_uv;

  uniform sampler2D u_tex1;
  uniform sampler2D u_tex2;
  uniform vec2 u_resolution;
  uniform vec2 u_tex1Size;
  uniform vec2 u_tex2Size;
  uniform float u_progress;
  uniform float u_time;
  uniform float u_tiltX;
  uniform float u_tiltY;
  uniform float u_emberIntensity;
  uniform float u_shardScale;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  vec2 hash22(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.xx + p3.yz) * p3.zy);
  }

  float valueNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float amp = 0.5;
    mat2 rot = mat2(0.82, -0.57, 0.57, 0.82);
    for (int i = 0; i < 4; i++) {
      v += amp * valueNoise(p);
      p = rot * p * 2.07 + vec2(13.7, 7.3);
      amp *= 0.5;
    }
    return v;
  }

  // Faceted cellular shard noise stretched along wind direction
  vec2 shardVoronoi(vec2 p) {
    vec2 n = floor(p);
    vec2 f = fract(p);
    float minDist = 8.0;
    float cellId = 0.0;
    for (int j = -1; j <= 1; j++) {
      for (int i = -1; i <= 1; i++) {
        vec2 g = vec2(float(i), float(j));
        vec2 rnd = hash22(n + g);
        vec2 diff = g + rnd - f;
        // Manhattan + Euclidean mix creates crisp angular shards
        float d = mix(length(diff), abs(diff.x) * 0.72 + abs(diff.y) * 1.18, 0.55);
        if (d < minDist) {
          minDist = d;
          cellId = rnd.x;
        }
      }
    }
    return vec2(minDist, cellId);
  }

  // Match CSS object-fit: cover mapping
  vec2 coverUV(vec2 uv, vec2 res, vec2 texSize) {
    float resAspect = res.x / max(res.y, 1.0);
    float texAspect = texSize.x / max(texSize.y, 1.0);
    vec2 scale = vec2(1.0);
    if (resAspect > texAspect) {
      scale.y = texAspect / resAspect;
    } else {
      scale.x = resAspect / texAspect;
    }
    return (uv - 0.5) * scale + 0.5;
  }

  float luma(vec3 c) {
    return dot(c, vec3(0.299, 0.587, 0.114));
  }

  void main() {
    vec2 uv1 = coverUV(v_uv, u_resolution, u_tex1Size);
    vec2 uv2 = coverUV(v_uv, u_resolution, u_tex2Size);

    // Subtle opposing micro-parallax during tilt for physical card depth
    vec2 parallax = vec2(u_tiltY, -u_tiltX) * 0.008;
    vec3 col1 = texture2D(u_tex1, clamp(uv1 - parallax * (1.0 - u_progress), 0.0, 1.0)).rgb;
    vec3 col2 = texture2D(u_tex2, clamp(uv2 + parallax * u_progress, 0.0, 1.0)).rgb;

    // Clean endpoint envelope so 0% and 100% are crisp unblemished photos
    float activeEnv = smoothstep(0.005, 0.06, u_progress) * (1.0 - smoothstep(0.94, 0.995, u_progress));
    if (activeEnv <= 0.001) {
      vec3 baseCol = u_progress < 0.5 ? col1 : col2;
      // Subtle glossy sheen even at rest
      vec2 sheenPos = v_uv - 0.5 - vec2(u_tiltY, u_tiltX) * 0.45;
      float sheen = smoothstep(0.55, 0.0, abs(dot(sheenPos, vec2(0.75, 0.66)))) * 0.045;
      gl_FragColor = vec4(baseCol + vec3(sheen), 1.0);
      return;
    }

    // Progressive Face -> Head -> Neck -> Body field (v_uv.y=1 is top, 0 is bottom)
    vec2 faceOrigin = vec2(0.24, 0.62);
    float radialFromFace = length((v_uv - faceOrigin) * vec2(0.95, 1.15));
    float diagSweep = (0.78 - v_uv.y) * 0.72 + (v_uv.x - 0.16) * 0.28;
    float bodyField = smoothstep(0.05, 0.86, mix(radialFromFace * 1.1, diagSweep, 0.56));

    // Up-and-right wind direction (~38 deg) matching diagonal ash drift
    vec2 wind = normalize(vec2(0.78, 0.62));
    vec2 perp = vec2(-wind.y, wind.x);
    vec2 wuv = vec2(dot(v_uv, wind), dot(v_uv, perp));

    // Anisotropic streaks & angular shard cells
    vec2 streakCoord = vec2(wuv.x * 6.0 - u_progress * 1.4, wuv.y * 22.0) * u_shardScale;
    float streaks = fbm(streakCoord);

    vec2 shardCoord = vec2(wuv.x * 11.0 - u_progress * 2.1, wuv.y * 30.0) * u_shardScale;
    vec2 vor = shardVoronoi(shardCoord);
    float shardCell = vor.y;
    float shardEdge = smoothstep(0.08, 0.42, vor.x);

    // Fine ash grit along frontier
    float fineAsh = fbm(v_uv * 48.0 * u_shardScale + wind * (u_time * 0.12));

    // Combined jagged threshold field
    float noiseDisp = (streaks - 0.5) * 0.26 + (shardCell - 0.5) * 0.20 + (fineAsh - 0.5) * 0.09;
    float threshold = mix(-0.26, 1.26, u_progress);
    float diff = threshold - (bodyField + noiseDisp);

    // Base transition blend between departing and arriving portrait
    float blendMask = smoothstep(-0.045, 0.045, diff);
    vec3 baseMix = mix(col1, col2, blendMask);

    // Subject luminance masks (keep clean bright sky unmuddy while highlighting silhouette)
    float l1 = luma(col1);
    float l2 = luma(col2);
    float subj1 = 1.0 - smoothstep(0.84, 0.96, l1);
    float subj2 = 1.0 - smoothstep(0.84, 0.96, l2);
    float subjMask = max(subj1, subj2);

    // Peeling wind-blown fragments sampled upwind from the departing or arriving silhouette
    float peelZone = smoothstep(-0.05, 0.02, diff) * (1.0 - smoothstep(0.03, 0.24, diff));
    vec2 driftOffset = -wind * (0.025 + 0.085 * clamp(diff * 4.5, 0.0, 1.0));
    vec2 peelUV1 = clamp(coverUV(v_uv + driftOffset, u_resolution, u_tex1Size), 0.0, 1.0);
    vec2 peelUV2 = clamp(coverUV(v_uv - driftOffset * 0.7, u_resolution, u_tex2Size), 0.0, 1.0);
    vec3 peelSample1 = texture2D(u_tex1, peelUV1).rgb;
    vec3 peelSample2 = texture2D(u_tex2, peelUV2).rgb;

    float peelSubj1 = 1.0 - smoothstep(0.82, 0.95, luma(peelSample1));
    float peelSubj2 = 1.0 - smoothstep(0.82, 0.95, luma(peelSample2));
    float shardCut = smoothstep(0.54, 0.78, shardCell * 0.65 + streaks * 0.45) * (1.0 - shardEdge * 0.35);

    // Darken/desaturate peeling fragments toward charred ash near trailing edge
    vec3 ashTint = vec3(0.16, 0.14, 0.13);
    vec3 fragColor = mix(peelSample1, ashTint, smoothstep(0.04, 0.20, diff) * 0.68);
    float fragAlpha = peelZone * shardCut * peelSubj1 * 0.85 * activeEnv;

    // Incoming shards assembling from wind direction on reverse tilt
    float assembleZone = smoothstep(-0.20, -0.02, diff) * (1.0 - smoothstep(-0.01, 0.05, diff));
    float assembleCut = smoothstep(0.58, 0.82, (1.0 - shardCell) * 0.6 + streaks * 0.45);
    float assembleAlpha = assembleZone * assembleCut * peelSubj2 * 0.55 * activeEnv;

    vec3 color = mix(baseMix, fragColor, fragAlpha);
    color = mix(color, peelSample2, assembleAlpha * (1.0 - blendMask));

    // Warm golden-amber ember glow along the active dissolve seam
    float seamCore = exp(-pow(diff / 0.024, 2.0));
    float seamHalo = exp(-pow((diff - 0.018) / 0.075, 2.0));
    float sparkle = pow(valueNoise(v_uv * 95.0 + wind * u_progress * 10.0), 3.0);

    float emberMask = (subjMask * 0.92 + peelSubj1 * 0.45) * activeEnv;
    float glowStrength = (seamCore * (0.85 + 0.9 * sparkle) + seamHalo * 0.45 * streaks) * emberMask * u_emberIntensity;

    vec3 deepEmber = vec3(0.76, 0.32, 0.06);
    vec3 midGold = vec3(1.0, 0.68, 0.24);
    vec3 hotCore = vec3(1.0, 0.94, 0.74);

    vec3 emberColor = mix(deepEmber, midGold, clamp(seamCore * 1.4, 0.0, 1.0));
    emberColor = mix(emberColor, hotCore, clamp(seamCore * sparkle * 1.8, 0.0, 1.0));

    // Additively warm the active seam without blowing out white background
    color += emberColor * glowStrength * 0.82;

    // Subtle physical card clear-coat sheen responding to tilt
    vec2 sheenPos = v_uv - 0.5 - vec2(u_tiltY, u_tiltX) * 0.45;
    float sheen = smoothstep(0.55, 0.0, abs(dot(sheenPos, vec2(0.75, 0.66)))) * 0.045;
    color += vec3(sheen);

    gl_FragColor = vec4(clamp(color, 0.0, 1.0), 1.0);
  }
`;

/**
 * Evaluates the exact same face-to-body progression field in Canvas2D space
 * (nx in [0,1] left->right, ny in [0,1] top->bottom) so particles anchor
 * directly onto the active shader dissolve seam.
 */
function evalBodyFieldCanvas(nx, ny) {
  const uvY = 1.0 - ny;
  const dx = (nx - 0.24) * 0.95;
  const dy = (uvY - 0.62) * 1.15;
  const radial = Math.hypot(dx, dy);
  const diag = (0.78 - uvY) * 0.72 + (nx - 0.16) * 0.28;
  const raw = radial * 1.1 * 0.44 + diag * 0.56;
  const t = Math.max(0, Math.min(1, (raw - 0.05) / (0.86 - 0.05)));
  return t * t * (3 - 2 * t);
}

export class SnapDissolveRenderer {
  constructor({ cardEl, webglCanvas, particleCanvas, img1El, img2El }) {
    this.cardEl = cardEl;
    this.webglCanvas = webglCanvas;
    this.particleCanvas = particleCanvas;
    this.img1El = img1El;
    this.img2El = img2El;

    this.mode = "webgl";
    this.gl = null;
    this.program = null;
    this.tex1 = null;
    this.tex2 = null;
    this.tex1Size = [900, 1600];
    this.tex2Size = [900, 1600];
    this.uniforms = {};

    this.params = {
      emberIntensity: 1.05,
      shardScale: 1.0,
    };

    this.width = 360;
    this.height = 640;
    this.dpr = 1;

    this.pCtx = this.particleCanvas ? this.particleCanvas.getContext("2d") : null;
    this.particles = [];

    this._initWebGL();
    this._initParticles();
    this._bindResize();
  }

  _initWebGL() {
    if (!this.webglCanvas) {
      this._activateFallback();
      return;
    }

    const gl = this.webglCanvas.getContext("webgl", {
      alpha: false,
      antialias: true,
      powerPreference: "high-performance",
    });

    if (!gl) {
      this._activateFallback();
      return;
    }

    this.gl = gl;

    this.webglCanvas.addEventListener("webglcontextlost", (e) => {
      e.preventDefault();
      this._activateFallback();
    });

    this.webglCanvas.addEventListener("webglcontextrestored", () => {
      this.mode = "webgl";
      this._buildProgram();
      this.setImages(this.img1El, this.img2El);
    });

    if (!this._buildProgram()) {
      this._activateFallback();
      return;
    }

    this.img1El.style.display = "none";
    this.img2El.style.display = "none";
  }

  _compileShader(type, src) {
    const gl = this.gl;
    const shader = gl.createShader(type);
    gl.shaderSource(shader, src);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      console.error("Shader error:", gl.getShaderInfoLog(shader));
      gl.deleteShader(shader);
      return null;
    }
    return shader;
  }

  _buildProgram() {
    const gl = this.gl;
    const vs = this._compileShader(gl.VERTEX_SHADER, VERTEX_SHADER_SRC);
    const fs = this._compileShader(gl.FRAGMENT_SHADER, FRAGMENT_SHADER_SRC);
    if (!vs || !fs) return false;

    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);

    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      console.error("Program link error:", gl.getProgramInfoLog(prog));
      return false;
    }

    gl.useProgram(prog);
    this.program = prog;

    // Fullscreen quad
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW
    );

    const posLoc = gl.getAttribLocation(prog, "a_position");
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

    const names = [
      "u_tex1",
      "u_tex2",
      "u_resolution",
      "u_tex1Size",
      "u_tex2Size",
      "u_progress",
      "u_time",
      "u_tiltX",
      "u_tiltY",
      "u_emberIntensity",
      "u_shardScale",
    ];
    for (const name of names) {
      this.uniforms[name] = gl.getUniformLocation(prog, name);
    }

    this.tex1 = this._createPlaceholderTexture(0);
    this.tex2 = this._createPlaceholderTexture(1);
    return true;
  }

  _createPlaceholderTexture(unit) {
    const gl = this.gl;
    const tex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      1,
      1,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      new Uint8Array([245, 245, 242, 255])
    );
    return tex;
  }

  _uploadTexture(unit, tex, imgEl) {
    if (!this.gl || !imgEl || !imgEl.naturalWidth) return null;
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, imgEl);
    return [imgEl.naturalWidth, imgEl.naturalHeight];
  }

  setImages(img1El, img2El) {
    const loadAndBind = (img, unit, texKey, sizeKey) => {
      const bind = () => {
        const size = this._uploadTexture(unit, this[texKey], img);
        if (size) this[sizeKey] = size;
      };
      if (img.complete && img.naturalWidth > 0) {
        bind();
      } else {
        img.addEventListener("load", bind, { once: true });
      }
    };

    if (this.mode === "webgl") {
      loadAndBind(img1El, 0, "tex1", "tex1Size");
      loadAndBind(img2El, 1, "tex2", "tex2Size");
    }
  }

  setParams(next) {
    Object.assign(this.params, next);
  }

  _activateFallback() {
    this.mode = "css";
    if (this.webglCanvas) this.webglCanvas.style.display = "none";
    if (this.particleCanvas) this.particleCanvas.style.display = "none";
    if (this.img1El) this.img1El.style.display = "block";
    if (this.img2El) this.img2El.style.display = "block";
  }

  _bindResize() {
    const updateSize = () => {
      const rect = this.cardEl.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.width = Math.round(rect.width);
      this.height = Math.round(rect.height);

      const pw = Math.round(this.width * this.dpr);
      const ph = Math.round(this.height * this.dpr);

      if (this.webglCanvas && this.mode === "webgl") {
        this.webglCanvas.width = pw;
        this.webglCanvas.height = ph;
        this.gl.viewport(0, 0, pw, ph);
      }
      if (this.particleCanvas) {
        this.particleCanvas.width = pw;
        this.particleCanvas.height = ph;
      }
    };

    updateSize();
    if (typeof ResizeObserver !== "undefined") {
      new ResizeObserver(updateSize).observe(this.cardEl);
    } else {
      window.addEventListener("resize", updateSize);
    }
  }

  _initParticles() {
    const count = 110;
    this.particles = [];
    for (let i = 0; i < count; i++) {
      this.particles.push(this._makeParticle(true));
    }
  }

  _makeParticle(randomPhase = false) {
    const isEmber = Math.random() < 0.42;
    // Focus particles across the silhouette region (x: 0.16..0.76, y: 0.14..0.88)
    const nx = 0.16 + Math.random() * 0.58;
    const ny = 0.14 + Math.random() * 0.74;
    return {
      nx,
      ny,
      field: evalBodyFieldCanvas(nx, ny),
      life: randomPhase ? Math.random() : 0,
      speed: 0.35 + Math.random() * 0.75,
      driftScale: 0.03 + Math.random() * 0.08,
      size: isEmber ? 1.4 + Math.random() * 2.6 : 2.5 + Math.random() * 5.8,
      rot: -0.68 + (Math.random() - 0.5) * 0.5,
      aspect: isEmber ? 1 : 0.35 + Math.random() * 0.45,
      isEmber,
      tone: Math.random(),
    };
  }

  render({ progress, velocity, tiltX, tiltY, time, dt }) {
    if (this.mode === "webgl" && this.gl && this.program) {
      const gl = this.gl;
      gl.useProgram(this.program);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.tex1);
      gl.uniform1i(this.uniforms.u_tex1, 0);

      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.tex2);
      gl.uniform1i(this.uniforms.u_tex2, 1);

      gl.uniform2f(
        this.uniforms.u_resolution,
        this.webglCanvas.width,
        this.webglCanvas.height
      );
      gl.uniform2f(this.uniforms.u_tex1Size, this.tex1Size[0], this.tex1Size[1]);
      gl.uniform2f(this.uniforms.u_tex2Size, this.tex2Size[0], this.tex2Size[1]);
      gl.uniform1f(this.uniforms.u_progress, progress);
      gl.uniform1f(this.uniforms.u_time, time);
      gl.uniform1f(this.uniforms.u_tiltX, tiltX);
      gl.uniform1f(this.uniforms.u_tiltY, tiltY);
      gl.uniform1f(this.uniforms.u_emberIntensity, this.params.emberIntensity);
      gl.uniform1f(this.uniforms.u_shardScale, this.params.shardScale);

      gl.drawArrays(gl.TRIANGLES, 0, 6);
      this._renderParticles({ progress, velocity, dt });
    } else if (this.img2El) {
      this.img2El.style.opacity = progress.toFixed(4);
    }
  }

  _renderParticles({ progress, velocity, dt }) {
    const ctx = this.pCtx;
    if (!ctx) return;

    const w = this.particleCanvas.width;
    const h = this.particleCanvas.height;
    ctx.clearRect(0, 0, w, h);

    // Taper smoothly to zero at both endpoints
    const activeEnv =
      smoothstep(0.015, 0.08, progress) * (1 - smoothstep(0.92, 0.985, progress));
    if (activeEnv <= 0.01) return;

    const threshold = -0.26 + 1.52 * progress;
    const speedBoost = 1 + Math.min(Math.abs(velocity) * 1.4, 2.2);

    ctx.save();
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      p.life += dt * p.speed * speedBoost;
      if (p.life >= 1) {
        const fresh = this._makeParticle(false);
        this.particles[i] = fresh;
        continue;
      }

      // Only show particles near the active face-to-body dissolve frontier
      const distToFront = Math.abs(threshold - p.field);
      const frontWeight = Math.max(0, 1 - distToFront / 0.17);
      if (frontWeight <= 0.02) continue;

      const fade = Math.sin(p.life * Math.PI) * frontWeight * activeEnv;
      // Drift diagonally up and right (wind vector in Canvas2D: +x, -y)
      const drift = p.life * p.driftScale;
      const px = (p.nx + drift * 0.82) * w;
      const py = (p.ny - drift * 0.65) * h;

      const sz = p.size * this.dpr * (0.7 + 0.5 * frontWeight);

      ctx.save();
      ctx.translate(px, py);
      ctx.rotate(p.rot + p.life * 0.45);
      ctx.globalAlpha = Math.min(1, fade * (p.isEmber ? 0.92 : 0.78));

      if (p.isEmber) {
        const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, sz * 1.8);
        grad.addColorStop(0, "rgba(255, 244, 200, 1)");
        grad.addColorStop(0.45, "rgba(255, 174, 66, 0.85)");
        grad.addColorStop(1, "rgba(210, 90, 20, 0)");
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(0, 0, sz * 1.8, 0, Math.PI * 2);
        ctx.fill();
      } else {
        // Angular charcoal / crimson shard
        if (p.tone < 0.25) {
          ctx.fillStyle = "#8a221d";
        } else if (p.tone < 0.6) {
          ctx.fillStyle = "#262322";
        } else {
          ctx.fillStyle = "#4a3f37";
        }
        ctx.beginPath();
        ctx.moveTo(-sz, -sz * p.aspect * 0.5);
        ctx.lineTo(sz * 1.15, -sz * p.aspect * 0.15);
        ctx.lineTo(sz * 0.45, sz * p.aspect * 0.75);
        ctx.lineTo(-sz * 0.65, sz * p.aspect * 0.4);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }
    ctx.restore();
  }
}

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}
