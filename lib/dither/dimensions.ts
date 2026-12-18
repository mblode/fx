import type { DitherParameters } from "./types";

/**
 * The output size for a source of the given size, honoring
 * `params.maxWidth`. Shared by the renderer and the size shown in the
 * controls, so both always agree.
 *
 * A width the user is still typing (0, or a single digit) must not produce a
 * zero-sized image, so both sides are at least 1 px.
 */
export function getTargetDimensions(
  sourceWidth: number,
  sourceHeight: number,
  params: Pick<DitherParameters, "maxWidth">
): { width: number; height: number } {
  const { maxWidth } = params;

  if (
    maxWidth === null ||
    maxWidth === undefined ||
    !(maxWidth > 0) ||
    sourceWidth <= maxWidth
  ) {
    return { height: sourceHeight, width: sourceWidth };
  }

  const width = Math.max(1, Math.floor(maxWidth));
  const height = Math.max(1, Math.floor((sourceHeight * width) / sourceWidth));
  return { height, width };
}
