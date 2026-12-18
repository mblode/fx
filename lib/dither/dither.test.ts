import * as fc from "fast-check";
import { beforeAll, describe, expect, it } from "vitest";

import { installImageData } from "@/lib/test/image-data";

import { getTargetDimensions } from "./dimensions";
import type { NoiseTexture } from "./types";
import { applyBrightness, applyContrast, hexToRgb, wrap } from "./utils";

beforeAll(installImageData);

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

const pixel = (value: number) =>
  new ImageData(new Uint8ClampedArray([value, value, value, 77]), 1, 1);

describe("brightness and contrast", () => {
  const level = fc.double({ max: 200, min: -200, noNaN: true });
  it("are monotonic per channel, leave alpha alone and are no-ops at 0", async () => {
    await fc.assert(
      fc.property(
        fc.integer({ max: 255, min: 0 }),
        fc.integer({ max: 255, min: 0 }),
        level,
        fc.constantFrom(applyBrightness, applyContrast),
        (a, b, amount, adjust) => {
          const [low, high] = a <= b ? [a, b] : [b, a];
          const lowOut = adjust(pixel(low), amount).data;
          const highOut = adjust(pixel(high), amount).data;
          expect(lowOut[0]).toBeLessThanOrEqual(highOut[0]);
          expect(lowOut[3]).toBe(77);
          expect(adjust(pixel(low), 0).data[0]).toBe(low);
        }
      )
    );
  });

  it("apply the filter-effects formula to each colour channel", async () => {
    await fc.assert(
      fc.property(
        fc.uint8Array({ maxLength: 8, minLength: 8 }),
        fc.integer({ max: 100, min: -100 }),
        (px, amount) => {
          const make = () => new ImageData(Uint8ClampedArray.from(px), 2, 1);
          const bright = applyBrightness(make(), amount).data;
          const contrasted = applyContrast(make(), amount).data;
          for (let i = 0; i < px.length; i++) {
            const isAlpha = i % 4 === 3;
            expect(bright[i]).toBe(isAlpha ? px[i] : tone(px[i], amount, 0));
            expect(contrasted[i]).toBe(
              isAlpha ? px[i] : tone(px[i], 0, amount)
            );
          }
        }
      )
    );
  });

  it("treat out-of-range amounts as the ±100 limits", async () => {
    await fc.assert(
      fc.property(
        fc.integer({ max: 255, min: 0 }),
        fc.double({ max: 1e6, min: 100, noNaN: true }),
        fc.constantFrom(applyBrightness, applyContrast),
        (value, amount, adjust) => {
          expect(adjust(pixel(value), amount).data[0]).toBe(
            adjust(pixel(value), 100).data[0]
          );
          expect(adjust(pixel(value), -amount).data[0]).toBe(
            adjust(pixel(value), -100).data[0]
          );
        }
      )
    );
  });
});

describe("wrap", () => {
  it("tiles any non-negative coordinate into [0, size)", async () => {
    await fc.assert(
      fc.property(
        fc.integer({ max: 512, min: 1 }),
        fc.integer({ max: 100_000, min: 0 }),
        (size, n) => {
          const out = wrap(size, n);
          expect(out).toBeGreaterThanOrEqual(0);
          expect(out).toBeLessThan(size);
          expect(wrap(size, n + size)).toBe(out);
        }
      )
    );
  });
});

// Straight-line reference model of the dither: tone, average, threshold
// against the tiled noise, then nearest-neighbour upscale.
const clamped = (value: number) => Uint8ClampedArray.of(value)[0];
const tone = (value: number, brightness: number, contrast: number) => {
  let out = value;
  if (brightness !== 0) {
    out = clamped(out * (1 + brightness / 100));
  }
  if (contrast !== 0) {
    out = clamped((1 + contrast / 100) * (out - 128) + 128);
  }
  return out;
};

describe("ditherImageData matches the reference model", () => {
  it("pixel for pixel, for any image, noise tile and pixel size", async () => {
    const { ditherImageData } = await import("./core");
    await fc.assert(
      fc.property(
        fc.integer({ max: 6, min: 1 }),
        fc.integer({ max: 6, min: 1 }),
        fc.integer({ max: 3, min: 1 }),
        fc.integer({ max: 3, min: 1 }),
        fc.integer({ max: 3, min: 1 }),
        fc.integer({ max: 100, min: -100 }),
        fc.integer({ max: 100, min: -100 }),
        fc.uint8Array({ maxLength: 6 * 6 * 4, minLength: 6 * 6 * 4 }),
        fc.uint8Array({ maxLength: 9, minLength: 9 }),
        (w, h, pixelSize, nw, nh, brightness, contrast, px, rawNoise) => {
          const source = Uint8ClampedArray.from(px.subarray(0, w * h * 4));
          const noise: NoiseTexture = {
            data: Uint8ClampedArray.from(rawNoise.subarray(0, nw * nh)),
            height: nh,
            width: nw,
          };
          const fg = { b: 3, g: 2, r: 1 };
          const bg = { b: 30, g: 20, r: 10 };
          const out = ditherImageData(
            new ImageData(Uint8ClampedArray.from(source), w, h),
            noise,
            {
              background: "#0A141E",
              brightness,
              contrast,
              foreground: "#010203",
              noiseSize: 4,
              pixelSize,
            }
          );

          expect(out.width).toBe(w * pixelSize);
          expect(out.height).toBe(h * pixelSize);
          for (let y = 0; y < out.height; y++) {
            for (let x = 0; x < out.width; x++) {
              const sx = Math.floor(x / pixelSize);
              const sy = Math.floor(y / pixelSize);
              const i = (sy * w + sx) * 4;
              const grey = clamped(
                (tone(source[i], brightness, contrast) +
                  tone(source[i + 1], brightness, contrast) +
                  tone(source[i + 2], brightness, contrast)) /
                  3
              );
              const threshold = noise.data[(sy % nh) * nw + (sx % nw)];
              const { r, g, b } = grey > threshold ? bg : fg;
              const o = (y * out.width + x) * 4;
              expect([...out.data.subarray(o, o + 4)]).toEqual([r, g, b, 255]);
            }
          }
        }
      ),
      { numRuns: 300 }
    );
  });
});
