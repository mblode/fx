import * as fc from "fast-check";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { installImageData, solidImage } from "@/lib/test/image-data";

import {
  applyContrastEnhancement,
  applyDirectionalContrast,
  applyGlobalContrast,
} from "./contrast";
import { renderAsciiGrid } from "./core";
import { DEFAULT_SAMPLING_LAYOUT } from "./defaults";
import {
  findNearestCharacter,
  quantizeVector,
  squaredEuclideanDistance,
} from "./lookup";
import { toAsciiRenderOptions } from "./params";
import {
  applyBrightnessContrast,
  prepareSamplingLayout,
  rgbToLuminance,
  sampleCircle,
  sampleExternalVector,
  sampleInternalVector,
} from "./sampling";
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
          expect(options.cellWidth).toBe(
            Math.max(1, Math.floor(imageWidth / columns))
          );
          expect(options.contrastExponent).toBe(Math.max(1, contrastExponent));
          expect(options.directionalContrastExponent).toBe(
            Math.min(8, Math.max(1, contrastExponent * 2))
          );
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
        fc.integer({ max: 120, min: 1 }),
        fc.integer({ max: 120, min: 1 }),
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
      { numRuns: 40 }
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
      { numRuns: 40 }
    );
    expect(charIndex(solidImage(8, 8, 0))).toBe(0);
    expect(charIndex(solidImage(8, 8, 255))).toBe(CHARSET.length - 1);
  });
});

describe("reference models", () => {
  it("directional contrast normalises against the brightest influencing neighbour", async () => {
    await fc.assert(
      fc.property(vector, externalVector, exponent, (inner, outer, d) => {
        const { externalInfluence } = DEFAULT_SAMPLING_LAYOUT;
        const out = applyDirectionalContrast(
          inner,
          outer,
          externalInfluence,
          d
        );
        for (const [i, value] of inner.entries()) {
          const max = Math.max(
            value,
            ...externalInfluence[i].map((j) => outer[j])
          );
          const expected = max === 0 ? 0 : (value / max) ** d * max;
          expect(out[i]).toBeCloseTo(expected, 12);
        }
      })
    );
  });

  it("nearest character is the first one at minimum squared distance", async () => {
    const characters: AsciiCharacter[] = CHARSET.map((char, i) => ({
      char,
      vector: [i % 3, (i * 7) % 5, i / 9],
    }));
    await fc.assert(
      fc.property(
        fc.array(fc.double({ max: 6, min: -2, noNaN: true }), {
          maxLength: 3,
          minLength: 3,
        }),
        (v) => {
          const distances = characters.map((c) =>
            c.vector.reduce((sum, x, i) => sum + (x - v[i]) ** 2, 0)
          );
          const best = distances.indexOf(Math.min(...distances));
          expect(findNearestCharacter(v, characters)).toBe(
            characters[best].char
          );
          expect(squaredEuclideanDistance(v, characters[1].vector)).toBeCloseTo(
            distances[1],
            9
          );
        }
      )
    );
  });

  it("quantizes as a little-endian base-`levels` number of clamped bins", async () => {
    await fc.assert(
      fc.property(
        fc.array(fc.double({ max: 2, min: -1, noNaN: true }), {
          maxLength: 6,
          minLength: 1,
        }),
        fc.integer({ max: 12, min: 1 }),
        (v, levels) => {
          let expected = 0;
          for (const value of v) {
            const bin = Math.min(
              levels - 1,
              Math.floor(Math.max(0, Math.min(1, value)) * levels)
            );
            expected = expected * levels + bin;
          }
          expect(quantizeVector(v, levels)).toBe(expected);
        }
      )
    );
  });
});

// size x size image, white where `isWhite(x, y)`, black elsewhere.
const splitImage = (
  size: number,
  isWhite: (x: number, y: number) => boolean
) => {
  const image = solidImage(size, size, 0);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (isWhite(x, y)) {
        image.data.fill(255, (y * size + x) * 4, (y * size + x) * 4 + 3);
      }
    }
  }
  return image;
};

const rounded = (values: number[]) =>
  values.map((value) => Math.round(value * 1e9) / 1e9);

