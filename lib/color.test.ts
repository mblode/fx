import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import { parseHexColor } from "./color";

const hexDigit = fc.constantFrom(..."0123456789abcdefABCDEF");
const hex = (length: number) =>
  fc
    .array(hexDigit, { maxLength: length, minLength: length })
    .map((digits) => digits.join(""));

describe("parseHexColor", () => {
  it("parses #RRGGBB to bytes and round-trips", async () => {
    await fc.assert(
      fc.property(hex(6), fc.boolean(), (digits, withHash) => {
        const rgb = parseHexColor(`${withHash ? "#" : ""}${digits}`);
        expect(rgb).not.toBeNull();
        const { r, g, b } = rgb ?? { b: -1, g: -1, r: -1 };
        const back = [r, g, b]
          .map((byte) => byte.toString(16).padStart(2, "0"))
          .join("");
        expect(back).toBe(digits.toLowerCase());
      })
    );
  });

  it("returns null, never NaN, for anything but 3 or 6 hex digits", async () => {
    await fc.assert(
      fc.property(fc.string({ maxLength: 12 }), (text) => {
        const rgb = parseHexColor(text);
        const valid = /^#?([\da-f]{3}|[\da-f]{6})$/i.test(text);
        expect(rgb !== null).toBe(valid);
        for (const channel of Object.values(rgb ?? {})) {
          expect(Number.isInteger(channel)).toBe(true);
        }
      })
    );
    // The partial values the hex input passes through while typing.
    for (const partial of ["#", "#F", "#FF", "#FFFF", "#FFFFF"]) {
      expect(parseHexColor(partial)).toBeNull();
    }
  });
});
