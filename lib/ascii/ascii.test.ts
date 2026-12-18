import * as fc from "fast-check";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { installImageData, solidImage } from "@/lib/test/image-data";

import { applyContrastEnhancement, applyGlobalContrast } from "./contrast";
import { renderAsciiGrid } from "./core";
import { DEFAULT_SAMPLING_LAYOUT } from "./defaults";
import { findNearestCharacter, quantizeVector } from "./lookup";
import { toAsciiRenderOptions } from "./params";
import { applyBrightnessContrast, sampleCircle } from "./sampling";
import type { AsciiCharacter } from "./types";

// Glyph vectors come from canvas text rendering, which Node lacks. Give each
// charset entry a flat vector of its rank so denser characters are brighter.
vi.mock(import("./characters"), async (importOriginal) => ({
  ...(await importOriginal()),
  getCachedCharacterSet: (charset, font, cellWidth, cellHeight, layout) => ({
    cellHeight,
    cellWidth,
    characters: charset.map((char, i) => ({
      char,
      vector: layout.internal.map(() => i / Math.max(1, charset.length - 1)),
    })),
    charset,
    font,
    layout,
    maxValues: layout.internal.map(() => 1),
  }),
}));

// A monospace font measures 0.6em wide and 1em tall.
const fontContext = () => {
  let size = 10;
  return {
    get font() {
      return `${size}px monospace`;
    },
    set font(value: string) {
      size = Number.parseFloat(/(\d+(?:\.\d+)?)px/.exec(value)?.[1] ?? "10");
    },
    measureText: () => ({
      fontBoundingBoxAscent: size * 0.8,
      fontBoundingBoxDescent: size * 0.2,
      width: size * 0.6,
    }),
  };
};

class TestOffscreenCanvas {
  getContext = fontContext;
}

beforeAll(() => {
  installImageData();
  vi.stubGlobal("OffscreenCanvas", TestOffscreenCanvas);
});

const unit = fc.double({ max: 1, min: 0, noNaN: true });
const vector = fc.array(unit, { maxLength: 6, minLength: 6 });
const externalVector = fc.array(unit, { maxLength: 10, minLength: 10 });
const exponent = fc.double({ max: 8, min: 1, noNaN: true });
const CHARSET = [" ", ".", ":", "-", "=", "+", "*", "#", "%", "@"];

describe("contrast", () => {
  it("keeps values inside [0, max], finite, and leaves exponent 1 alone", async () => {
    await fc.assert(
      fc.property(
        vector,
        externalVector,
        exponent,
        exponent,
        (inner, outer, g, d) => {
          const out = applyContrastEnhancement(
            inner,
            outer,
            DEFAULT_SAMPLING_LAYOUT.externalInfluence,
            g,
            d
          );
          const max = Math.max(...inner);
          for (const [i, value] of out.entries()) {
            expect(Number.isFinite(value)).toBe(true);
            expect(value).toBeGreaterThanOrEqual(0);
            expect(value).toBeLessThanOrEqual(inner[i] + 1e-12);
            expect(value).toBeLessThanOrEqual(max + 1e-12);
          }
          expect(applyGlobalContrast(inner, 1)).toEqual(inner);
        }
      )
    );
  });

  it("keeps the brightest sample of a vector", async () => {
    await fc.assert(
      fc.property(vector, exponent, (inner, g) => {
        const out = applyGlobalContrast(inner, g);
        expect(Math.max(...out)).toBeCloseTo(Math.max(...inner), 12);
      })
    );
  });
});

describe("sampling", () => {
  it("clamps brightness/contrast output to [0, 1]", async () => {
    await fc.assert(
      fc.property(
        vector,
        fc.double({ max: 1, min: -1, noNaN: true }),
        fc.double({ max: 2, min: 0, noNaN: true }),
        (values, brightness, contrast) => {
          for (const value of applyBrightnessContrast(
            values,
            brightness,
            contrast
          )) {
            expect(value).toBeGreaterThanOrEqual(0);
            expect(value).toBeLessThanOrEqual(1);
          }
        }
      )
    );
  });

  it("reads inside the image for any centre and radius, even 1 px", async () => {
    await fc.assert(
      fc.property(
        fc.integer({ max: 4, min: 1 }),
        fc.integer({ max: 4, min: 1 }),
        fc.integer({ max: 255, min: 0 }),
        fc.double({ max: 100, min: -100, noNaN: true }),
        fc.double({ max: 100, min: -100, noNaN: true }),
        fc.array(fc.double({ max: 50, min: -50, noNaN: true }), {
          maxLength: 8,
          minLength: 2,
        }),
        (width, height, grey, x, y, raw) => {
          const offsets = new Float32Array(
            raw.slice(0, raw.length - (raw.length % 2))
          );
          const image = solidImage(width, height, grey);
          expect(sampleCircle(image, x, y, offsets, width)).toBeCloseTo(
            grey / 255,
            6
          );
        }
      )
    );
  });
});

