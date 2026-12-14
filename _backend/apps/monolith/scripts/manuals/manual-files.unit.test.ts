import { brandFromPath } from './manual-files';

describe('brandFromPath', () => {
  it('reads the brand from the top folder, and from the subfolder under SRAM', () => {
    expect(brandFromPath('DT Swiss/Tech data/Hubs/DT Swiss 240 hub (MTB) - spec sheet.pdf')).toBe('DT Swiss');
    expect(brandFromPath('Fox/Forks/36.pdf')).toBe('Fox');
    expect(brandFromPath('SRAM/RockShox/Bleed Manuals/Reverb.pdf')).toBe('RockShox');
    expect(brandFromPath('SRAM/TRUVATIV/Cranks.pdf')).toBe('Truvativ');
    expect(brandFromPath('SRAM/SRAM/Eagle.pdf')).toBe('SRAM');
  });

  it('gives null for a SRAM folder that is no brand, so the Manual itself decides', () => {
    expect(brandFromPath('SRAM/_docs.sram.com - nove manualy/Service Manual - 2026+ Reba Gen B.pdf')).toBeNull();
  });
});
