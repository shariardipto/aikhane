/**
 * AES-256-GCM encryption for provider API keys at rest.
 * Uses WebCrypto only, so it works the same on Cloudflare Workers and Node.
 *
 * Stored format: "v1.<base64 iv>.<base64 ciphertext+tag>"
 */

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

export function base64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Imports the 32-byte base64 ENCRYPTION_KEY. */
export async function importEncryptionKey(base64Key: string): Promise<CryptoKey> {
  const raw = base64ToBytes(base64Key.trim());
  if (raw.length !== 32) {
    throw new Error(`ENCRYPTION_KEY must be 32 bytes (base64). Got ${raw.length} bytes.`);
  }
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export async function encryptSecret(key: CryptoKey, plaintext: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, encoder.encode(plaintext));
  return `v1.${bytesToBase64(iv)}.${bytesToBase64(new Uint8Array(ciphertext))}`;
}

export async function decryptSecret(key: CryptoKey, payload: string): Promise<string> {
  const [version, ivPart, dataPart] = payload.split(".");
  if (version !== "v1" || !ivPart || !dataPart) throw new Error("Unrecognized encrypted secret format");
  const plaintext = await crypto.subtle.decrypt({ name: "AES-GCM", iv: base64ToBytes(ivPart) }, key, base64ToBytes(dataPart));
  return decoder.decode(plaintext);
}

/** Last 4 characters, for showing "…abcd" in the admin panel without revealing the key. */
export function keyHint(secret: string): string {
  return secret.length <= 4 ? "****" : `…${secret.slice(-4)}`;
}
