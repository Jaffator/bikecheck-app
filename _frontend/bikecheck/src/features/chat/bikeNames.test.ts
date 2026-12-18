import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { chatBikeNames as namesWith, type ChatNamedBike as TestBike } from "./bikeNames.ts";

function bike(id: number, year: number | null, bikename: string | null, bike_model = "Rallon"): TestBike {
  return { id, bike_brand: "Orbea", bike_model, year, bikename };
}

const chatBikeNames = (bikes: TestBike[]): Map<number, string> =>
  namesWith(bikes, (one) => [one.bike_brand, one.bike_model].join(" "));

describe("chatBikeNames", () => {
  it("keeps a name no other bike shares", () => {
    const names = chatBikeNames([bike(1, 2026, "Modrá bestie"), bike(2, 2020, null, "Occam")]);
    assert.equal(names.get(1), "Orbea Rallon");
    assert.equal(names.get(2), "Orbea Occam");
  });
  it("tells the same names apart by the year", () => {
    const names = chatBikeNames([bike(1, 2026, null), bike(2, 2023, null)]);
    assert.equal(names.get(1), "Orbea Rallon 2026");
    assert.equal(names.get(2), "Orbea Rallon 2023");
  });
  it("falls back to the nickname on the same or a missing year", () => {
    const names = chatBikeNames([bike(1, 2026, "Modrá bestie"), bike(2, 2026, "Stará"), bike(3, null, "Zimní")]);
    assert.equal(names.get(1), "Orbea Rallon · Modrá bestie");
    assert.equal(names.get(2), "Orbea Rallon · Stará");
    assert.equal(names.get(3), "Orbea Rallon · Zimní");
  });
  it("numbers what neither tells apart, the first left plain", () => {
    const names = chatBikeNames([bike(1, 2026, null), bike(2, 2026, null), bike(3, 2026, "Modrá bestie")]);
    assert.equal(names.get(1), "Orbea Rallon");
    assert.equal(names.get(2), "Orbea Rallon (2)");
    assert.equal(names.get(3), "Orbea Rallon · Modrá bestie");
  });
  it("gives a year only the bike that alone has it", () => {
    const names = chatBikeNames([bike(1, 2026, "Modrá"), bike(2, 2026, null), bike(3, 2023, null)]);
    assert.equal(names.get(1), "Orbea Rallon · Modrá");
    assert.equal(names.get(2), "Orbea Rallon");
    assert.equal(names.get(3), "Orbea Rallon 2023");
  });
});
