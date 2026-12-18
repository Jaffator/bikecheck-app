import { chunkManual, cleanMarkdown, contextHeader, type ManualMeta } from './manuals-rag-chunk';

const META: ManualMeta = {
  brand: 'RockShox',
  products: 'Reba RL, Reba Gold',
  componentType: 'fork',
  yearFrom: 2026,
  yearTo: null,
};

describe('cleanMarkdown', () => {
  it('turns CRLF into LF and drops the padding Docling puts in table cells', () => {
    const md = '## Torque\r\n\r\n| Bolt      | Nm   |\r\n|-----------|------|\r\n| Top cap   | 28   |\r\n';

    expect(cleanMarkdown(md)).toBe('## Torque\n\n| Bolt | Nm |\n| --- | --- |\n| Top cap | 28 |\n');
  });

  it('keeps the page markers and the text around them', () => {
    const md = '<!-- page 1 -->\n\nIntro\n\n<!-- page 2 -->\n\nMore\n';

    expect(cleanMarkdown(md)).toBe(md);
  });
});

describe('contextHeader', () => {
  it('names brand, products, type, years and section', () => {
    expect(contextHeader({ ...META, yearTo: 2027 }, 'Air Spring Service')).toBe(
      'RockShox Reba RL, Reba Gold fork, model years 2026–2027 | Section: Air Spring Service',
    );
  });

  it('reads an open range as "and later" and leaves years out when there are none', () => {
    expect(contextHeader(META, 'Intro')).toBe(
      'RockShox Reba RL, Reba Gold fork, model years 2026 and later | Section: Intro',
    );
    expect(contextHeader({ ...META, yearFrom: null }, 'Intro')).toBe(
      'RockShox Reba RL, Reba Gold fork | Section: Intro',
    );
  });
});

describe('chunkManual', () => {
  it('gives each chunk the page it starts on and the last heading above it', async () => {
    const md = [
      '<!-- page 1 -->',
      '',
      '## Lower Leg Service',
      '',
      'Remove the lower legs.',
      '',
      '<!-- page 2 -->',
      '',
      '<!-- image -->',
      '',
      '## Torque',
      '',
      '| Bolt | Nm |',
      '| --- | --- |',
      '| Top cap | 28 |',
    ].join('\n');
    // Small chunks, so the two pages land in separate chunks.
    const chunks = await chunkManual(md, META, 60);

    expect(chunks[0]).toMatchObject({ page: 1, pageTo: 1, section: 'Lower Leg Service' });
    expect(chunks[0].text).toContain('Remove the lower legs.');
    expect(chunks[0].text.startsWith(contextHeader(META, 'Lower Leg Service'))).toBe(true);

    const torque = chunks.find((chunk) => chunk.text.includes('Top cap'));
    expect(torque).toMatchObject({ page: 2, section: 'Torque' });
    // Docling's markers are not text for the model.
    expect(chunks.some((chunk) => chunk.text.includes('<!--'))).toBe(false);
  });

  it('gives a chunk that runs over a page break the page it ends on too', async () => {
    const md = '<!-- page 14 -->\n\n## Closing\n\nScrew in the screws.\n\n<!-- page 15 -->\n\nTighten them to 12 Nm.\n';

    const chunks = await chunkManual(md, META);

    expect(chunks).toHaveLength(1);
    expect(chunks[0]).toMatchObject({ page: 14, pageTo: 15 });
  });

  it('leaves no chunk for a page that holds only images', async () => {
    const chunks = await chunkManual('<!-- page 1 -->\n\n<!-- image -->\n\n<!-- image -->\n', META, 40);

    expect(chunks).toEqual([]);
  });
});
