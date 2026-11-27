/**
 * @fileoverview Client-side avatar image resizing, data URL encoding, and
 * deterministic warm-toned initials fallback helpers for Kith friend profiles.
 */

/** Maximum square edge length in pixels for resized uploaded avatars. */
export const MAX_AVATAR_SIZE_PX = 256;

const AVATAR_ENCODE_QUALITY = 0.85;
const ALPHANUMERIC_CHAR_PATTERN = /[\p{L}\p{N}]/u;

/** Accessible background and foreground color pair for initials avatars. */
export interface AvatarPaletteSwatch {
  background: string;
  foreground: string;
}

/**
 * Curated 6-swatch warm journal palette (Terracotta, Sage, Ochre, Slate,
 * Plum, Siena) meeting WCAG AA/AAA foreground contrast.
 */
const AVATAR_PALETTE: readonly AvatarPaletteSwatch[] = [
  { background: '#F2D8CF', foreground: '#7A2E1B' }, // Terracotta
  { background: '#D8E6DC', foreground: '#234B32' }, // Sage
  { background: '#F2E4C4', foreground: '#6B4A10' }, // Ochre
  { background: '#DCE3EA', foreground: '#283F54' }, // Slate
  { background: '#E9D9E4', foreground: '#5B284C' }, // Plum
  { background: '#EEDCC9', foreground: '#6C3A16' }, // Siena
];

/**
 * Extracts the first alphanumeric character from a text string, if present.
 *
 * @param text Input string to scan.
 * @returns First alphanumeric character or empty string.
 */
function findFirstAlphanumeric(text: string): string {
  const match = ALPHANUMERIC_CHAR_PATTERN.exec(text.trim());
  if (match === null) {
    return '';
  }
  return match[0];
}

/**
 * Loads an uploaded image File into an HTMLImageElement using an object URL.
 *
 * @param file User-selected image file.
 * @returns Loaded HTMLImageElement with natural dimensions populated.
 */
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
      reject(new Error('Failed to decode avatar image file.'));
    };

    image.src = objectUrl;
  });
}

/**
 * Encodes an HTMLCanvasElement to a Blob with the requested MIME type.
 *
 * @param canvas Rendered square avatar canvas.
 * @param mimeType Desired output MIME type.
 * @param quality Lossy encoding quality between 0 and 1.
 * @returns Encoded Blob, or null if the browser declined encoding.
 */
function encodeCanvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality: number,
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob(
      (blob: Blob | null) => {
        resolve(blob);
      },
      mimeType,
      quality,
    );
  });
}

/**
 * Computes 1-2 uppercase initials from a friend's first name and optional
 * last name or context tag.
 *
 * @param firstName Required friend first name.
 * @param lastNameOrTag Optional last name or disambiguating context tag.
 * @returns Uppercase initials (1-2 characters), or '?' when empty.
 */
export function getFriendInitials(
  firstName: string,
  lastNameOrTag: string | null,
): string {
  const trimmedFirst = firstName.trim();
  const firstChar = findFirstAlphanumeric(trimmedFirst) || trimmedFirst.charAt(0);
  const secondChar = lastNameOrTag !== null
    ? findFirstAlphanumeric(lastNameOrTag)
    : '';

  const combined = `${firstChar}${secondChar}`.toUpperCase();
  if (combined.length === 0) {
    return '?';
  }
  return combined;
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
 * Center-crops and resizes an uploaded image file on an HTML5 canvas to at
 * most `256 x 256` pixels, encoding as `image/webp` at 0.85 quality with an
 * automatic `image/jpeg` fallback.
 *
 * @param file User-selected image file.
 * @returns Resized image Blob and its resolved MIME type.
 */
export async function resizeAvatarImage(
  file: File,
): Promise<{ blob: Blob; mimeType: string }> {
  if (typeof document === 'undefined') {
    throw new Error('Avatar resizing requires a browser DOM environment.');
  }

  const image = await loadImageFromFile(file);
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

  context.drawImage(
    image,
    sourceX,
    sourceY,
    sourceSize,
    sourceSize,
    0,
    0,
    targetSize,
    targetSize,
  );

  const webpBlob = await encodeCanvasToBlob(
    canvas,
    'image/webp',
    AVATAR_ENCODE_QUALITY,
  );
  if (webpBlob !== null && webpBlob.type === 'image/webp') {
    return { blob: webpBlob, mimeType: 'image/webp' };
  }

  const jpegBlob = await encodeCanvasToBlob(
    canvas,
    'image/jpeg',
    AVATAR_ENCODE_QUALITY,
  );
  if (jpegBlob !== null) {
    return { blob: jpegBlob, mimeType: jpegBlob.type || 'image/jpeg' };
  }

  throw new Error('Failed to encode resized avatar image.');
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
      reader.onerror = () => {
        reject(new Error('Failed to read Blob as a Data URL.'));
      };
      reader.readAsDataURL(blob);
    });
  }

  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let index = 0; index < bytes.length; index += 1) {
    binary += String.fromCharCode(bytes[index]);
  }
  const mimeType = blob.type || 'application/octet-stream';
  return `data:${mimeType};base64,${btoa(binary)}`;
}
