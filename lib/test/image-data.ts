// Node has no ImageData; this is the part of it the render pipelines use.
export class TestImageData {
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

export function installImageData(): void {
  globalThis.ImageData ??= TestImageData as unknown as typeof ImageData;
}

/** A width x height image filled with one grey level. */
export function solidImage(width: number, height: number, grey: number) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = grey;
    data[i + 1] = grey;
    data[i + 2] = grey;
    data[i + 3] = 255;
  }
  return new TestImageData(data, width, height) as unknown as ImageData;
}
