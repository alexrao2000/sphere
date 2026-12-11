const longitudes = { '': -108, West: -125, Central: -96, East: -64, International: 24 };
const radians = Math.PI / 180;

function closestAngle(from, to) {
  return from + ((to - from + 540) % 360) - 180;
}

function project(canvas, texture) {
  const context = canvas.getContext('2d');
  const source = document.createElement('canvas');
  source.width = texture.naturalWidth;
  source.height = texture.naturalHeight;
  const sourceContext = source.getContext('2d');
  sourceContext.drawImage(texture, 0, 0);
  const { data: pixels } = sourceContext.getImageData(0, 0, source.width, source.height);
  const size = canvas.width;
  const picture = context.createImageData(size, size);
  const azimuth = new Float32Array(size * size);
  const row = new Uint32Array(size * size);
  const shade = new Float32Array(size * size);
  const tilt = 23 * radians;
  for (let i = 0; i < size * size; i += 1) {
    const x = (i % size + .5 - size / 2) / (size / 2 - 1);
    const y = (size / 2 - Math.floor(i / size) - .5) / (size / 2 - 1);
    const depth = 1 - x * x - y * y;
    if (depth <= 0) continue;
    const z = Math.sqrt(depth);
    const latitude = Math.asin(y * Math.cos(tilt) + z * Math.sin(tilt));
    azimuth[i] = Math.atan2(x, z * Math.cos(tilt) - y * Math.sin(tilt)) / (2 * Math.PI) * source.width;
    row[i] = Math.min(source.height - 1, Math.floor((.5 - latitude / Math.PI) * source.height)) * source.width;
    shade[i] = Math.min(1.1, .53 + Math.max(0, -.45 * x + .37 * y + .75 * z) * .56);
    picture.data[i * 4 + 3] = Math.min(255, 2450 * z);
  }

  return longitude => {
    const shift = (.5 + ((((longitude % 360) + 360) % 360) / 360)) * source.width;
    for (let i = 0; i < azimuth.length; i += 1) {
      if (!shade[i]) continue;
      const offset = (row[i] + (Math.floor(azimuth[i] + shift) % source.width)) * 4;
      picture.data[i * 4] = pixels[offset] * shade[i];
      picture.data[i * 4 + 1] = pixels[offset + 1] * shade[i];
      picture.data[i * 4 + 2] = pixels[offset + 2] * shade[i];
    }
    context.putImageData(picture, 0, 0);
  };
}

export function createGlobe(onNavigate) {
  const globe = document.getElementById('globe');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  let angle = longitudes[''];
  let target = angle;
  let frame = 0;
  let draw = null;
  let gesture = null;
  const texture = new Image();
  texture.addEventListener('load', () => {
    draw = project(globe.querySelector('canvas'), texture);
    draw(angle);
  });
  texture.src = '/blue-marble.jpg';

  function advance() {
    frame = 0;
    const distance = target - angle;
    angle += motion.matches || Math.abs(distance) < .2 ? distance : distance * .18;
    draw?.(angle);
    if (angle !== target) frame = requestAnimationFrame(advance);
  }

  function turn(to) {
    target = to;
    if (!frame) frame = requestAnimationFrame(advance);
  }

  globe.addEventListener('pointerdown', event => {
    if (event.button !== 0 || gesture) return;
    gesture = { id: event.pointerId, start: event.clientX, offset: 0, angle: target };
    globe.setPointerCapture(event.pointerId);
    globe.dataset.grabbing = '';
  });
  globe.addEventListener('pointermove', event => {
    if (gesture?.id !== event.pointerId) return;
    gesture.offset = event.clientX - gesture.start;
    if (!motion.matches) turn(gesture.angle - gesture.offset * .4);
  });
  globe.addEventListener('lostpointercapture', event => {
    if (gesture?.id !== event.pointerId) return;
    const { angle: start, offset } = gesture;
    gesture = null;
    delete globe.dataset.grabbing;
    if (Math.abs(offset) < 28 || !onNavigate(-Math.sign(offset))) turn(start);
  });
  globe.addEventListener('pointercancel', () => {
    if (gesture) turn(gesture.angle);
    gesture = null;
    delete globe.dataset.grabbing;
  });
  globe.addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    onNavigate(event.key === 'ArrowRight' ? 1 : -1);
  });
  return region => turn(closestAngle(angle, longitudes[region] ?? longitudes['']));
}
