/** Seat colour from green (empty) to red (full), as in the artifact. */
export function spectrum(ratio: number): string {
  const r = Math.max(0, Math.min(1, ratio || 0));
  return `hsl(${Math.round(130 * (1 - r))},72%,44%)`;
}

/** Hue used for the "seats left" text and the Reserve button. */
export function hueFor(taken: number, cap: number): number {
  return Math.round(130 * (1 - (cap ? Math.min(1, taken / cap) : 0)));
}

/** Text colour on a Reserve button of that hue (dark on the bright middle). */
export const btnInk = (hue: number): string => (hue >= 35 && hue <= 115 ? '#011B3C' : '#FFFFFF');
