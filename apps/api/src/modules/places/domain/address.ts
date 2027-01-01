/**
 * The address as one key sees it (the same folding as delivery's geocode cache): Unicode
 * normalised, lower case, commas, full stops and runs of space folded to one space. Every other
 * character is kept: "1/23" and "1-23" are different addresses.
 */
export function normalisedAddress(address: string): string {
  return address
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s,.]+/gu, ' ')
    .trim();
}

/** What identifies a place within a Market. */
export function placeIdentity(address: string, postcode: string): string {
  return `${normalisedAddress(address)}|${postcode.trim().toUpperCase()}`;
}
