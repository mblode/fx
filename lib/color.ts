export interface RGB {
  r: number;
  g: number;
  b: number;
}

const HEX_COLOR_REGEX = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i;
const SHORT_HEX_COLOR_REGEX = /^#?([a-f\d])([a-f\d])([a-f\d])$/i;

/**
 * Parse `#RGB` or `#RRGGBB` (the `#` is optional). Returns null for anything
 * else, including the partial values the hex input passes through while typing.
 */
export function parseHexColor(hex: string): RGB | null {
  const short = SHORT_HEX_COLOR_REGEX.exec(hex);
  const result = short
    ? HEX_COLOR_REGEX.exec(
        short
          .slice(1)
          .map((digit) => digit + digit)
          .join("")
      )
    : HEX_COLOR_REGEX.exec(hex);
  if (!result) {
    return null;
  }
  return {
    b: Number.parseInt(result[3], 16),
    g: Number.parseInt(result[2], 16),
    r: Number.parseInt(result[1], 16),
  };
}
