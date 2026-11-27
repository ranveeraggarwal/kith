/**
 * @fileoverview Client-side avatar image resizing, data URL encoding, and
 * deterministic warm-toned initials fallback helpers for Kith friend profiles.
 */

/** Maximum square edge length in pixels for resized uploaded avatars. */
export const MAX_AVATAR_SIZE_PX = 256;

/** Maximum raw input image file size (10 MB) accepted before client resize. */
export const MAX_AVATAR_INPUT_BYTES = 10 * 1024 * 1024;

const AVATAR_ENCODE_QUALITY = 0.85;
const JPEG_FALLBACK_BACKGROUND = '#FAF7F2';
const ALPHANUMERIC_CHAR_PATTERN = /[\p{L}\p{N}]/u;
const TAG_EMOJI_PATTERN = /\p{Extended_Pictographic}|\p{Regional_Indicator}/u;
const GRAPHEME_SEGMENTER =
  typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : null;

/** Accessible background and foreground color pair for initials avatars. */
export interface AvatarPaletteSwatch {
  background: string;
  foreground: string;
}

/** Curated 6-swatch warm journal palette meeting WCAG AA/AAA contrast. */
const AVATAR_PALETTE: readonly AvatarPaletteSwatch[] = [
  { background: '#F2D8CF', foreground: '#7A2E1B' }, // Terracotta
  { background: '#D8E6DC', foreground: '#234B32' }, // Sage
  { background: '#F2E4C4', foreground: '#6B4A10' }, // Ochre
  { background: '#DCE3EA', foreground: '#283F54' }, // Slate
  { background: '#E9D9E4', foreground: '#5B284C' }, // Plum
  { background: '#EEDCC9', foreground: '#6C3A16' }, // Siena
];

function splitGraphemes(text: string): string[] {
  if (GRAPHEME_SEGMENTER !== null) {
    return Array.from(GRAPHEME_SEGMENTER.segment(text), (part) => part.segment);
  }
  return Array.from(text);
}

function firstGrapheme(text: string): string {
  if (GRAPHEME_SEGMENTER !== null) {
    for (const part of GRAPHEME_SEGMENTER.segment(text)) {
      return part.segment;
    }
    return '';
  }
  return Array.from(text)[0] ?? '';
}

function extractInitialGrapheme(rawText: string, allowAnyFallback: boolean): string {
  const normalized = rawText.normalize('NFC').trim();
  if (normalized.length === 0) {
    return '';
  }
  const graphemes = splitGraphemes(normalized);
  const alnum = graphemes.find((grapheme) => ALPHANUMERIC_CHAR_PATTERN.test(grapheme));
  let chosen = alnum ?? '';
  if (chosen.length === 0) {
    const leading = graphemes[0] ?? '';
    if (allowAnyFallback || TAG_EMOJI_PATTERN.test(leading)) {
      chosen = leading;
    }
  }
  if (chosen.length === 0) {
    return '';
  }
  return firstGrapheme(chosen.toUpperCase());
}

function loadImageFromFile(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('We could not read that image file. Please try another photo.'));
    };
    image.src = objectUrl;
  });
}

function encodeCanvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality: number,
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob: Blob | null) => resolve(blob), mimeType, quality);
  });
}

function drawCroppedSquareCanvas(
  image: HTMLImageElement,
  fillBackground: string | null,
): HTMLCanvasElement {
  const sourceSize = Math.min(image.naturalWidth, image.naturalHeight);
  if (sourceSize <= 0) {
    throw new Error('Avatar image has invalid zero dimensions.');
  }
  const sourceX = Math.floor((image.naturalWidth - sourceSize) / 2);
  const sourceY = Math.floor((image.naturalHeight - sourceSize) / 2);
  const targetSize = Math.min(sourceSize, MAX_AVATAR_SIZE_PX);

  const canvas = document.createElement('canvas');
  canvas.width = targetSize;
  canvas.height = targetSize;

  const context = canvas.getContext('2d');
  if (context === null) {
    throw new Error('Failed to initialize 2D canvas context for avatar resize.');
  }
  if (fillBackground !== null) {
    context.fillStyle = fillBackground;
    context.fillRect(0, 0, targetSize, targetSize);
  }
  context.drawImage(
    image, sourceX, sourceY, sourceSize, sourceSize, 0, 0, targetSize, targetSize,
  );
  return canvas;
}