describe("sampling geometry", () => {
  it("spreads offsets inside the unit disk, outward from the centre", async () => {
    await fc.assert(
      fc.property(fc.integer({ max: 32, min: 1 }), (count) => {
        const { internalOffsets, externalOffsets } = prepareSamplingLayout(
          DEFAULT_SAMPLING_LAYOUT,
          8,
          8,
          count
        );
        expect(internalOffsets).toHaveLength(6);
        expect(externalOffsets).toHaveLength(10);
        const offsets = internalOffsets[0];
        expect(offsets).toHaveLength(count * 2);
        let previous = 0;
        for (let i = 0; i < count; i++) {
          const radius = Math.hypot(offsets[i * 2], offsets[i * 2 + 1]);
          expect(radius).toBeCloseTo(Math.sqrt((i + 0.5) / count), 5);
          expect(radius).toBeGreaterThan(previous);
          previous = radius;
        }
      })
    );
  });

  it("averages the luminance at each rounded, clamped offset", async () => {
    await fc.assert(
      fc.property(
        fc.integer({ max: 5, min: 1 }),
        fc.integer({ max: 5, min: 1 }),
        fc.uint8Array({ maxLength: 100, minLength: 100 }),
        fc.double({ max: 6, min: -1, noNaN: true }),
        fc.double({ max: 6, min: -1, noNaN: true }),
        fc.array(fc.double({ max: 3, min: -3, noNaN: true }), {
          maxLength: 6,
          minLength: 6,
        }),
        (width, height, px, cx, cy, raw) => {
          const image = solidImage(width, height, 0);
          image.data.set(px.subarray(0, width * height * 4));
          const offsets = new Float32Array(raw);
          let sum = 0;
          for (let i = 0; i < 3; i++) {
            const x = Math.max(
              0,
              Math.min(width - 1, Math.round(cx + offsets[i * 2]))
            );
            const y = Math.max(
              0,
              Math.min(height - 1, Math.round(cy + offsets[i * 2 + 1]))
            );
            const o = (y * width + x) * 4;
            sum += rgbToLuminance(
              image.data[o],
              image.data[o + 1],
              image.data[o + 2]
            );
          }
          expect(sampleCircle(image, cx, cy, offsets, width)).toBeCloseTo(
            sum / 3,
            9
          );
        }
      )
    );
  });

  it("places internal and external circles where the layout says", async () => {
    await fc.assert(
      fc.property(fc.integer({ max: 80, min: 20 }), (size) => {
        const layout = prepareSamplingLayout(
          DEFAULT_SAMPLING_LAYOUT,
          size,
          size,
          8
        );
        const half = size / 2;
        // Right half white: right-hand circles read 1, left-hand 0.
        const rightWhite = splitImage(size, (x) => x >= half);
        expect(rounded(sampleInternalVector(rightWhite, 0, 0, layout))).toEqual(
          [0, 1, 0, 1, 0, 1]
        );
        expect(rounded(sampleExternalVector(rightWhite, 0, 0, layout))).toEqual(
          [0, 1, 0, 1, 0, 1, 0, 1, 0, 1]
        );
        // Top 45% white: the top row reads 1, the bottom row 0.
        const topWhite = splitImage(size, (_, y) => y < size * 0.45);
        const inner = rounded(sampleInternalVector(topWhite, 0, 0, layout));
        expect([inner[0], inner[1], inner[4], inner[5]]).toEqual([1, 1, 0, 0]);
        // The same cell, shifted, samples the shifted image.
        const shifted = splitImage(size, (x) => x >= half + 1);
        expect(rounded(sampleInternalVector(shifted, 1, 0, layout))).toEqual([
          0, 1, 0, 1, 0, 1,
        ]);
      }),
      { numRuns: 30 }
    );
  });

  it("applies (v - 0.5) * contrast + 0.5 + brightness, clamped", async () => {
    await fc.assert(
      fc.property(
        vector,
        fc.double({ max: 1, min: -1, noNaN: true }),
        fc.double({ max: 3, min: 0, noNaN: true }),
        (values, brightness, contrast) => {
          const out = applyBrightnessContrast(values, brightness, contrast);
          for (const [i, value] of values.entries()) {
            const expected = Math.max(
              0,
              Math.min(1, (value - 0.5) * contrast + 0.5 + brightness)
            );
            expect(out[i]).toBeCloseTo(expected, 12);
          }
        }
      )
    );
  });
});
