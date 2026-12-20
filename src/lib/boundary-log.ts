import { useEffect } from "react";
import { logCrash, screenNow } from "./crash-log";

export function logBoundaryError(error: unknown, boundary: string): void {
  const err = error instanceof Error ? error : undefined;
  const message = err?.message ?? String(error ?? "");
  logCrash({
    kind: "boundary",
    message: `${boundary}: ${message}`.slice(0, 480),
    stack: err?.stack,
    screen: screenNow(),
  });
}

export function useBoundaryLog(error: unknown, boundary: string): void {
  useEffect(() => {
    logBoundaryError(error, boundary);
  }, [error, boundary]);
}
