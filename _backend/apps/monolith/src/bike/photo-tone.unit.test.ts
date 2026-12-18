import sharp, { type OverlayOptions } from 'sharp';
import { readPhotoTone } from './photo-tone';

const WIDTH = 400;
const HEIGHT = 200;

// A flat background with dark blocks painted over it.
async function photo(
  background: string,
  blocks: { left: number; top: number; width: number; height: number }[] = [],
): Promise<Buffer> {
  const overlays: OverlayOptions[] = blocks.map(({ left, top, width, height }) => ({
    input: { create: { width, height, channels: 3, background: '#141414' } },
    left,
    top,
  }));
  return await sharp({ create: { width: WIDTH, height: HEIGHT, channels: 4, background } })
    .composite(overlays)
    .webp()
    .toBuffer();
}

describe('readPhotoTone', () => {
  it('reads a dark bike on studio white as white', async () => {
    const image = await photo('#fcfcfc', [{ left: 60, top: 30, width: 280, height: 150 }]);
    await expect(readPhotoTone(image)).resolves.toBe('white');
  });

  it('keeps a tight studio shot white when a tyre touches the edge', async () => {
    const image = await photo('#ffffff', [{ left: 0, top: 100, width: 120, height: 80 }]);
    await expect(readPhotoTone(image)).resolves.toBe('white');
  });

  it('reads a transparent cut-out as white, the way the app lays it out', async () => {
    const image = await photo('#00000000', [{ left: 60, top: 30, width: 280, height: 150 }]);
    await expect(readPhotoTone(image)).resolves.toBe('white');
  });

  it('reads a light wall as a scene', async () => {
    await expect(readPhotoTone(await photo('#d2ccc0'))).resolves.toBe('scene');
  });
});
