// The chat's bike names: two bikes with the same title are told apart, in the bike menu and the
// thread's divider only. The title comes in as `titleOf`, so `npm test` runs this under plain Node.
// The fields of `Bike` the names read; a local shape, as the test project cannot resolve `@/`.
export interface ChatNamedBike {
  id: number;
  bike_brand: string;
  bike_model: string | null;
  year: number | null;
  bikename: string | null;
}

// ---------- Bike id → name: the year, else the nickname, else "(2)" ----------
export function chatBikeNames(
  bikes: ChatNamedBike[],
  titleOf: (bike: ChatNamedBike) => string,
): Map<number, string> {
  const names = new Map<number, string>();
  const groups = new Map<string, ChatNamedBike[]>();
  for (const bike of bikes) groups.set(titleOf(bike), [...(groups.get(titleOf(bike)) ?? []), bike]);

  for (const [title, group] of groups) {
    if (group.length === 1) {
      names.set(group[0].id, title);
      continue;
    }
    // Only a year or nickname no other bike of the group has tells it apart.
    const unique = (value: string | null, of: (other: ChatNamedBike) => string | null): boolean =>
      value !== null && value !== "" && group.filter((other) => of(other) === value).length === 1;
    const rest: ChatNamedBike[] = [];
    for (const bike of group) {
      const year = bike.year === null ? null : String(bike.year);
      if (unique(year, (other) => (other.year === null ? null : String(other.year)))) {
        names.set(bike.id, `${title} ${year}`);
      } else if (unique(bike.bikename, (other) => other.bikename)) {
        names.set(bike.id, `${title} · ${bike.bikename}`);
      } else {
        rest.push(bike);
      }
    }
    // Numbered by age, so a new bike never renames an old one.
    [...rest]
      .sort((left, right) => left.id - right.id)
      .forEach((bike, index) => names.set(bike.id, index === 0 ? title : `${title} (${index + 1})`));
  }
  return names;
}
