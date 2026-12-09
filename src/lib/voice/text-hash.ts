/**
 * A short, stable fingerprint of a text (FNV-1a, two 32-bit passes, 16 hex
 * characters): which system instruction a voice session ran with, stored in
 * voice_sessions.client_diag as `instructionHash`. Two sessions with the same
 * hash ran the same prompt word for word; it identifies, it does not protect.
 * Synchronous on purpose: it runs on the way to opening the socket.
 */
export function textHash(text: string): string {
  let a = 0x811c9dc5;
  let b = 0x01000193;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x811c9dc5) + i;
  }
  const hex = (n: number) => (n >>> 0).toString(16).padStart(8, '0');
  return hex(a) + hex(b);
}