describe("lookup", () => {
  const characters: AsciiCharacter[] = CHARSET.map((char, i) => ({
    char,
    vector: Array.from({ length: 6 }, (_, j) => ((i + j) % 7) / 6),
  }));

  it("always answers with a charset character", async () => {
    await fc.assert(
      fc.property(
        fc.array(fc.double({ noNaN: true }), { maxLength: 6 }),
        (v) => {
          expect(CHARSET).toContain(findNearestCharacter(v, characters));
        }
      )
    );
    expect(findNearestCharacter([0.5], [])).toBe(" ");
  });

  it("quantizes any vector to a key in [0, levels^n)", async () => {
    await fc.assert(
      fc.property(
        fc.array(fc.double({ noNaN: true }), { maxLength: 6, minLength: 1 }),
        fc.integer({ max: 16, min: 1 }),
        (v, levels) => {
          const key = quantizeVector(v, levels);
          expect(Number.isInteger(key)).toBe(true);
          expect(key).toBeGreaterThanOrEqual(0);
          expect(key).toBeLessThan(levels ** v.length);
        }
      )
    );
  });
});

describe("toAsciiRenderOptions", () => {
  it("gives finite, positive cells and clamped exponents", async () => {
    await fc.assert(
      fc.property(
        fc.integer({ max: 10_000, min: 1 }),
        fc.integer({ max: 200, min: 40 }),
        fc.double({ max: 10, min: -10, noNaN: true }),
        fc.boolean(),
        (imageWidth, columns, contrastExponent, ledMode) => {
          const options = toAsciiRenderOptions(
            {
              background: "#000",
              brightness: 0,
              columns,
              contrastExponent,
              foreground: "#fff",
            },
            imageWidth,
            ledMode
          );
          for (const size of [
            options.cellWidth,
            options.cellHeight,
            options.font?.size,
          ]) {
            expect(Number.isFinite(size)).toBe(true);
            expect(size).toBeGreaterThanOrEqual(1);
          }
          expect(options.contrastExponent).toBeGreaterThanOrEqual(1);
          expect(options.directionalContrastExponent).toBeGreaterThanOrEqual(1);
          expect(options.directionalContrastExponent).toBeLessThanOrEqual(8);
          if (ledMode) {
            expect(options.cellHeight).toBe(options.cellWidth);
          }
        }
      )
    );
  });
});

describe("renderAsciiGrid", () => {
  const charIndex = (image: ImageData) => {
    const { grid } = renderAsciiGrid(image, {
      cellHeight: 4,
      cellWidth: 4,
      charset: CHARSET,
      contrastExponent: 2,
      directionalContrastExponent: 4,
    });
    return CHARSET.indexOf(grid[0][0]);
  };

  it("fills columns x rows with charset characters, for any image size", async () => {
    await fc.assert(
      fc.property(
        fc.integer({ max: 300, min: 1 }),
        fc.integer({ max: 300, min: 1 }),
        fc.integer({ max: 40, min: 1 }),
        fc.integer({ max: 40, min: 1 }),
        fc.integer({ max: 255, min: 0 }),
        (width, height, cellWidth, cellHeight, grey) => {
          const { grid, brightnessGrid } = renderAsciiGrid(
            solidImage(width, height, grey),
            { cellHeight, cellWidth, charset: CHARSET }
          );
          const columns = Math.max(1, Math.floor(width / cellWidth));
          const rows = Math.max(1, Math.floor(height / cellHeight));
          expect(grid).toHaveLength(rows);
          for (const [row, line] of grid.entries()) {
            expect([...line]).toHaveLength(columns);
            for (const char of line) {
              expect(CHARSET).toContain(char);
            }
            for (const value of brightnessGrid[row]) {
              expect(Number.isFinite(value)).toBe(true);
            }
          }
        }
      ),
      { numRuns: 60 }
    );
  });

  it("never maps a brighter image to a sparser character", async () => {
    await fc.assert(
      fc.property(
        fc.integer({ max: 255, min: 0 }),
        fc.integer({ max: 255, min: 0 }),
        (a, b) => {
          const [dark, light] = a <= b ? [a, b] : [b, a];
          expect(charIndex(solidImage(8, 8, dark))).toBeLessThanOrEqual(
            charIndex(solidImage(8, 8, light))
          );
        }
      ),
      { numRuns: 60 }
    );
    expect(charIndex(solidImage(8, 8, 0))).toBe(0);
    expect(charIndex(solidImage(8, 8, 255))).toBe(CHARSET.length - 1);
  });
});
