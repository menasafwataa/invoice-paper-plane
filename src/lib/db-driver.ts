import type { DbRequest, DbResponse, SnapshotForDb } from "./local-db";

export interface DbDriver {
  readonly kind: "sqljs" | "native";
  init(snapshot: SnapshotForDb | null): Promise<void>;
  request<T = unknown>(req: DbRequest): Promise<T>;
  close(): Promise<void>;
}

export interface NativeBridge {
  isNative(): boolean;
}

let nativeBlocked = false;

export function resetDriverChoiceForTests(): void {
  nativeBlocked = false;
}

export function noteNativeFailed(): void {
  nativeBlocked = true;
}

export function nativeIsBlocked(): boolean {
  return nativeBlocked;
}

export async function loadNativeDriver(): Promise<((snapshot: SnapshotForDb | null) => Promise<DbDriver>) | null> {
  if (nativeBlocked) return null;
  try {
    const specifier = "@capacitor-community/sqlite";
    const mod = (await import(/* @vite-ignore */ specifier)) as unknown as {
      createNativeDriver?: (snapshot: SnapshotForDb | null) => Promise<DbDriver>;
    };
    return mod?.createNativeDriver ?? null;
  } catch {
    return null;
  }
}

export async function chooseDriver(
  isNative: () => boolean,
  openSqlJs: (snapshot: SnapshotForDb | null) => Promise<DbDriver>,
  snapshot: SnapshotForDb | null,
): Promise<DbDriver> {
  let native = false;
  try {
    native = isNative();
  } catch {
    native = false;
  }
  if (native && !nativeBlocked) {
    const make = await loadNativeDriver();
    if (make) {
      try {
        return await make(snapshot);
      } catch {
        noteNativeFailed();
      }
    } else {
      noteNativeFailed();
    }
  }
  return openSqlJs(snapshot);
}

export type { DbRequest, DbResponse, SnapshotForDb };
