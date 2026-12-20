export type Phase1FontTone = 'light' | 'dark';

export type Rgba = { r: number; g: number; b: number; a: number };

export const PHASE1_FONT_TONE_ATTR = 'data-p1-font';

const LIGHT_TEXT: Rgba = { r: 243, g: 246, b: 247, a: 1 };
const DARK_TEXT: Rgba = { r: 28, g: 26, b: 22, a: 1 };

const DETECT_SELECTOR = '.p1-party-detail';

const ART_ROOT_SELECTOR = '.p1-encounter-has-art, .p1-sheet-has-art, .p1-char-row-has-art';

type SampleCanvas = {
  width: number;
  height: number;
  data: Uint8ClampedArray;
};

const imageCache = new Map<string, Promise<HTMLImageElement | null>>();

export function srgbChannelToLinear(channel: number) {
  const value = channel / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance(color: Pick<Rgba, 'r' | 'g' | 'b'>) {
  return 0.2126 * srgbChannelToLinear(color.r) + 0.7152 * srgbChannelToLinear(color.g) + 0.0722 * srgbChannelToLinear(color.b);
}

export function contrastRatio(a: number, b: number) {
  const lighter = Math.max(a, b);
  const darker = Math.min(a, b);
  return (lighter + 0.05) / (darker + 0.05);
}

export function fontToneForBackground(color: Pick<Rgba, 'r' | 'g' | 'b'>): Phase1FontTone {
  const background = relativeLuminance(color);
  const lightContrast = contrastRatio(background, relativeLuminance(LIGHT_TEXT));
  const darkContrast = contrastRatio(background, relativeLuminance(DARK_TEXT));
  return lightContrast >= darkContrast ? 'light' : 'dark';
}

export function compositeOver(foreground: Rgba, background: Rgba): Rgba {
  const alpha = foreground.a + background.a * (1 - foreground.a);
  if (alpha <= 0) return { r: 0, g: 0, b: 0, a: 0 };
  return {
    r: (foreground.r * foreground.a + background.r * background.a * (1 - foreground.a)) / alpha,
    g: (foreground.g * foreground.a + background.g * background.a * (1 - foreground.a)) / alpha,
    b: (foreground.b * foreground.a + background.b * background.a * (1 - foreground.a)) / alpha,
    a: alpha,
  };
}

export function parseCssColor(input: string | null | undefined): Rgba | null {
  const value = input?.trim();
  if (!value || value === 'transparent' || value === 'rgba(0, 0, 0, 0)') return { r: 0, g: 0, b: 0, a: 0 };
  const hex = value.match(/^#([0-9a-f]{3,8})$/i);
  if (hex) {
    const raw = hex[1];
    if (raw.length === 3 || raw.length === 4) {
      const r = parseInt(raw[0] + raw[0], 16);
      const g = parseInt(raw[1] + raw[1], 16);
      const b = parseInt(raw[2] + raw[2], 16);
      const a = raw.length === 4 ? parseInt(raw[3] + raw[3], 16) / 255 : 1;
      return { r, g, b, a };
    }
    if (raw.length === 6 || raw.length === 8) {
      return {
        r: parseInt(raw.slice(0, 2), 16),
        g: parseInt(raw.slice(2, 4), 16),
        b: parseInt(raw.slice(4, 6), 16),
        a: raw.length === 8 ? parseInt(raw.slice(6, 8), 16) / 255 : 1,
      };
    }
  }
  const rgb = value.match(/^rgba?\(\s*([0-9.]+)\s*[, ]\s*([0-9.]+)\s*[, ]\s*([0-9.]+)(?:\s*[,/]\s*([0-9.]+%?))?\s*\)$/i);
  if (rgb) {
    const alphaRaw = rgb[4];
    const a = alphaRaw == null ? 1 : alphaRaw.endsWith('%') ? Number(alphaRaw.slice(0, -1)) / 100 : Number(alphaRaw);
    return { r: Number(rgb[1]), g: Number(rgb[2]), b: Number(rgb[3]), a: Number.isFinite(a) ? a : 1 };
  }
  const srgb = value.match(/^color\(\s*srgb\s+([0-9.]+)\s+([0-9.]+)\s+([0-9.]+)(?:\s*\/\s*([0-9.]+%?))?\s*\)$/i);
  if (srgb) {
    const channel = (part: string) => (Number(part) <= 1 ? Number(part) * 255 : Number(part));
    const alphaRaw = srgb[4];
    const a = alphaRaw == null ? 1 : alphaRaw.endsWith('%') ? Number(alphaRaw.slice(0, -1)) / 100 : Number(alphaRaw);
    return { r: channel(srgb[1]), g: channel(srgb[2]), b: channel(srgb[3]), a: Number.isFinite(a) ? a : 1 };
  }
  return resolveCssColorInBrowser(value);
}

let cssColorCanvas: HTMLCanvasElement | null = null;

function resolveCssColorInBrowser(value: string): Rgba | null {
  if (typeof document === 'undefined') return null;
  cssColorCanvas ??= document.createElement('canvas');
  cssColorCanvas.width = 1;
  cssColorCanvas.height = 1;
  const context = cssColorCanvas.getContext('2d', { willReadFrequently: true });
  if (!context) return null;
  context.clearRect(0, 0, 1, 1);
  context.fillStyle = '#010203';
  context.fillStyle = value;
  if (context.fillStyle === '#010203' && value !== '#010203' && value !== 'rgb(1, 2, 3)') return null;
  context.fillRect(0, 0, 1, 1);
  const pixel = context.getImageData(0, 0, 1, 1).data;
  return { r: pixel[0] ?? 0, g: pixel[1] ?? 0, b: pixel[2] ?? 0, a: (pixel[3] ?? 0) / 255 };
}

export function cssUrl(value: string | null | undefined) {
  const match = value?.match(/url\((['"]?)(.*?)\1\)/i);
  const raw = match?.[2]?.trim() || '';
  const urls = raw.match(/https?:\/\/.+?(?=https?:\/\/|$)/gi);
  return urls?.[0]?.trim() || raw;
}

export function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t;
}

export function veilOpacityAt(position: number, stops: Array<[number, number]>) {
  const t = Math.min(1, Math.max(0, position));
  for (let index = 1; index < stops.length; index += 1) {
    const [endAt, endValue] = stops[index];
    const [startAt, startValue] = stops[index - 1];
    if (t <= endAt) {
      const span = endAt - startAt || 1;
      return lerp(startValue, endValue, (t - startAt) / span);
    }
  }
  return stops[stops.length - 1]?.[1] ?? 0;
}

export function encounterVeilStops(darkTone: boolean): Array<[number, number]> {
  return darkTone
    ? [
        [0, 0.52],
        [0.45, 0.28],
        [1, 0.46],
      ]
    : [
        [0, 0.72],
        [0.45, 0.55],
        [1, 0.66],
      ];
}

export function sheetVeilStops(darkTone: boolean): Array<[number, number]> {
  return darkTone
    ? [
        [0, 0.52],
        [0.42, 0.28],
        [1, 0.46],
      ]
    : [
        [0, 0.94],
        [0.42, 0.8],
        [1, 0.9],
      ];
}

export function charRowVeilOpacityAt(xRatio: number) {
  return veilOpacityAt(xRatio, [
    [0, 0.88],
    [0.42, 0.4],
    [0.62, 0.12],
    [1, 0.58],
  ]);
}

export function coverSampleRect(
  imageWidth: number,
  imageHeight: number,
  boxWidth: number,
  boxHeight: number,
  positionX: number,
  positionY: number,
) {
  const scale = Math.max(boxWidth / imageWidth, boxHeight / imageHeight);
  const drawWidth = imageWidth * scale;
  const drawHeight = imageHeight * scale;
  const offsetX = (boxWidth - drawWidth) * positionX;
  const offsetY = (boxHeight - drawHeight) * positionY;
  return { scale, drawWidth, drawHeight, offsetX, offsetY };
}

export function averageSample(sample: SampleCanvas, x: number, y: number, width: number, height: number): Rgba {
  const left = Math.max(0, Math.floor(x));
  const top = Math.max(0, Math.floor(y));
  const right = Math.min(sample.width, Math.ceil(x + width));
  const bottom = Math.min(sample.height, Math.ceil(y + height));
  if (right <= left || bottom <= top) return { r: 0, g: 0, b: 0, a: 0 };
  let r = 0;
  let g = 0;
  let b = 0;
  let count = 0;
  const stepX = Math.max(1, Math.floor((right - left) / 12));
  const stepY = Math.max(1, Math.floor((bottom - top) / 8));
  for (let py = top; py < bottom; py += stepY) {
    for (let px = left; px < right; px += stepX) {
      const index = (py * sample.width + px) * 4;
      r += sample.data[index] ?? 0;
      g += sample.data[index + 1] ?? 0;
      b += sample.data[index + 2] ?? 0;
      count += 1;
    }
  }
  if (!count) return { r: 0, g: 0, b: 0, a: 0 };
  return { r: r / count, g: g / count, b: b / count, a: 1 };
}

function readCssVarColor(name: string, fallback: Rgba): Rgba {
  if (typeof document === 'undefined') return fallback;
  const parsed = parseCssColor(getComputedStyle(document.documentElement).getPropertyValue(name));
  return parsed && parsed.a > 0 ? parsed : fallback;
}

function pageColor() {
  return readCssVarColor('--p1-bg-page', { r: 13, g: 17, b: 20, a: 1 });
}

function nightScrim(): Rgba {
  return { r: 13, g: 17, b: 20, a: 1 };
}

function parsePositionToken(token: string, fallback: number) {
  const value = token.trim().toLowerCase();
  if (value === 'left' || value === 'top') return 0;
  if (value === 'center') return 0.5;
  if (value === 'right' || value === 'bottom') return 1;
  if (value.endsWith('%')) {
    const parsed = Number(value.slice(0, -1));
    return Number.isFinite(parsed) ? parsed / 100 : fallback;
  }
  return fallback;
}

export function parseBackgroundPosition(value: string | null | undefined): { x: number; y: number } {
  const parts = (value ?? 'center top').trim().split(/\s+/);
  if (parts.length === 1) return { x: parsePositionToken(parts[0], 0.5), y: 0.5 };
  return { x: parsePositionToken(parts[0], 0.5), y: parsePositionToken(parts[1], 0) };
}

function loadSampleImage(url: string) {
  const cached = imageCache.get(url);
  if (cached) return cached;
  const pending = new Promise<HTMLImageElement | null>((resolve) => {
    const image = new Image();
    image.decoding = 'async';
    image.referrerPolicy = 'no-referrer';
    image.crossOrigin = 'anonymous';
    image.onload = () => resolve(image);
    image.onerror = () => {
      void fetch(url, { mode: 'cors', credentials: 'omit' })
        .then((response) => (response.ok ? response.blob() : Promise.reject(new Error('art fetch failed'))))
        .then((blob) => {
          const objectUrl = URL.createObjectURL(blob);
          const retry = new Image();
          retry.onload = () => {
            URL.revokeObjectURL(objectUrl);
            resolve(retry);
          };
          retry.onerror = () => {
            URL.revokeObjectURL(objectUrl);
            resolve(null);
          };
          retry.src = objectUrl;
        })
        .catch(() => resolve(null));
    };
    image.src = url;
  });
  imageCache.set(url, pending);
  return pending;
}

function drawCoverSample(
  image: HTMLImageElement,
  boxWidth: number,
  boxHeight: number,
  positionX: number,
  positionY: number,
): SampleCanvas | null {
  const width = Math.max(1, Math.round(boxWidth));
  const height = Math.max(1, Math.round(boxHeight));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) return null;
  const fit = coverSampleRect(image.naturalWidth || image.width, image.naturalHeight || image.height, width, height, positionX, positionY);
  try {
    context.drawImage(image, fit.offsetX, fit.offsetY, fit.drawWidth, fit.drawHeight);
    const pixels = context.getImageData(0, 0, width, height);
    return { width, height, data: pixels.data };
  } catch {
    return null;
  }
}

function sampleSize(rect: DOMRect) {
  const maxSide = 280;
  const scale = Math.min(1, maxSide / Math.max(rect.width, rect.height, 1));
  return {
    width: Math.max(1, Math.round(rect.width * scale)),
    height: Math.max(1, Math.round(rect.height * scale)),
    scale,
  };
}

async function sampleArtLayer(layer: HTMLElement): Promise<{ rect: DOMRect; sample: SampleCanvas | null; fallback: Rgba }> {
  const rect = layer.getBoundingClientRect();
  const style = getComputedStyle(layer);
  const fallback = parseCssColor(style.backgroundColor) ?? pageColor();
  const url = cssUrl(style.backgroundImage);
  if (!url || rect.width < 2 || rect.height < 2) return { rect, sample: null, fallback: fallback.a > 0 ? fallback : pageColor() };
  const image = await loadSampleImage(url);
  if (!image) return { rect, sample: null, fallback: fallback.a > 0 ? fallback : pageColor() };
  const size = sampleSize(rect);
  const position = parseBackgroundPosition(style.backgroundPosition);
  return { rect, sample: drawCoverSample(image, size.width, size.height, position.x, position.y), fallback: fallback.a > 0 ? fallback : pageColor() };
}

async function sampleCharRowArt(row: HTMLElement): Promise<{ rect: DOMRect; sample: SampleCanvas | null; fallback: Rgba }> {
  const rect = row.getBoundingClientRect();
  const image = row.querySelector<HTMLImageElement>('.p1-char-row-art img');
  const fallback = pageColor();
  if (!image?.currentSrc && !image?.src) return { rect, sample: null, fallback };
  const loaded = image.complete && image.naturalWidth > 0 ? image : await loadSampleImage(image.currentSrc || image.src);
  if (!loaded) return { rect, sample: null, fallback };
  const size = sampleSize(rect);
  const positionY = Number.parseFloat(getComputedStyle(image).objectPosition.split(/\s+/)[1] ?? '30') / 100;
  return {
    rect,
    sample: drawCoverSample(loaded, size.width, size.height, 0.5, Number.isFinite(positionY) ? positionY : 0.3),
    fallback,
  };
}

function elementBackground(element: Element): Rgba {
  return parseCssColor(getComputedStyle(element).backgroundColor) ?? { r: 0, g: 0, b: 0, a: 0 };
}

function collectOverlayLayers(element: Element, stopAt: Element) {
  const layers: Rgba[] = [];
  let current: Element | null = element;
  while (current && current !== stopAt) {
    const color = elementBackground(current);
    if (color.a > 0.01) layers.push(color);
    current = current.parentElement;
  }
  return layers.reverse();
}

function applyVeil(base: Rgba, veilColor: Rgba, opacity: number): Rgba {
  return compositeOver({ ...veilColor, a: opacity }, { ...base, a: 1 });
}

function flattenBackground(base: Rgba, layers: Rgba[]) {
  return layers.reduce((current, layer) => compositeOver(layer, { ...current, a: 1 }), { ...base, a: 1 });
}

function localSampleRect(element: Element, rootRect: DOMRect, sample: SampleCanvas) {
  const rect = element.getBoundingClientRect();
  const scaleX = sample.width / Math.max(rootRect.width, 1);
  const scaleY = sample.height / Math.max(rootRect.height, 1);
  return {
    x: (rect.left - rootRect.left) * scaleX,
    y: (rect.top - rootRect.top) * scaleY,
    width: Math.max(1, rect.width * scaleX),
    height: Math.max(1, rect.height * scaleY),
    yRatio: rootRect.height > 0 ? (rect.top + rect.height / 2 - rootRect.top) / rootRect.height : 0.5,
    xRatio: rootRect.width > 0 ? (rect.left + rect.width / 2 - rootRect.left) / rootRect.width : 0.5,
  };
}

function detectToneForElement(
  element: Element,
  root: Element,
  art: { rect: DOMRect; sample: SampleCanvas | null; fallback: Rgba },
  veilFor: (local: ReturnType<typeof localSampleRect>) => { color: Rgba; opacity: number } | null,
) {
  const sample = art.sample ?? { width: 1, height: 1, data: new Uint8ClampedArray([art.fallback.r, art.fallback.g, art.fallback.b, 255]) };
  const local = localSampleRect(element, art.rect, sample);
  const sampled = art.sample ? averageSample(art.sample, local.x, local.y, local.width, local.height) : art.fallback;
  const base = sampled.a > 0 ? sampled : art.fallback;
  const veil = veilFor(local);
  const veiled = veil ? applyVeil(base, veil.color, veil.opacity) : base;
  const overlays = collectOverlayLayers(element, root);
  return { tone: fontToneForBackground(flattenBackground(veiled, overlays)), local };
}

function artRootKind(root: Element) {
  if (root.classList.contains('p1-char-row-has-art')) return 'row' as const;
  if (root.classList.contains('p1-sheet-has-art')) return 'sheet' as const;
  return 'encounter' as const;
}

function candidatesIn(root: Element) {
  return [...root.querySelectorAll(DETECT_SELECTOR)].filter((element) => {
    if (!(element instanceof HTMLElement)) return false;
    if (element.closest('[data-p1-font-skip]')) return false;
    const rect = element.getBoundingClientRect();
    return rect.width >= 8 && rect.height >= 8;
  });
}

function clearFontTones(root: ParentNode = document) {
  root.querySelectorAll(`[${PHASE1_FONT_TONE_ATTR}]`).forEach((element) => {
    element.removeAttribute(PHASE1_FONT_TONE_ATTR);
  });
}

export async function applyPhase1BackgroundFonts(scope: ParentNode = document) {
  const roots = [...scope.querySelectorAll(ART_ROOT_SELECTOR)];
  if (scope instanceof Element && scope.matches(ART_ROOT_SELECTOR)) roots.unshift(scope);
  const live = new Set<Element>();

  for (const root of roots) {
    const kind = artRootKind(root);
    const darkTone = root.classList.contains('p1-sheet-art-dark');
    const sampled =
      kind === 'row'
        ? await sampleCharRowArt(root as HTMLElement)
        : await sampleArtLayer(
            (root.querySelector(kind === 'sheet' ? '.p1-sheet-art-layer' : '.p1-encounter-art-layer') as HTMLElement | null) ?? (root as HTMLElement),
          );
    const art = !sampled.sample && darkTone ? { ...sampled, fallback: nightScrim() } : sampled;
    const page = pageColor();
    const veilColor = darkTone ? nightScrim() : page;

    for (const element of candidatesIn(root)) {
      const nestedArtRow = element.closest('.p1-char-row-has-art');
      if (kind !== 'row' && nestedArtRow && nestedArtRow !== root) continue;
      const wash = elementBackground(element);
      const { tone: detected } = detectToneForElement(element, root, art, (local) =>
        kind === 'row'
          ? { color: page, opacity: charRowVeilOpacityAt(local.xRatio) }
          : {
              color: veilColor,
              opacity: veilOpacityAt(local.yRatio, kind === 'sheet' ? sheetVeilStops(darkTone) : encounterVeilStops(darkTone)),
            },
      );
      const tone = darkTone && wash.a < 0.75 ? 'light' : detected;
      element.setAttribute(PHASE1_FONT_TONE_ATTR, tone);
      live.add(element);
    }
  }

  scope.querySelectorAll(`[${PHASE1_FONT_TONE_ATTR}]`).forEach((element) => {
    if (!live.has(element)) element.removeAttribute(PHASE1_FONT_TONE_ATTR);
  });
}

export function startPhase1BackgroundFontDetector() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return () => undefined;
  let frame = 0;
  let stopped = false;
  let running = false;
  let queued = false;
  const run = () => {
    if (stopped) return;
    if (running) {
      queued = true;
      return;
    }
    running = true;
    void applyPhase1BackgroundFonts(document).finally(() => {
      running = false;
      if (queued && !stopped) {
        queued = false;
        schedule();
      }
    });
  };
  const schedule = () => {
    if (stopped || frame) return;
    frame = window.requestAnimationFrame(() => {
      frame = 0;
      run();
    });
  };

  const observer = new MutationObserver(schedule);
  observer.observe(document.documentElement, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['class', 'style', 'data-theme', 'data-css-theme', 'src'],
  });
  window.addEventListener('resize', schedule);
  window.addEventListener('scroll', schedule, true);
  document.addEventListener('load', schedule, true);
  schedule();

  return () => {
    stopped = true;
    observer.disconnect();
    window.removeEventListener('resize', schedule);
    window.removeEventListener('scroll', schedule, true);
    document.removeEventListener('load', schedule, true);
    if (frame) window.cancelAnimationFrame(frame);
    clearFontTones();
  };
}
