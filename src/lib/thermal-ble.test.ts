import { afterEach, describe, expect, it } from "vitest";
import {
  ThermalPrintError,
  failureDetail,
  pickPrinter,
  chunkBytes,
  classifyError,
  escPosRaster,
  escPosText,
  failureText,
  forgetPrinter,
  headDots,
  pickWriteCharacteristic,
  printableMm,
  savedPrinter,
  savePrinter,
} from "./thermal-ble";

type Char = Parameters<typeof pickWriteCharacteristic>[1][number];
type Service = Parameters<typeof pickWriteCharacteristic>[0][number];

function character(uuid: string, props: Partial<Char["properties"]> = {}): Char {
  return { uuid, properties: props, writeValueWithResponse: async () => undefined } as unknown as Char;
}

function service(uuid: string): Service {
  return { uuid, getCharacteristics: async () => [] } as unknown as Service;
}

/** A canvas stand-in: jsdom has no 2d context, and the bitmap code only needs the pixels. */
function fakeCanvas(width: number, height: number, black: (x: number, y: number) => boolean) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const on = black(x, y);
      data[i] = on ? 0 : 255;
      data[i + 1] = on ? 0 : 255;
      data[i + 2] = on ? 0 : 255;
      data[i + 3] = 255;
    }
  }
  const context = { getImageData: () => ({ data }) };
  return { width, height, getContext: () => context } as unknown as HTMLCanvasElement;
}

describe("print geometry", () => {
  it("uses the print head width, not the roll width", () => {
    expect(headDots(80)).toBe(576);
    expect(headDots(58)).toBe(384);
    expect(printableMm(80)).toBe(72);
    expect(printableMm(58)).toBe(48);
  });
});

describe("escPosRaster", () => {
  it("starts with init and a raster command sized to the canvas", () => {
    const bytes = escPosRaster(fakeCanvas(576, 2, () => false));
    expect(Array.from(bytes.slice(0, 10))).toEqual([0x1b, 0x40, 0x1d, 0x76, 0x30, 0x00, 72, 0, 2, 0]);
  });

  it("ends with a feed and a partial cut", () => {
    const bytes = escPosRaster(fakeCanvas(576, 1, () => false));
    expect(Array.from(bytes.slice(-7))).toEqual([0x0a, 0x0a, 0x0a, 0x1d, 0x56, 0x42, 0x00]);
  });

  it("turns a black pixel into its bit, left to right", () => {
    const bytes = escPosRaster(fakeCanvas(16, 1, (x) => x === 0 || x === 9));
    const raster = bytes.slice(10, 10 + 2);
    expect(raster[0]).toBe(0x80); // x=0 is the leftmost, highest bit of the first byte
    expect(raster[1]).toBe(0x40); // x=9 starts the second byte, one bit in
  });

  it("leaves white pixels alone", () => {
    const bytes = escPosRaster(fakeCanvas(16, 1, () => false));
    expect(Array.from(bytes.slice(10, 12))).toEqual([0, 0]);
  });

  it("reports a canvas it cannot read as a render failure", () => {
    const broken = { width: 8, height: 8, getContext: () => null } as unknown as HTMLCanvasElement;
    expect(() => escPosRaster(broken)).toThrow(ThermalPrintError);
    try {
      escPosRaster(broken);
    } catch (error) {
      expect((error as ThermalPrintError).kind).toBe("render");
    }
  });
});

describe("escPosText", () => {
  it("initializes, centres, and cuts", () => {
    const bytes = escPosText("AB");
    expect(Array.from(bytes.slice(0, 6))).toEqual([0x1b, 0x40, 0x1b, 0x61, 0x01, 65]);
  });
});

describe("chunkBytes", () => {
  it("cuts the stream into printer-sized pieces", () => {
    const pieces = chunkBytes(new Uint8Array([1, 2, 3, 4, 5]), 2);
    expect(pieces.map((p) => Array.from(p))).toEqual([[1, 2], [3, 4], [5]]);
  });

  it("keeps every byte exactly once", () => {
    const bytes = new Uint8Array(5000).map((_, i) => i & 0xff);
    const joined = chunkBytes(bytes, 180).flatMap((p) => Array.from(p));
    expect(joined).toEqual(Array.from(bytes));
  });

  it("never loops forever on a zero size", () => {
    expect(chunkBytes(new Uint8Array([1, 2]), 0).length).toBe(2);
  });
});

describe("classifyError", () => {
  it("reads the failure out of the browser's error", () => {
    expect(classifyError({ name: "NotFoundError" })).toBe("cancelled");
    expect(classifyError({ name: "SecurityError" })).toBe("permission");
    expect(classifyError({ name: "NotAllowedError" })).toBe("permission");
    expect(classifyError({ name: "NetworkError" })).toBe("connect");
    expect(classifyError({ name: "NotSupportedError" })).toBe("unsupported");
    expect(classifyError({ name: "SomethingElse" })).toBe("write");
  });

  it("calls a blocked frame a permission problem", () => {
    expect(classifyError(new Error("Access to the feature \"bluetooth\" is disallowed by permissions policy."))).toBe("permission");
  });
});

describe("failureText", () => {
  it("speaks to the shop owner in Arabic", () => {
    const text = failureText(new ThermalPrintError("no-writable"));
    expect(text).toContain("الطابعة");
    expect(failureText(new Error("boom"))).toBe("boom");
    expect(failureText(undefined)).toContain("الطابعة");
  });
});

