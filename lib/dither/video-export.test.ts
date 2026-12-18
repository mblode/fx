import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import { getFrameCount } from "./video-export";

describe("getFrameCount", () => {
  it("samples i / fps strictly inside the duration and covers it", async () => {
    await fc.assert(
      fc.property(
        fc.integer({ max: 36_000, min: 1 }).map((ms) => ms / 100),
        fc.constantFrom(12, 23.976, 24, 25, 29.97, 30, 50, 59.94, 60),
        (duration, fps) => {
          const count = getFrameCount(duration, fps);
          expect(Number.isInteger(count)).toBe(true);
          expect(count).toBeGreaterThanOrEqual(1);
          // The last frame starts before the end...
          expect((count - 1) / fps).toBeLessThan(duration);
          // ...and together the frames reach it (to float tolerance).
          expect(count / fps).toBeGreaterThanOrEqual(duration - 1e-6);
        }
      )
    );
  });

  it("does not add a stray frame from float drift", () => {
    expect(getFrameCount(1, 30)).toBe(30);
    expect(getFrameCount(3, 30)).toBe(90);
    expect(getFrameCount(0.1, 30)).toBe(3);
  });

  it("renders nothing for empty or unknown durations", () => {
    for (const duration of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(getFrameCount(duration, 30)).toBe(0);
    }
    expect(getFrameCount(1, 0)).toBe(0);
  });
});
