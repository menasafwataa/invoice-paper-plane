/**
 * The pieces of the backup upload that can be checked without a database or Google Drive:
 * how the file is named, how it is compressed, and how the multipart body is framed.
 *
 * A backup of this shop is ~19 MB of JSON and ~1 MB gzipped, so the file is compressed before it
 * leaves the server. Compression uses the platform's own gzip stream (present in the worker runtime
 * and in Node), so no library is added, and the bytes are collected by hand so this works anywhere.
 */

/** A backup file is gzipped from version 3 on; older ones are plain JSON. */
export function looksGzipped(bytes: Uint8Array): boolean {
  return bytes.length > 1 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

type Bytes = Uint8Array<ArrayBuffer>;
type ByteStream = ReadableStream<Bytes>;

async function drain(stream: ByteStream): Promise<Bytes> {
  const reader = stream.getReader();
  const chunks: Bytes[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      total += value.length;
    }
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

function feed(bytes: Bytes): ByteStream {
  return new ReadableStream<Bytes>({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
}

/** The standard library's stream types disagree about BufferSource vs Uint8Array; one cast here. */
function through(bytes: Bytes, make: () => CompressionStream | DecompressionStream): ByteStream {
  const pair = make() as unknown as ReadableWritablePair<Bytes, Bytes>;
  return feed(bytes).pipeThrough(pair) as ByteStream;
}

export async function gzipText(text: string): Promise<Bytes> {
  return drain(through(new TextEncoder().encode(text), () => new CompressionStream("gzip")));
}

export async function gunzipText(bytes: Bytes): Promise<string> {
  return new TextDecoder().decode(await drain(through(bytes, () => new DecompressionStream("gzip"))));
}

export const BACKUP_MIME = "application/gzip";

export function backupFileName(at: Date = new Date()): string {
  return `sales-backup-${at.toISOString().replace(/[:.]/g, "-")}.json.gz`;
}

export function backupMetadata(name: string, userId: string): string {
  return JSON.stringify({ name, parents: ["appDataFolder"], mimeType: BACKUP_MIME, appProperties: { owner: userId } });
}

/**
 * Google Drive multipart/related body: a JSON part holding the file's metadata, then the gzipped
 * document. Built as bytes because the compressed file is small and this keeps one copy of it.
 */
export function buildBackupUploadBody(gz: Uint8Array, boundary: string, metadataJson: string): Bytes {
  const head = new TextEncoder().encode(
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadataJson}\r\n` +
      `--${boundary}\r\nContent-Type: ${BACKUP_MIME}\r\n\r\n`,
  );
  const tail = new TextEncoder().encode(`\r\n--${boundary}--`);
  const out = new Uint8Array(head.length + gz.length + tail.length);
  out.set(head, 0);
  out.set(gz, head.length);
  out.set(tail, head.length + gz.length);
  return out;
}

/** True when the error means "this database does not have that function yet". */
export function isMissingFunction(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  return (
    error.code === "PGRST202" ||
    error.code === "42883" ||
    /could not find the function|does not exist/i.test(error.message ?? "")
  );
}
