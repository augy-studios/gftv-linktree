// The home page hero in 3D: a phone showing a OneLink page, con pills and all,
// among floating shapes in GFTV's four colours, like the GFTV hello site. The
// phone turns towards the pointer and turns away as the hero scrolls off.
//
// home.js loads this after the page has loaded, and only where WebGL runs and
// motion is not reduced. The flat phone made of markup stays in the page: it
// shows until the first frame is drawn, and again if the scene stops (WebGL
// lost, or reduced motion turned on). The words on the 3D phone are read from
// the flat one, so they follow the language, and are drawn again when it
// changes. Nothing runs while the hero is off screen or the tab is hidden.

import * as THREE from './vendor/three.module.min.js';
import { onChange } from '../assets/i18n/i18n.js';

// GFTV red, yellow, green and blue, as on the hello site.
const GFTV_COLOURS = ['#ff0000', '#fedc00', '#16ae1a', '#0090ff'];
const INK = '#14120a';
const CREAM = '#f6f3e8';

// The phone, in scene units: 9 by 18.5, like the flat one.
const PHONE_WIDTH = 2.7;
const PHONE_HEIGHT = 5.55;
const PHONE_DEPTH = 0.32;
const BEZEL = 0.13;
const SCREEN_WIDTH = PHONE_WIDTH - BEZEL * 2;
const SCREEN_HEIGHT = PHONE_HEIGHT - BEZEL * 2;

// The screen's picture, in pixels, at the screen's shape.
const TEXTURE_WIDTH = 600;
const TEXTURE_HEIGHT = Math.round(TEXTURE_WIDTH * (SCREEN_HEIGHT / SCREEN_WIDTH));

function roundedRect(width, height, radius) {
  const shape = new THREE.Shape();
  const left = -width / 2;
  const bottom = -height / 2;
  shape.moveTo(left + radius, bottom);
  shape.lineTo(left + width - radius, bottom);
  shape.quadraticCurveTo(left + width, bottom, left + width, bottom + radius);
  shape.lineTo(left + width, bottom + height - radius);
  shape.quadraticCurveTo(left + width, bottom + height, left + width - radius, bottom + height);
  shape.lineTo(left + radius, bottom + height);
  shape.quadraticCurveTo(left, bottom + height, left, bottom + height - radius);
  shape.lineTo(left, bottom + radius);
  shape.quadraticCurveTo(left, bottom, left + radius, bottom);
  return shape;
}

// ShapeGeometry's texture coordinates are the shape's own; the screen needs
// them from 0 to 1 across its width and height.
function fitUv(geometry, width, height) {
  const position = geometry.attributes.position;
  const uv = geometry.attributes.uv;
  for (let index = 0; index < uv.count; index += 1) {
    uv.setXY(index, position.getX(index) / width + 0.5, position.getY(index) / height + 0.5);
  }
  uv.needsUpdate = true;
}

function star(points, outer, inner) {
  const shape = new THREE.Shape();
  for (let index = 0; index <= points * 2; index += 1) {
    let radius = inner;
    if (index % 2 === 0) {
      radius = outer;
    }
    const angle = (index / (points * 2)) * Math.PI * 2 + Math.PI / 2;
    if (index === 0) {
      shape.moveTo(Math.cos(angle) * radius, Math.sin(angle) * radius);
    } else {
      shape.lineTo(Math.cos(angle) * radius, Math.sin(angle) * radius);
    }
  }
  return shape;
}

function heart(size) {
  const shape = new THREE.Shape();
  shape.moveTo(0, -size);
  shape.bezierCurveTo(size * 0.2, -size * 0.7, size * 1.2, -size * 0.2, size * 1.05, size * 0.35);
  shape.bezierCurveTo(size * 0.95, size * 0.85, size * 0.3, size * 0.95, 0, size * 0.45);
  shape.bezierCurveTo(-size * 0.3, size * 0.95, -size * 0.95, size * 0.85, -size * 1.05, size * 0.35);
  shape.bezierCurveTo(-size * 1.2, -size * 0.2, -size * 0.2, -size * 0.7, 0, -size);
  return shape;
}

