import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { brandFromPath, convertedManuals } from './manuals-rag-files';

describe('convertedManuals', () => {
  it('lists converted PDFs and leaves out the spare parts catalogues', () => {
    const root = mkdtempSync(join(tmpdir(), 'manuals-'));
    const add = (path: string): void => {
      mkdirSync(join(root, path, '..'), { recursive: true });
      writeFileSync(join(root, `${path}.pdf`), '');
      writeFileSync(join(root, `${path}.md`), '');
    };
    add('SRAM/RockShox/Service Manuals/Reba');
    add('SRAM/RockShox/Spare Parts Catalog/2025 RockShox Spare Part Catalog');
    add('SRAM/SRAM/Spare Parts Catalog/2025 SRAM Spare Parts Catalog');
    writeFileSync(join(root, 'SRAM/RockShox/Service Manuals/Lyrik.pdf'), '');

    expect(convertedManuals(root).map((file) => file.source)).toEqual(['SRAM/RockShox/Service Manuals/Reba.pdf']);
    rmSync(root, { recursive: true });
  });
});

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
