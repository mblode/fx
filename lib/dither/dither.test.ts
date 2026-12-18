import * as fc from "fast-check";
import { beforeAll, describe, expect, it } from "vitest";

import { getTargetDimensions } from "./dimensions";
import type { NoiseTexture } from "./types";
import { hexToRgb } from "./utils";

// Node has no ImageData; this is the part of it the dither core uses.
class TestImageData {
  data: Uint8ClampedArray;
  width: number;
  height: number;
  constructor(data: Uint8ClampedArray, width: number, height: number) {
    if (width <= 0 || height <= 0) {
      throw new RangeError("The source width or height is zero.");
    }
    this.data = data;
    this.width = width;
    this.height = height;
  }
}

beforeAll(() => {
  globalThis.ImageData ??= TestImageData as unknown as typeof ImageData;
});

const size = fc.integer({ max: 8000, min: 1 });
const maxWidth = fc.oneof(
  fc.constant(null),
  fc.double({ max: 9000, min: -10, noNaN: true })
);

describe("getTargetDimensions", () => {
  it("is never empty, never upscales and keeps the aspect ratio", async () => {
    await fc.assert(
      fc.property(size, size, maxWidth, (width, height, max) => {
        const out = getTargetDimensions(width, height, { maxWidth: max });

        expect(Number.isInteger(out.width)).toBe(true);
        expect(Number.isInteger(out.height)).toBe(true);
        expect(out.width).toBeGreaterThanOrEqual(1);
        expect(out.height).toBeGreaterThanOrEqual(1);
        expect(out.width).toBeLessThanOrEqual(width);
        expect(out.height).toBeLessThanOrEqual(height);
        if (max !== null && max !== undefined && max >= 1) {
          expect(out.width).toBeLessThanOrEqual(max);
        }
        // Floor to whole pixels, but never squash to less than 1 px.
        const exactHeight = (height * out.width) / width;
        expect(out.height).toBe(Math.max(1, Math.floor(exactHeight)));
      })
    );
  });

  it("keeps the original size when no maximum width is set", () => {
    expect(getTargetDimensions(640, 480, {})).toEqual({
      height: 480,
      width: 640,
    });
  });

  it("keeps a wide image at least 1 px tall while a width is being typed", () => {
    expect(getTargetDimensions(4000, 1000, { maxWidth: 1 })).toEqual({
      height: 1,
      width: 1,
    });
  });
});

describe("hexToRgb", () => {
  const digit = fc.constantFrom(..."0123456789abcdefABCDEF");

  it("reads #RGB the same as #RRGGBB", async () => {
    await fc.assert(
      fc.property(digit, digit, digit, (r, g, b) => {
        expect(hexToRgb(`#${r}${g}${b}`)).toEqual(
          hexToRgb(`#${r}${r}${g}${g}${b}${b}`)
        );
      })
    );
  });

  it("rejects partial input", () => {
    for (const value of ["#", "#F", "#FF", "#FFFF", "#FFFFF", "#GGG"]) {
      expect(() => hexToRgb(value)).toThrow();
    }
  });
});

describe("ditherImageData", () => {
  const noise: NoiseTexture = {
    data: Uint8ClampedArray.from({ length: 16 }, (_, i) => i * 16),
    height: 4,
    width: 4,
  };

  it("outputs only the two colours, at the requested size", async () => {
    const { ditherImageData } = await import("./core");
    const color = fc.constantFrom("#000000", "#FFF", "#ef4444", "3b82f6");

    await fc.assert(
      fc.property(
        fc.integer({ max: 12, min: 1 }),
        fc.integer({ max: 12, min: 1 }),
        fc.integer({ max: 4, min: 1 }),
        color,
        color,
        fc.integer({ max: 100, min: -100 }),
        fc.integer({ max: 100, min: -100 }),
        fc.uint8Array({ maxLength: 12 * 12 * 4, minLength: 12 * 12 * 4 }),
        (w, h, pixelSize, foreground, background, brightness, contrast, px) => {
          const input = new ImageData(
            Uint8ClampedArray.from(px.subarray(0, w * h * 4)),
            w,
            h
          );
          const params = {
            background,
            brightness,
            contrast,
            foreground,
            noiseSize: 4,
            pixelSize,
          };
          const target = { height: h * pixelSize, width: w * pixelSize };
          const out = ditherImageData(input, noise, params, target);

          expect(out.width).toBe(target.width);
          expect(out.height).toBe(target.height);
          const allowed = [hexToRgb(foreground), hexToRgb(background)].map(
            ({ r, g, b }) => `${r},${g},${b},255`
          );
          for (let i = 0; i < out.data.length; i += 4) {
            const pixel = `${out.data[i]},${out.data[i + 1]},${out.data[i + 2]},${out.data[i + 3]}`;
            expect(allowed).toContain(pixel);
          }
        }
      ),
      { numRuns: 200 }
    );
  });
});