function extrude(shape, depth) {
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth, bevelEnabled: true, bevelThickness: 0.06, bevelSize: 0.05, bevelSegments: 4, curveSegments: 18,
  });
  geometry.center();
  return geometry;
}

// --- the screen ---------------------------------------------------------------

function textOf(root, selector, fallback) {
  const node = root.querySelector(selector);
  if (node && node.textContent.trim()) {
    return node.textContent.trim();
  }
  return fallback;
}

// The words and flags from the flat phone, so the 3D one says the same.
function screenContent(root) {
  const cons = [...root.querySelectorAll('.demo-cons li')].map((item) => {
    const image = item.querySelector('img');
    let flag = null;
    if (image) {
      flag = image.getAttribute('src');
    }
    return { name: textOf(item, 'span', ''), flag };
  });
  const links = [...root.querySelectorAll('.demo-links li')].map((item) => textOf(item, 'span:last-child', ''));
  return {
    name: textOf(root, '.demo-name', 'Mika the Fox'),
    handle: textOf(root, '.demo-handle', 'links.gftv.asia/mika'),
    consLabel: textOf(root, '.demo-cons-label', ''),
    cons,
    links,
  };
}

const flagImages = new Map();
function loadFlag(src) {
  if (!flagImages.has(src)) {
    const image = new Image();
    image.decoding = 'async';
    const ready = new Promise((resolve) => {
      image.onload = () => resolve(image);
      image.onerror = () => resolve(null);
    });
    image.src = src;
    flagImages.set(src, ready);
  }
  return flagImages.get(src);
}

function fill(context, colour, draw) {
  context.fillStyle = colour;
  context.beginPath();
  draw();
  context.fill();
}

// Shortens text with an ellipsis until it fits the width.
function fitText(context, text, width) {
  if (context.measureText(text).width <= width) {
    return text;
  }
  let cut = text;
  while (cut.length > 1 && context.measureText(`${cut}…`).width > width) {
    cut = cut.slice(0, -1);
  }
  return `${cut.trimEnd()}…`;
}