async function encodeAvatarImage(
  image: HTMLImageElement,
): Promise<{ blob: Blob; mimeType: string }> {
  const webpCanvas = drawCroppedSquareCanvas(image, null);
  const webpBlob = await encodeCanvasToBlob(webpCanvas, 'image/webp', AVATAR_ENCODE_QUALITY);
  if (webpBlob !== null && webpBlob.type === 'image/webp') {
    return { blob: webpBlob, mimeType: 'image/webp' };
  }

  const jpegCanvas = drawCroppedSquareCanvas(image, JPEG_FALLBACK_BACKGROUND);
  const jpegBlob = await encodeCanvasToBlob(jpegCanvas, 'image/jpeg', AVATAR_ENCODE_QUALITY);
  if (jpegBlob !== null) {
    return { blob: jpegBlob, mimeType: jpegBlob.type || 'image/jpeg' };
  }
  throw new Error('Failed to encode resized avatar image.');
}

/**
 * Computes 1-2 uppercase initials from a friend's first name and optional
 * last name or context tag without splitting Unicode grapheme clusters.
 *
 * @param firstName Required friend first name.
 * @param lastNameOrTag Optional last name or disambiguating context tag.
 * @returns Uppercase initials (1-2 graphemes), or '?' when empty.
 */
export function getFriendInitials(
  firstName: string,
  lastNameOrTag: string | null,
): string {
  const firstInitial = extractInitialGrapheme(firstName, true);
  const secondInitial =
    lastNameOrTag !== null ? extractInitialGrapheme(lastNameOrTag, false) : '';
  const combined = `${firstInitial}${secondInitial}`;
  return combined.length === 0 ? '?' : combined;
}

/**
 * Deterministically maps a friend's ID to one of the 6 curated warm-toned
 * avatar swatches using an unsigned FNV-1a hash.
 *
 * @param friendId Stable friend identifier.
 * @returns Background and foreground color swatch.
 */
export function getAvatarSwatch(friendId: string): AvatarPaletteSwatch {
  let hash = 2_166_136_261;
  for (let index = 0; index < friendId.length; index += 1) {
    hash ^= friendId.charCodeAt(index);
    hash = Math.imul(hash, 16_777_619);
  }
  const paletteIndex = (hash >>> 0) % AVATAR_PALETTE.length;
  return { ...AVATAR_PALETTE[paletteIndex] };
}

/**
 * Validates, center-crops, and resizes an uploaded image file on an HTML5
 * canvas to at most `256 x 256` pixels, encoding as `image/webp` at 0.85
 * quality with an automatic warm-paper `image/jpeg` fallback.
 *
 * @param file User-selected image file.
 * @returns Resized image Blob and its resolved MIME type.
 */
export async function resizeAvatarImage(
  file: File,
): Promise<{ blob: Blob; mimeType: string }> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Please choose an image file (JPG, PNG, or WebP).');
  }
  if (file.size > MAX_AVATAR_INPUT_BYTES) {
    throw new Error('Please choose an image smaller than 10 MB.');
  }
  if (typeof document === 'undefined') {
    throw new Error('Avatar resizing requires a browser DOM environment.');
  }
  const image = await loadImageFromFile(file);
  return encodeAvatarImage(image);
}

/**
 * Converts a Blob into a base64 Data URL string suitable for offline Local
 * Preview Mode avatar persistence.
 *
 * @param blob Image or binary Blob to encode.
 * @returns Base64-encoded Data URL string.
 */
export async function blobToDataUrl(blob: Blob): Promise<string> {
  if (typeof FileReader !== 'undefined') {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') {
          resolve(reader.result);
        } else {
          reject(new Error('FileReader did not produce a Data URL string.'));
        }
      };
      reader.onerror = () => reject(new Error('Failed to read Blob as a Data URL.'));
      reader.readAsDataURL(blob);
    });
  }

  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let index = 0; index < bytes.length; index += 1) {
    binary += String.fromCharCode(bytes[index]);
  }
  const mimeType = blob.type || 'application/octet-stream';
  return `data:${mimeType};base64,${btoa(binary)}`;
}