describe("pickWriteCharacteristic", () => {
  it("prefers the well-known printer characteristic", () => {
    const chars = [character("1111", { write: true }), character("0000ff02-0000-1000-8000-00805f9b34fb", { write: true })];
    expect(pickWriteCharacteristic([service("0000ff00-0000-1000-8000-00805f9b34fb")], chars)?.uuid).toBe("0000ff02-0000-1000-8000-00805f9b34fb");
  });

  it("falls back to any writable characteristic", () => {
    const chars = [character("1111", {}), character("2222", { writeWithoutResponse: true })];
    expect(pickWriteCharacteristic([service("abcd")], chars)?.uuid).toBe("2222");
  });

  it("returns nothing when the printer takes no writes", () => {
    expect(pickWriteCharacteristic([service("abcd")], [character("1111", {})])).toBeNull();
  });
});

describe("the remembered printer", () => {
  afterEach(() => forgetPrinter());

  it("comes back the same after a reload", () => {
    savePrinter({ id: "dev-1", name: "XP-P323B", serviceUuid: "ff00", charUuid: "ff02", widthMm: 80 });
    expect(savedPrinter()).toEqual({ id: "dev-1", name: "XP-P323B", serviceUuid: "ff00", charUuid: "ff02", widthMm: 80 });
  });

  it("defaults to the 80mm roll when the stored width is unknown", () => {
    localStorage.setItem("thermal-printer", JSON.stringify({ id: "d", serviceUuid: "s", charUuid: "c" }));
    expect(savedPrinter()?.widthMm).toBe(80);
  });

  it("ignores a half-written record", () => {
    localStorage.setItem("thermal-printer", JSON.stringify({ id: "d" }));
    expect(savedPrinter()).toBeNull();
  });

  it("is gone after forgetting it", () => {
    savePrinter({ id: "dev-1", name: "", serviceUuid: "ff00", charUuid: "ff02", widthMm: 58 });
    forgetPrinter();
    expect(savedPrinter()).toBeNull();
  });
});

/** A browser stand-in with just enough Bluetooth to drive the picker. */
function fakeBluetooth(device: unknown) {
  const bluetooth = {
    requestDevice: async () => device,
    getDevices: async () => [device],
  };
  Object.defineProperty(navigator, "bluetooth", { configurable: true, value: bluetooth });
  return bluetooth;
}

function networkError(message = "GATT Server is disconnected. Cannot perform GATT operations.") {
  return Object.assign(new Error(message), { name: "NetworkError" });
}

describe("picking a printer", () => {
  afterEach(() => {
    forgetPrinter();
    // @ts-expect-error the property is added by the test
    delete navigator.bluetooth;
  });

  it("remembers the printer it connected to", async () => {
    const device = {
      id: "dev-9",
      name: "XP-P323B",
      gatt: {
        connect: async () => ({
          getPrimaryServices: async () => [
            {
              uuid: "0000ff00-0000-1000-8000-00805f9b34fb",
              getCharacteristics: async () => [character("0000ff02-0000-1000-8000-00805f9b34fb", { write: true })],
            },
          ],
        }),
      },
    };
    fakeBluetooth(device);
    const printer = await pickPrinter(80);
    expect(printer).toMatchObject({ id: "dev-9", name: "XP-P323B", charUuid: "0000ff02-0000-1000-8000-00805f9b34fb", widthMm: 80 });
    expect(savedPrinter()).toEqual(printer);
  });

  it("says which stage failed and keeps the browser's own error", async () => {
    fakeBluetooth({
      id: "dev-1",
      name: "XP-P323B",
      gatt: {
        connect: async () => {
          throw networkError();
        },
        disconnect: () => undefined,
      },
    });
    const error = await pickPrinter(80).catch((e) => e);
    expect(error).toBeInstanceOf(ThermalPrintError);
    expect((error as ThermalPrintError).kind).toBe("connect");
    const detail = failureDetail(error);
    expect(detail).toContain("NetworkError");
    expect(detail).toContain("stage=connect");
    expect(detail).toContain("XP-P323B");
  });

  it("says when the printer connects but offers nothing to write to", async () => {
    fakeBluetooth({
      id: "dev-2",
      name: "XP-P323B",
      gatt: {
        connect: async () => ({
          getPrimaryServices: async () => [
            { uuid: "0000180a-0000-1000-8000-00805f9b34fb", getCharacteristics: async () => [character("00002a29", {})] },
          ],
        }),
        disconnect: () => undefined,
      },
    });
    const error = await pickPrinter(80).catch((e) => e);
    expect((error as ThermalPrintError).kind).toBe("no-writable");
    const detail = failureDetail(error);
    expect(detail).toContain("services=0000180a");
    expect(detail).toContain("writable=none");
  });

  it("does not retry a printer that simply has nothing to write to", async () => {
    let connects = 0;
    fakeBluetooth({
      id: "dev-3",
      name: "",
      gatt: {
        connect: async () => {
          connects += 1;
          return { getPrimaryServices: async () => [] };
        },
        disconnect: () => undefined,
      },
    });
    await pickPrinter(58).catch(() => undefined);
    expect(connects).toBe(1);
  });
});