async function drawScreen(canvas, content) {
  const context = canvas.getContext('2d');
  const width = canvas.width;
  const height = canvas.height;
  let font = getComputedStyle(document.body).fontFamily;
  if (!font) {
    font = 'sans-serif';
  }
  const flags = await Promise.all(content.cons.map((con) => {
    if (con.flag) {
      return loadFlag(con.flag);
    }
    return null;
  }));

  const ground = context.createLinearGradient(0, 0, width * 0.35, height);
  ground.addColorStop(0, '#ecc6ec');
  ground.addColorStop(1, '#fedc00');
  context.fillStyle = ground;
  context.fillRect(0, 0, width, height);

  // The camera notch.
  fill(context, INK, () => context.roundRect(width / 2 - 70, 26, 140, 34, 17));

  // The avatar: a burgundy circle with a yellow smile.
  const avatarY = 190;
  fill(context, '#780016', () => context.arc(width / 2, avatarY, 82, 0, Math.PI * 2));
  context.strokeStyle = '#fedc00';
  context.lineWidth = 9;
  context.lineCap = 'round';
  context.beginPath();
  context.arc(width / 2, avatarY + 6, 36, 0.15 * Math.PI, 0.85 * Math.PI);
  context.stroke();
  fill(context, '#fedc00', () => {
    context.arc(width / 2 - 26, avatarY - 18, 9, 0, Math.PI * 2);
    context.arc(width / 2 + 26, avatarY - 18, 9, 0, Math.PI * 2);
  });

  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillStyle = INK;
  context.font = `800 46px ${font}`;
  context.fillText(fitText(context, content.name, width - 80), width / 2, 326);
  context.globalAlpha = 0.72;
  context.font = `500 26px ${font}`;
  context.fillText(fitText(context, content.handle, width - 80), width / 2, 374);
  context.globalAlpha = 1;

  // I'll be attending: and the con pills, each with its flag on the left.
  let top = 430;
  if (content.consLabel) {
    context.font = `800 24px ${font}`;
    context.textAlign = 'left';
    context.fillText(fitText(context, content.consLabel, width - 96), 48, top + 14);
    top += 44;
  }
  content.cons.forEach((con, index) => {
    const pillHeight = 62;
    fill(context, CREAM, () => context.roundRect(40, top, width - 80, pillHeight, pillHeight / 2));
    const flag = flags[index];
    const flagSize = 40;
    const flagX = 40 + 12;
    const flagY = top + (pillHeight - flagSize) / 2;
    if (flag) {
      context.save();
      context.beginPath();
      context.arc(flagX + flagSize / 2, flagY + flagSize / 2, flagSize / 2, 0, Math.PI * 2);
      context.clip();
      context.drawImage(flag, flagX, flagY, flagSize, flagSize);
      context.restore();
    }
    context.fillStyle = INK;
    context.font = `700 26px ${font}`;
    context.textAlign = 'left';
    context.fillText(fitText(context, con.name, width - 80 - flagSize - 48), flagX + flagSize + 14, top + pillHeight / 2 + 1);
    top += pillHeight + 14;
  });

  // The links, as cream buttons with a coloured dot for the icon.
  top += 22;
  context.textAlign = 'center';
  content.links.forEach((link, index) => {
    const buttonHeight = 86;
    context.fillStyle = 'rgba(20, 18, 10, 0.16)';
    context.beginPath();
    context.roundRect(40, top + 6, width - 80, buttonHeight, 26);
    context.fill();
    fill(context, CREAM, () => context.roundRect(40, top, width - 80, buttonHeight, 26));
    fill(context, GFTV_COLOURS[index % GFTV_COLOURS.length], () => context.arc(84, top + buttonHeight / 2, 13, 0, Math.PI * 2));
    context.fillStyle = INK;
    context.font = `700 28px ${font}`;
    context.fillText(fitText(context, link, width - 220), width / 2, top + buttonHeight / 2 + 1);
    top += buttonHeight + 20;
  });
}

// --- the scene ----------------------------------------------------------------

function buildPhone(screenTexture) {
  const phone = new THREE.Group();
  const body = new THREE.Mesh(
    extrude(roundedRect(PHONE_WIDTH, PHONE_HEIGHT, 0.42), PHONE_DEPTH),
    new THREE.MeshStandardMaterial({ color: INK, roughness: 0.35, metalness: 0.4 }),
  );
  phone.add(body);

  const screenGeometry = new THREE.ShapeGeometry(roundedRect(SCREEN_WIDTH, SCREEN_HEIGHT, 0.32), 16);
  fitUv(screenGeometry, SCREEN_WIDTH, SCREEN_HEIGHT);
  const screen = new THREE.Mesh(screenGeometry, new THREE.MeshBasicMaterial({ map: screenTexture, toneMapped: false }));
  screen.position.z = PHONE_DEPTH / 2 + 0.065;
  phone.add(screen);

  // The side buttons.
  const buttonMaterial = new THREE.MeshStandardMaterial({ color: '#2a2716', roughness: 0.4, metalness: 0.5 });
  for (const [offset, length] of [[1.35, 0.7], [0.45, 0.45], [-0.15, 0.45]]) {
    const button = new THREE.Mesh(new THREE.CapsuleGeometry(0.045, length, 4, 8), buttonMaterial);
    button.position.set(PHONE_WIDTH / 2 + 0.04, offset, 0);
    phone.add(button);
  }
  return phone;
}

