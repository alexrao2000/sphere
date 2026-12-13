type Projection = (longitude: number, latitude: number) => void;
type EarthRenderer = { idleFrameMs: number; resize(width: number): void; draw: Projection };

function canvasProjection(canvas: HTMLCanvasElement, texture: HTMLImageElement, size: number): Projection {
  const context = canvas.getContext('2d');
  const source = document.createElement('canvas');
  source.width = texture.naturalWidth;
  source.height = texture.naturalHeight;
  const sourceContext = source.getContext('2d');
  if (!context || !sourceContext) return () => {};
  sourceContext.drawImage(texture, 0, 0);
  const { data: pixels } = sourceContext.getImageData(0, 0, source.width, source.height);
  const picture = context.createImageData(size, size);
  const azimuth = new Float32Array(size * size);
  const row = new Uint32Array(size * size);
  const xPosition = new Float32Array(size * size);
  const yPosition = new Float32Array(size * size);
  const depthPosition = new Float32Array(size * size);
  let lastPitch: number | null = null;
  const shade = new Float32Array(size * size);
  for (let i = 0; i < size * size; i += 1) {
    const x = (i % size + .5 - size / 2) / (size / 2 - 1);
    const y = (size / 2 - Math.floor(i / size) - .5) / (size / 2 - 1);
    const depth = 1 - x * x - y * y;
    if (depth <= 0) continue;
    const z = Math.sqrt(depth);
    xPosition[i] = x;
    yPosition[i] = y;
    depthPosition[i] = z;
    shade[i] = Math.min(1.1, .53 + Math.max(0, -.45 * x + .37 * y + .75 * z) * .56);
    picture.data[i * 4 + 3] = Math.min(255, 2450 * z);
  }

  return (longitude, latitude) => {
    const pitch = Math.round(latitude);
    if (pitch !== lastPitch) {
      lastPitch = pitch;
      const sin = Math.sin(pitch * Math.PI / 180);
      const cos = Math.cos(pitch * Math.PI / 180);
      for (let i = 0; i < shade.length; i += 1) {
        if (!shade[i]) continue;
        const y = yPosition[i], z = depthPosition[i];
        const phi = Math.asin(Math.max(-1, Math.min(1, y * cos + z * sin)));
        azimuth[i] = Math.atan2(xPosition[i], z * cos - y * sin) / (2 * Math.PI) * source.width;
        row[i] = Math.min(source.height - 1, Math.floor((.5 - phi / Math.PI) * source.height)) * source.width;
      }
    }
    const shift = (1.5 + longitude / 360) * source.width;
    for (let i = 0; i < azimuth.length; i += 1) {
      if (!shade[i]) continue;
      const offset = (row[i] + (Math.floor(azimuth[i] + shift) % source.width)) * 4;
      picture.data[i * 4] = pixels[offset] * shade[i] + 17;
      picture.data[i * 4 + 1] = pixels[offset + 1] * shade[i] + 31;
      picture.data[i * 4 + 2] = pixels[offset + 2] * shade[i] + 53;
    }
    context.putImageData(picture, 0, 0);
  };
}

const vertexSource = `
  attribute vec2 position;
  varying vec2 surface;
  void main() {
    surface = position;
    gl_Position = vec4(position, 0.0, 1.0);
  }
`;

const fragmentSource = `
  precision highp float;
  varying vec2 surface;
  uniform sampler2D worldMap;
  uniform float rotation;
  uniform float tilt;

  void main() {
    float depth = 1.0 - dot(surface, surface);
    if (depth <= 0.0) discard;
    float z = sqrt(depth);
    float latitude = asin(surface.y * cos(tilt) + z * sin(tilt));
    float longitude = atan(surface.x, z * cos(tilt) - surface.y * sin(tilt)) + rotation;
    vec2 uv = vec2(0.5 + longitude / 6.2831853, 0.5 - latitude / 3.1415927);
    float light = 0.55 + 0.55 * max(0.0, dot(vec3(surface, z), vec3(-0.45, 0.37, 0.75)));
    vec3 color = texture2D(worldMap, uv).rgb * light + vec3(0.045, 0.10, 0.19);
    gl_FragColor = vec4(color, 1.0);
  }
`;

function webGLRenderer(canvas: HTMLCanvasElement, texture: HTMLImageElement): EarthRenderer | null {
  const context = canvas.getContext('webgl', { antialias: false });
  if (!context || context.getParameter(context.MAX_TEXTURE_SIZE) < texture.naturalWidth) return null;
  const gl = context;

  function compile(source: string, type: number) {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      gl.deleteShader(shader);
      return null;
    }
    return shader;
  }

  const vertex = compile(vertexSource, gl.VERTEX_SHADER);
  const fragment = compile(fragmentSource, gl.FRAGMENT_SHADER);
  if (!vertex || !fragment) return null;
  const program = gl.createProgram();
  if (!program) return null;
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);
  gl.useProgram(program);
  const rotation = gl.getUniformLocation(program, 'rotation');
  const tilt = gl.getUniformLocation(program, 'tilt');
  const position = gl.getAttribLocation(program, 'position');
  const vertices = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, vertices);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(position);
  gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.clearColor(0, 0, 0, 0);

  return {
    idleFrameMs: 32,
    resize(width) {
      const size = Math.min(1900, Math.ceil(width * devicePixelRatio));
      if (canvas.width !== size) canvas.width = canvas.height = size;
      gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    },
    draw(longitude, latitude) {
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.uniform1f(rotation, longitude * Math.PI / 180);
      gl.uniform1f(tilt, latitude * Math.PI / 180);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    },
  };
}

export function createEarthRenderer(earth: HTMLElement, texture: HTMLImageElement): EarthRenderer {
  const canvas = earth.querySelector('canvas');
  const accelerated = canvas && webGLRenderer(canvas, texture);
  if (accelerated) return accelerated;
  const fallback = document.createElement('canvas');
  if (canvas) canvas.replaceWith(fallback);
  else earth.prepend(fallback);
  let resolution = 0;
  let drawProjection: Projection | null = null;
  return {
    idleFrameMs: 66,
    resize(width) {
      const size = Math.min(1080, Math.ceil(width * devicePixelRatio));
      if (size === resolution) return;
      fallback.width = fallback.height = resolution = size;
      drawProjection = canvasProjection(fallback, texture, size);
    },
    draw(longitude, latitude) { drawProjection?.(longitude, latitude); },
  };
}
