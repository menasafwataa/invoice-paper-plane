/**
 * The company logo's own bytes, kept on the device.
 *
 * A printed page is a canvas capture: the thermal receipt is drawn to a bitmap and sent to the printer
 * as pixels. A canvas can only draw an image whose bytes it already has, so a logo that lives on a URL
 * disappears from the paper the moment the phone is offline — and the logo is exactly what the shop
 * wants at the top of every receipt. The bytes are therefore kept here, in the phone's own storage,
 * from the moment the logo is chosen, and a print never needs the network to find them.
 */
const DB_NAME = "almandoub-logo";
const STORE = "logo";

function open(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === "undefined") return resolve(null);
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: "url" });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export type StoredLogo = { url: string; dataUrl: string };

export async function readLogos(): Promise<StoredLogo[]> {
  const db = await open();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const req = db.transaction(STORE, "readonly").objectStore(STORE).getAll();
      req.onsuccess = () => {
        db.close();
        const rows = (req.result ?? []) as StoredLogo[];
        resolve(rows.filter((r) => typeof r?.url === "string" && typeof r?.dataUrl === "string"));
      };
      req.onerror = () => {
        db.close();
        resolve([]);
      };
    } catch {
      resolve([]);
    }
  });
}

export async function saveLogo(url: string, dataUrl: string): Promise<void> {
  const db = await open();
  if (!db) return;
  try {
    const tx = db.transaction(STORE, "readwrite");
    // One logo is what a shop prints, so the newest one replaces the rest instead of piling up.
    tx.objectStore(STORE).clear();
    tx.objectStore(STORE).put({ url, dataUrl });
    tx.oncomplete = () => db.close();
    tx.onerror = () => db.close();
  } catch {
    db.close();
  }
}
