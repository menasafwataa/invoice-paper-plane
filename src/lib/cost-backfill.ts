import type { QueryClient } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";
import { toast } from "sonner";
import { fillMissingLineCostsBatch } from "./data";
import { t } from "./i18n";
import { storedUserId } from "./auth-session";

/**
 * Filling in the cost of sale lines that were saved with none, in the background.
 *
 * The sweep used to run as one request from the product save. On a history of 67,000 lines that
 * request passes the database's own statement timeout, so the save half-succeeded: the item was
 * saved, the old lines kept no cost, and all he got was «جرّب تحفظ التكلفة تاني» — with no way to
 * tell whether anything would ever happen.
 *
 * Now the work is done in small rounds by fill_missing_line_costs_batch, each round bounded so it
 * cannot time out, and the rounds run on their own until nothing is left. A round that cannot reach
 * the server leaves the work pending, and the next time the app opens it carries on from where it
 * stopped: every round only touches lines that still have no cost, so resuming is just running it.
 *
 * Which cost a line gets is not decided here: the database takes it from the item's last purchase
 * invoice, and from the item card only when there is no purchase to take it from.
 */

export type CostBackfillStatus = "idle" | "running" | "done" | "pending" | "stuck" | "missing";

export interface CostBackfillState {
  status: CostBackfillStatus;
  /** Lines fixed since this sweep started (not a running total across app starts). */
  fixed: number;
  /** Sale lines in the company still without a cost. */
  remaining: number;
  /** Of those, the ones nothing can be taken from: no purchase and no cost on the item card. */
  stuck: number;
}

const EMPTY: CostBackfillState = { status: "idle", fixed: 0, remaining: 0, stuck: 0 };

let state: CostBackfillState = EMPTY;
let running: Promise<void> | null = null;
const listeners = new Set<() => void>();

const storageKey = () => {
  const uid = storedUserId();
  return uid ? `cost-backfill:${uid}` : null;
};

function notify(): void {
  for (const listener of listeners) listener();
}

function set(next: Partial<CostBackfillState>): void {
  state = { ...state, ...next };
  const key = storageKey();
  // Only what a later start needs: whether there is work left, and how much. The count of what was
  // fixed belongs to the run that fixed it, not to the next launch.
  if (key) {
    try {
      localStorage.setItem(key, JSON.stringify({ status: state.status, remaining: state.remaining, stuck: state.stuck }));
    } catch {
      /* storage full or refused: the sweep still works, it just cannot be resumed across starts */
    }
  }
  notify();
}

/** Reads what the last start left behind, once per app start. */
function hydrate(): void {
  if (state.status !== "idle") return;
  const key = storageKey();
  if (!key) return;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return;
    const saved = JSON.parse(raw) as { status?: CostBackfillStatus; remaining?: number; stuck?: number };
    if (!saved || typeof saved !== "object") return;
    // «running» on the way out means the app closed mid-sweep: the work is still pending.
    const status = saved.status === "running" ? "pending" : saved.status;
    if (status === "pending" || status === "stuck" || status === "done" || status === "missing") {
      state = { status, fixed: 0, remaining: Number(saved.remaining) || 0, stuck: Number(saved.stuck) || 0 };
    }
  } catch {
    /* a saved value we cannot read is the same as none */
  }
}

export function subscribeCostBackfill(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function costBackfillSnapshot(): CostBackfillState {
  hydrate();
  return state;
}

/** The sweep's state for a screen: what is left, and whether it is running, waiting or stuck. */
/**
 * True when the server answered that the fill function itself is not there — a database that has
 * not been given the SQL. Retrying will never help, so this is not treated as «try again later».
 */
export function missingFillFunction(error: unknown): boolean {
  const text = error instanceof Error ? error.message : String(error ?? "");
  return /could not find the function|function [^ ]+ does not exist|schema cache|PGRST202/i.test(text);
}

export function useCostBackfill(): CostBackfillState {
  return useSyncExternalStore(subscribeCostBackfill, costBackfillSnapshot, () => EMPTY);
}

/** Rounds per run: 40 × 2,000 lines is 80,000 lines, more than his whole history. */
const MAX_ROUNDS = 40;
const BATCH = 2000;

/**
 * Runs rounds until there is nothing left, nothing more can be done, or the server cannot be
 * reached. Safe to call from anywhere: a second call while one is running joins it.
 */
export function startCostBackfill(qc?: QueryClient): Promise<void> {
  if (running) return running;
  running = (async () => {
    set({ status: "running", fixed: 0 });
    let fixed = 0;
    try {
      for (let round = 0; round < MAX_ROUNDS; round++) {
        const answer = await fillMissingLineCostsBatch(BATCH);
        fixed += answer.fixed;
        if (answer.remaining <= 0) {
          set({ status: "done", fixed, remaining: 0, stuck: 0 });
          break;
        }
        if (answer.fixed <= 0) {
          // Nothing moved: what is left has no purchase and no cost on the item card. Saying
          // "try again" would be a lie; the screen says what is missing instead.
          set({ status: "stuck", fixed, remaining: answer.remaining, stuck: answer.stuck });
          break;
        }
        set({ fixed, remaining: answer.remaining, stuck: answer.stuck });
      }
      if (state.status === "running") {
        // Still work left after the rounds this run allows: it carries on next time the app opens.
        set({ status: "pending", fixed });
      }
    } catch (error) {
      // A database that was never given the fill function cannot answer at all. That is not a
      // connection problem, and treating it as one hid it: the screen kept saying the repair would
      // carry on by itself while entering a price could never move a line. It says so now.
      if (missingFillFunction(error)) set({ status: "missing", fixed, remaining: 0, stuck: 0 });
      // The server could not answer. The work is not lost: the next start carries on from the
      // lines that still have no cost.
      else set({ status: "pending", fixed });
    } finally {
      running = null;
    }
    if (fixed > 0 && qc) {
      await qc.invalidateQueries({ queryKey: ["invoices"] });
      await qc.invalidateQueries({ queryKey: ["profits"] });
    }
    if (fixed > 0) {
      toast.success(t("اتصلح {n} بند قديم كان من غير تكلفة", { n: String(fixed) }));
    }
  })();
  return running;
}

/** Called when the app opens: picks up a sweep that did not finish last time. */
export function resumeCostBackfillIfPending(qc?: QueryClient): void {
  hydrate();
  if (state.status === "pending") void startCostBackfill(qc);
}

/** Forgets the saved state. For tests and for a sign-out. */
export function resetCostBackfill(): void {
  state = EMPTY;
  running = null;
  const key = storageKey();
  if (key) {
    try {
      localStorage.removeItem(key);
    } catch {
      /* nothing to clear */
    }
  }
  notify();
}