// Where each floating shape sits around the phone, and how it moves.
const SHAPES = [
  { kind: 'star', colour: 0, at: [-2.9, 2.0, -0.6], size: 0.62, spin: [0.2, 0.5, 0.1], bob: 0.0 },
  { kind: 'torus', colour: 3, at: [2.75, 2.25, -1.0], size: 0.55, spin: [0.6, 0.3, 0.0], bob: 1.3 },
  { kind: 'ball', colour: 1, at: [-2.5, -2.15, 0.4], size: 0.52, spin: [0.3, 0.4, 0.2], bob: 2.1 },
  { kind: 'heart', colour: 0, at: [2.55, -1.7, 0.6], size: 0.5, spin: [0.1, 0.6, 0.0], bob: 0.7 },
  { kind: 'pill', colour: 2, at: [-3.25, 0.05, -1.4], size: 0.38, spin: [0.5, 0.2, 0.4], bob: 2.8 },
  { kind: 'gem', colour: 2, at: [3.3, 0.35, -1.8], size: 0.42, spin: [0.4, 0.5, 0.3], bob: 1.8 },
  { kind: 'star', colour: 1, at: [0.45, 3.4, -2.2], size: 0.38, spin: [0.1, 0.4, 0.3], bob: 3.4 },
  { kind: 'ball', colour: 3, at: [-0.6, -3.35, -1.6], size: 0.3, spin: [0.2, 0.2, 0.2], bob: 0.4 },
];

function shapeGeometry(kind, size) {
  if (kind === 'star') {
    return extrude(star(5, size, size * 0.48), size * 0.35);
  }
  if (kind === 'heart') {
    return extrude(heart(size), size * 0.4);
  }
  if (kind === 'torus') {
    return new THREE.TorusGeometry(size, size * 0.36, 20, 48);
  }
  if (kind === 'pill') {
    return new THREE.CapsuleGeometry(size * 0.6, size * 1.6, 8, 20);
  }
  if (kind === 'gem') {
    return new THREE.IcosahedronGeometry(size, 0);
  }
  return new THREE.SphereGeometry(size, 32, 24);
}

function buildShapes() {
  return SHAPES.map((spec) => {
    const material = new THREE.MeshStandardMaterial({ color: GFTV_COLOURS[spec.colour], roughness: 0.32, metalness: 0.08 });
    if (spec.kind === 'gem') {
      material.flatShading = true;
    }
    const mesh = new THREE.Mesh(shapeGeometry(spec.kind, spec.size), material);
    mesh.position.set(...spec.at);
    mesh.rotation.set(spec.bob, spec.bob * 1.7, spec.bob * 0.5);
    mesh.userData = spec;
    return mesh;
  });
}

let running = null;

