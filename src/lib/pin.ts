/** Hash the app PIN so it is never stored as plain text. */
export async function hashPin(pin: string, userId: string): Promise<string> {
  const bytes = new TextEncoder().encode(`mandoob:${userId}:${pin}`);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}
