// The bike's model as a poster headline: as large as the card takes, smaller for a longer name.
const MAX_SIZE = 15.5;
const MAX_TWO_LINE_SIZE = 9.5;
// The line the name may fill, and how wide one bold letter runs against its size.
const LINE_WIDTH = 86;
const LETTER_WIDTH = 0.6;
// Past this many letters one line would be too small to lead the card.
const ONE_LINE_LETTERS = 14;

export interface PosterName {
  // In cqi, hundredths of the card's width.
  size: number;
  lines: 1 | 2;
}

export function posterName(name: string): PosterName {
  const fit = (letters: number): number => LINE_WIDTH / (letters * LETTER_WIDTH);
  const words = name.split(/\s+/).filter((word) => word !== "");
  if (name.length <= ONE_LINE_LETTERS || words.length < 2) {
    return { size: Math.min(MAX_SIZE, fit(Math.max(name.length, 1))), lines: 1 };
  }

  // The break that leaves the longer line as short as it gets.
  const longerLine = words
    .slice(1)
    .map((_, at) => Math.max(words.slice(0, at + 1).join(" ").length, words.slice(at + 1).join(" ").length));
  return { size: Math.min(MAX_TWO_LINE_SIZE, fit(Math.min(...longerLine))), lines: 2 };
}
