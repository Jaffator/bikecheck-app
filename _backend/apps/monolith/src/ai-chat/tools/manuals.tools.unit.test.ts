import type { ManualPassage, ManualSearch } from '../../ai-core/manual-search';
import { manualsTools } from './manuals.tools';

const PASSAGE: ManualPassage = {
  id: 'c1',
  text: 'RockShox Lyrik fork | Section: Torque\n\nTop cap 28 Nm',
  brand: 'RockShox',
  product: 'Lyrik',
  source: 'Service Manual - 2027+ ZEB and Lyrik',
  page: 41,
  score: 0.03,
};

describe('search_manuals', () => {
  const search = jest.fn<Promise<ManualPassage[]>, Parameters<ManualSearch['search']>>();
  const tool = manualsTools({ search }).search_manuals;

  beforeEach(() => {
    jest.clearAllMocks();
    search.mockResolvedValue([PASSAGE]);
  });

  it('searches with the brand and year the agent filled in and returns the passages without ids', async () => {
    const input = tool.inputSchema.parse({ query: 'Lyrik top cap torque', brand: 'RockShox', year: 2027 });

    const page = await tool.execute(input);

    expect(search).toHaveBeenCalledWith({ query: 'Lyrik top cap torque', brand: 'RockShox', year: 2027 });
    expect(page).toEqual({
      rows: [
        {
          text: PASSAGE.text,
          brand: 'RockShox',
          product: 'Lyrik',
          source: 'Service Manual - 2027+ ZEB and Lyrik',
          page: 41,
          score: 0.03,
        },
      ],
      total_count: 1,
    });
  });

  it('drops a year of 0, which a filling model reaches for, so no year filter applies', async () => {
    const input = tool.inputSchema.parse({ query: 'Lyrik oil volume', year: 0 });

    await tool.execute(input);

    expect(search).toHaveBeenCalledWith({ query: 'Lyrik oil volume', brand: undefined, year: undefined });
  });

  it('refuses a brand with no Manuals, so the agent cannot filter everything away', () => {
    expect(() => tool.inputSchema.parse({ query: 'x', brand: 'Magura' })).toThrow();
  });
});
