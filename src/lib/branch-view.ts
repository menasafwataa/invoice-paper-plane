import { useMemo } from "react";
import { useQuery, useSuspenseQuery } from "@tanstack/react-query";
import { stockQuery, teamQuery } from "./data";
import { applyWarehouseMovements, pendingAsInvoices, usePendingQueue, usePendingWrites, useWarehousesWithPending } from "./pending";
import { invoiceStockMovements, pendingCountQuantities, queuedCountMovements, queuedDeleteMovements, queuedTransferMovements } from "./local-ledger";
import { activeBranchId, knownBranches } from "./scope";
import { isLocalOnly } from "./local-only";
import { applyCountsToBranchFigures, computeBranchView, narrowed, stockByBranch, type BranchStockFigure, type BranchView } from "./branch-scope";

/**
 * The branch scope of the screen: the role, the branch a rep is assigned to, the branch the device
 * is in, and the branch names it knows.
 */
export function useBranchView(): BranchView {
  const { data: team } = useSuspenseQuery(teamQuery());
  const role = team?.me?.role ?? null;
  const repBranch = team?.me?.branch_id ?? null;
  const branchId = activeBranchId();
  return useMemo(() => computeBranchView(role, branchId, knownBranches(), repBranch), [role, branchId, repBranch]);
}

/**
 * The stock of each item on the shelves of the branch on screen, or null when the screen is not
 * narrowed to a branch. Queued transfers and queued sales that name a warehouse are already in it,
 * so the figure moves the moment he saves, with or without a connection.
 */
export function useBranchStock(view: BranchView): Map<string, BranchStockFigure> | null {
  const { data: stock = [] } = useQuery(stockQuery());
  const warehouses = useWarehousesWithPending();
  const writes = usePendingWrites();
  // Shelves, not money: the queued sales that name a warehouse move that warehouse's figure.
  const queue = usePendingQueue();
  const local = isLocalOnly();
  return useMemo(() => {
    if (!branchStockApplies(view, local) || !view.branchId) return null;
    const rows = applyWarehouseMovements(stock, [
      ...queuedTransferMovements(writes),
      ...queuedDeleteMovements(writes),
      // جرد أوفلاين في الطابور: رصيد المخزن اللي اتعدّ فيه بيتحرّك بالفرق زي ما السيرفر هيعمله.
      ...queuedCountMovements(writes),
      ...pendingAsInvoices(queue).flatMap((inv) => invoiceStockMovements(inv, inv.invoice_items ?? [])),
    ]);
    return applyCountsToBranchFigures(stockByBranch(rows, warehouses, view.branchId), pendingCountQuantities(writes));
  }, [view.filtering, view.scoped, view.branchId, stock, warehouses, writes, queue, local]);
}

export function branchStockApplies(view: BranchView, local: boolean): boolean {
  if (local) return false;
  return narrowed(view) && !!view.branchId;
}
