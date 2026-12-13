/**
 * The app PIN, hashed so the plain number is never stored anywhere.
 *
 * The first version was one SHA-256 of `mandoob:<userId>:<pin>`. A four-digit PIN is ten thousand
 * possibilities, so a single fast hash is a few milliseconds of work for anyone holding the value —
 * the user id was mixed in, but it is not a secret and it is not random.
 *
 * Now: PBKDF2-SHA256, a random 16-byte salt per PIN, and enough rounds to make guessing slow. The
 * salt travels inside the stored string (`pbkdf2-sha256$rounds$salt$hash`), so it syncs with the row
 * the PIN already lives in and nothing else has to be added to the database.
 *
 * Everything here runs on the phone: unlocking works with no connection.
 */

const ALGO = "pbkdf2-sha256";
/** Rounds. High enough to hurt a guesser, low enough for an old phone to unlock without a wait. */
const ROUNDS = 210_000;
const KEY_BITS = 256;

const hex = (bytes: Uint8Array) => Array.from(bytes).map((b) => b.toString(16).padStart(2, "0")).join("");
const fromHex = (s: string) => new Uint8Array((s.match(/.{2}/g) ?? []).map((h) => parseInt(h, 16)));

function randomSalt(): Uint8Array {
  const out = new Uint8Array(16);
  const c = globalThis.crypto;
  if (c && typeof c.getRandomValues === "function") {
    c.getRandomValues(out);
    return out;
  }
  for (let i = 0; i < out.length; i++) out[i] = Math.floor(Math.random() * 256);
  return out;
}

async function pbkdf2(pin: string, salt: Uint8Array, rounds: number): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error("no crypto");
  const key = await subtle.importKey("raw", new TextEncoder().encode(pin), "PBKDF2", false, ["deriveBits"]);
  const bits = await subtle.deriveBits({ name: "PBKDF2", salt: salt as unknown as BufferSource, iterations: rounds, hash: "SHA-256" }, key, KEY_BITS);
  return hex(new Uint8Array(bits));
}

/** The hash the first version wrote: one SHA-256 of `mandoob:<userId>:<pin>`, 64 hex characters. */
async function legacyHash(pin: string, userId: string): Promise<string> {
  const bytes = new TextEncoder().encode(`mandoob:${userId}:${pin}`);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return hex(new Uint8Array(digest));
}

/** A new PIN, hashed with a fresh salt. */
export async function hashPin(pin: string, _userId?: string): Promise<string> {
  const salt = randomSalt();
  const digest = await pbkdf2(pin, salt, ROUNDS);
  return `${ALGO}$${ROUNDS}$${hex(salt)}$${digest}`;
}

export interface PinCheck {
  ok: boolean;
  /**
   * Set when an old unsalted hash was accepted: the caller saves this in place of the old value, so
   * the PIN keeps working and is never asked for again. A PIN he remembers is never thrown away.
   */
  upgraded?: string;
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Does this PIN open this stored hash? An old hash is upgraded on the way through. */
export async function verifyPin(pin: string, userId: string, stored: string | null | undefined): Promise<PinCheck> {
  const value = (stored ?? "").trim();
  if (!value) return { ok: false };
  if (!value.startsWith(`${ALGO}$`)) {
    // The old format: one hash, no salt.
    const legacy = await legacyHash(pin, userId);
    if (!timingSafeEqual(legacy, value.toLowerCase())) return { ok: false };
    return { ok: true, upgraded: await hashPin(pin, userId) };
  }
  const [algo, roundsText, saltHex, digest] = value.split("$");
  if (algo !== ALGO || !saltHex || !digest) return { ok: false };
  const rounds = Number(roundsText);
  if (!Number.isFinite(rounds) || rounds < 1000) return { ok: false };
  const candidate = await pbkdf2(pin, fromHex(saltHex), rounds);
  return { ok: timingSafeEqual(candidate, digest) };
}

/** True when the stored value is one of the old unsalted hashes. */
export function pinNeedsUpgrade(stored: string | null | undefined): boolean {
  const value = (stored ?? "").trim();
  return value !== "" && !value.startsWith(`${ALGO}$`);
}
