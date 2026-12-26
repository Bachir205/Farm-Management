// Checks how much room the kit keeps for words before a phone draws them. The
// widths here are those a browser measured with the font of the app, Inter
// SemiBold, for letters of 1000 px.
// Run with: npm run test:local
import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { roomForLine, roomForWords } from "./room-for-words.ts";

const measured = {
  Oxytetracycline: 7635,
  Vaccination: 5693,
  Reproduction: 6493,
  Distribution: 5623,
  Mouhamadou: 6650,
  Mamadou: 4816,
  Naissance: 5054,
  Entretien: 4354,
  "aujourd'hui": 5480,
  Purchase: 4542,
  Ivermectine: 5744,
  propriétaire: 5648,
  Approvisionnement: 9481,
  Fait: 1758,
  "#0231": 2985,
  "#SN-2026-000318": 9182,
  "1\u202f040\u202f000\u00a0FCFA": 7520,
  "\u221212\u202f090\u202f000\u00a0FCFA": 8789,
  "+85,000\u00a0FCFA": 6972,
};

describe("the room words need", () => {
  test("is never under what the letters take, and not much over", () => {
    for (const [word, width] of Object.entries(measured)) {
      const room = roomForLine(word, 1000);
      assert.ok(room >= width, `${word} takes ${width}, and has ${room}`);
      assert.ok(room <= width * 1.2, `${word} takes ${width}, and ${room} is kept for it`);
    }
  });

  test("is the room of the longest word, not of the longest text", () => {
    assert.equal(roomForWords("Do the Vaccination now", 15), roomForLine("Vaccination", 15));
    assert.equal(roomForWords("Vaccination\u00a0: PPR", 15), roomForLine("Vaccination", 15), "the space before a French colon is one a word ends at");
    assert.ok(roomForWords("Ma", 15) > roomForWords("tilt", 15), "two wide letters take more than four thin ones");
  });

  test("lets a line end after a hyphen, inside a tag number too", () => {
    assert.equal(roomForWords("SN-2026-000318", 15), roomForLine("000318", 15));
    assert.ok(roomForLine("SN-2026-000318", 15) > 2 * roomForWords("SN-2026-000318", 15), "on one line it takes all of it");
  });

  test("keeps an amount in one piece, as a phone does: the spaces in it never end a line", () => {
    assert.equal(roomForWords("Recettes 1\u202f040\u202f000\u00a0FCFA ce mois-ci", 14), roomForLine("1\u202f040\u202f000\u00a0FCFA", 14));
    assert.equal(roomForWords("Income 1,040,000\u00a0FCFA", 14), roomForLine("1,040,000\u00a0FCFA", 14));
  });

  test("grows with the letters, and is nothing without any", () => {
    assert.ok(Math.abs(roomForWords("Reproduction", 30) - 2 * roomForWords("Reproduction", 15)) <= 1);
    assert.equal(roomForWords("", 15), 0);
  });
});
