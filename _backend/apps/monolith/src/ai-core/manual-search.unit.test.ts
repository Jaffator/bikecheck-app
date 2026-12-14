import { reciprocalRankFusion, type ManualPassage } from './manual-search';

function passage(id: string): ManualPassage {
  return { id, text: `text ${id}`, brand: 'Fox', product: '36', source: 'Fox 36', page: 1, pageTo: 1, score: 0 };
}

describe('reciprocalRankFusion', () => {
  it('ranks a passage found by both searches above one found by a single search', () => {
    const vector = [passage('a'), passage('b'), passage('c')];
    const fullText = [passage('c'), passage('d')];

    const fused = reciprocalRankFusion([vector, fullText], 10);

    // b and d tie at 1/62; the first ranking breaks the tie.
    expect(fused.map((row) => row.id)).toEqual(['c', 'a', 'b', 'd']);
    // 1/(60+3) + 1/(60+1)
    expect(fused[0].score).toBeCloseTo(1 / 63 + 1 / 61, 6);
  });

  it('keeps only the top `limit`', () => {
    const fused = reciprocalRankFusion([[passage('a'), passage('b'), passage('c')]], 2);

    expect(fused.map((row) => row.id)).toEqual(['a', 'b']);
  });
});