// Starts the scene in canvas, sized to and watching container. Calling it
// again while it runs does nothing.
export async function start(canvas, container) {
  if (running || !canvas || !container) {
    return;
  }
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'low-power' });
  } catch {
    return;
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setClearColor(0x000000, 0);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 100);
  camera.position.set(0, 0, 12.5);

  scene.add(new THREE.HemisphereLight('#fff7e0', '#3a2a60', 1.6));
  const key = new THREE.DirectionalLight('#ffffff', 2.4);
  key.position.set(4, 6, 8);
  scene.add(key);
  const rim = new THREE.DirectionalLight('#85f4ff', 1.4);
  rim.position.set(-6, -2, -4);
  scene.add(rim);

  const screenCanvas = document.createElement('canvas');
  screenCanvas.width = TEXTURE_WIDTH;
  screenCanvas.height = TEXTURE_HEIGHT;
  const screenTexture = new THREE.CanvasTexture(screenCanvas);
  screenTexture.colorSpace = THREE.SRGBColorSpace;
  screenTexture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());

  const flat = container.querySelector('.hero-flat');
  async function paint() {
    await drawScreen(screenCanvas, screenContent(flat));
    screenTexture.needsUpdate = true;
  }
  await paint();
  onChange(() => {
    // The flat phone is relabelled by the same change; let that land first.
    requestAnimationFrame(() => {
      paint().catch(() => {});
    });
  });

  const phone = buildPhone(screenTexture);
  scene.add(phone);
  const shapes = buildShapes();
  for (const shape of shapes) {
    scene.add(shape);
  }

  // The pointer, from -1 to 1 across the window, eased towards.
  const pointer = { x: 0, y: 0 };
  const eased = { x: 0, y: 0, scroll: 0 };
  function onPointer(event) {
    pointer.x = (event.clientX / window.innerWidth) * 2 - 1;
    pointer.y = (event.clientY / window.innerHeight) * 2 - 1;
  }
  window.addEventListener('pointermove', onPointer, { passive: true });

  // How far the hero has scrolled away, 0 at rest to 1 once it is gone.
  function scrolled() {
    const box = container.getBoundingClientRect();
    const gone = (window.innerHeight * 0.5 - (box.top + box.height / 2)) / (box.height + window.innerHeight * 0.5);
    return Math.max(0, Math.min(1, gone));
  }

  function resize() {
    const width = Math.max(1, canvas.clientWidth);
    const height = Math.max(1, canvas.clientHeight);
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    // A narrow box steps the camera back so the shapes still fit.
    let distance = 12.5;
    if (camera.aspect < 0.9) {
      distance = 12.5 / Math.max(0.62, camera.aspect / 0.9);
    }
    camera.position.z = distance;
    camera.updateProjectionMatrix();
  }
  const sizeWatch = new ResizeObserver(resize);
  sizeWatch.observe(canvas);
  resize();

  const clock = new THREE.Clock();
  let shown = false;
  function frame() {
    const time = clock.getElapsedTime();
    eased.x += (pointer.x - eased.x) * 0.06;
    eased.y += (pointer.y - eased.y) * 0.06;
    eased.scroll += (scrolled() - eased.scroll) * 0.12;

    phone.rotation.y = -0.38 + eased.x * 0.42 + eased.scroll * 1.1 + Math.sin(time * 0.5) * 0.05;
    phone.rotation.x = 0.06 + eased.y * 0.22 - eased.scroll * 0.3;
    phone.rotation.z = 0.05 + Math.sin(time * 0.35) * 0.02;
    phone.position.y = Math.sin(time * 0.9) * 0.12 + eased.scroll * 1.2;

    for (const shape of shapes) {
      const spec = shape.userData;
      shape.rotation.x += spec.spin[0] * 0.01;
      shape.rotation.y += spec.spin[1] * 0.01;
      shape.rotation.z += spec.spin[2] * 0.01;
      const depth = 1 - spec.at[2] * 0.25;
      shape.position.x = spec.at[0] + eased.x * 0.25 * depth;
      shape.position.y = spec.at[1] + Math.sin(time * 1.1 + spec.bob) * 0.18 - eased.y * 0.18 * depth + eased.scroll * 2.4 * depth;
    }
    renderer.render(scene, camera);
    if (!shown) {
      shown = true;
      container.classList.add('scene-on');
    }
  }

  // Runs only while the hero is on screen and the tab is showing.
  let onScreen = true;
  function update() {
    if (onScreen && document.visibilityState === 'visible') {
      clock.start();
      renderer.setAnimationLoop(frame);
    } else {
      renderer.setAnimationLoop(null);
    }
  }
  const screenWatch = new IntersectionObserver(([entry]) => {
    onScreen = entry.isIntersecting;
    update();
  });
  screenWatch.observe(container);
  document.addEventListener('visibilitychange', update);

  function stop() {
    renderer.setAnimationLoop(null);
    screenWatch.disconnect();
    sizeWatch.disconnect();
    document.removeEventListener('visibilitychange', update);
    window.removeEventListener('pointermove', onPointer);
    container.classList.remove('scene-on');
    running = null;
  }
  canvas.addEventListener('webglcontextlost', (event) => {
    event.preventDefault();
    stop();
  }, { once: true });
  const still = window.matchMedia('(prefers-reduced-motion: reduce)');
  still.addEventListener('change', () => {
    if (still.matches && running) {
      stop();
      renderer.dispose();
    }
  });
  running = { stop };
  update();
}
