export function generateRoomSlug(): string {
  const words = [
    'brass',
    'amber',
    'atlas',
    'delta',
    'ridge',
    'haven',
    'prime',
    'metro',
    'plaza',
    'crest',
  ];
  const bytes = new Uint8Array(3);
  globalThis.crypto.getRandomValues(bytes);
  const w = words[bytes[0] % words.length];
  const num = (((bytes[1] << 8) | bytes[2]) % 9000) + 1000;
  return `${w}-${num}`;
}
