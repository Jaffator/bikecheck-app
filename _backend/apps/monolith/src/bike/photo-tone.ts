import sharp from 'sharp';

// What a bike photo stands on: studio white, which melts into a light stage, or a real scene.
export const PHOTO_TONES = ['white', 'scene'] as const;
export type PhotoTone = (typeof PHOTO_TONES)[number];

const SAMPLE_WIDTH = 40;
const SAMPLE_HEIGHT = 20;
const CHANNELS = 3;
// WebP leaves studio white a shade off, so near-white counts.
const WHITE_FROM = 235;
// Tyres and bars touch the edges of a tight studio shot; a scene has next to no pure white there.
const WHITE_SHARE = 0.6;

// Read from the top and side edges. The bottom is left out: a studio shot has its floor shadow there.
export async function readPhotoTone(image: Buffer): Promise<PhotoTone> {
  const pixels = await sharp(image)
    .flatten({ background: '#FFFFFF' })
    .resize(SAMPLE_WIDTH, SAMPLE_HEIGHT, { fit: 'fill' })
    .toColourspace('srgb')
    .raw()
    .toBuffer();

  let edge = 0;
  let white = 0;
  for (let y = 0; y < SAMPLE_HEIGHT; y++) {
    for (let x = 0; x < SAMPLE_WIDTH; x++) {
      if (y > 0 && x > 0 && x < SAMPLE_WIDTH - 1) continue;
      const at = (y * SAMPLE_WIDTH + x) * CHANNELS;
      edge++;
      if (Math.min(pixels[at], pixels[at + 1], pixels[at + 2]) >= WHITE_FROM) white++;
    }
  }
  return white / edge >= WHITE_SHARE ? 'white' : 'scene';
}
