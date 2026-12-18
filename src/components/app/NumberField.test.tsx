import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { NumberField } from "./NumberField";

/** A box wired the way the invoice uses it: the number lives in the parent. */
function Harness({ onValue }: { onValue?: (n: number) => void }) {
  const [value, setValue] = useState(0);
  return (
    <NumberField
      aria-label="السعر"
      value={value}
      onValue={(n) => {
        setValue(n);
        onValue?.(n);
      }}
    />
  );
}

const box = () => screen.getByLabelText("السعر") as HTMLInputElement;

/** Types one character at a time, the way a keyboard does, re-rendering in between. */
function type(text: string) {
  box().focus();
  for (const ch of text) {
    fireEvent.input(box(), { target: { value: box().value + ch } });
  }
}

/** Leaves the field the way a finger does. */
function leave() {
  fireEvent.focusOut(box());
}

describe("NumberField", () => {
  it("keeps the decimal point he typed instead of eating it", () => {
    render(<Harness />);
    type("12.5");
    expect(box().value).toBe("12.5");
  });

  it("hands the parsed number up on every keystroke", () => {
    const seen: number[] = [];
    render(<Harness onValue={(n) => seen.push(n)} />);
    type("12.5");
    expect(seen.at(-1)).toBe(12.5);
  });

  it("leaves a trailing dot alone while he is still typing", () => {
    render(<Harness />);
    type("12.");
    expect(box().value).toBe("12.");
    type("5");
    expect(box().value).toBe("12.5");
  });

  it("accepts a comma and Arabic digits", () => {
    render(<Harness />);
    type("12,50");
    expect(box().value).toBe("12,50");
    leave();
    expect(box().value).toBe("12.5");
  });

  it("shows the number again after blur, without rounding", () => {
    render(<Harness />);
    type("12.75");
    leave();
    expect(box().value).toBe("12.75");
  });

  it("starts empty instead of a zero he has to delete", () => {
    render(<Harness />);
    expect(box().value).toBe("");
  });

  it("reads a thousands comma as a thousand, and keeps it while he types", () => {
    const seen: number[] = [];
    render(<Harness onValue={(n) => seen.push(n)} />);
    type("1,500");
    // The text stays as typed: wiping it mid-typing is what turned 1,500 into 1.5.
    expect(box().value).toBe("1,500");
    expect(seen.at(-1)).toBe(1500);
    leave();
    expect(box().value).toBe("1500");
  });

  it("still shows a number that changed from somewhere else", () => {
    function Outside() {
      const [value, setValue] = useState(0);
      return (
        <>
          <button type="button" onClick={() => setValue(99)}>
            set
          </button>
          <NumberField aria-label="السعر" value={value} onValue={setValue} />
        </>
      );
    }
    render(<Outside />);
    type("1,500");
    expect(box().value).toBe("1,500");
    fireEvent.click(screen.getByText("set"));
    expect(box().value).toBe("99");
  });
});
