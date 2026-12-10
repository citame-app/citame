import type { StockMovementInput, WarehouseStock } from "@sob/contracts";

export type CountBalance = WarehouseStock["products"][number];

/** One product counted on the shelf, with the balance it was counted against. */
export type CountedLine = {
  balance: CountBalance;
  counted: string;
  /** Kept while the line is pending, so a retried save replays the same movement. */
  idempotencyKey: string;
};

export type CountLineState =
  | { kind: "empty" }
  | { kind: "invalid" }
  | { kind: "belowReserved"; reserved: number }
  | { kind: "matches" }
  | { kind: "difference"; quantity: number; delta: number };

const UNITS = /^\d{1,9}$/;

/** What a counted value means against the balance the shelf was counted from. */
export function countLineState(line: Pick<CountedLine, "balance" | "counted">): CountLineState {
  const value = line.counted.trim();
  if (value === "") return { kind: "empty" };
  if (!UNITS.test(value)) return { kind: "invalid" };
  const quantity = Number(value);
  if (quantity < line.balance.reserved)
    return { kind: "belowReserved", reserved: line.balance.reserved };
  const delta = quantity - line.balance.onHand;
  return delta === 0 ? { kind: "matches" } : { kind: "difference", quantity, delta };
}

export type CountSummary = {
  counted: number;
  differences: number;
  invalid: number;
};

export function summarizeCount(lines: Iterable<CountedLine>): CountSummary {
  const summary: CountSummary = { counted: 0, differences: 0, invalid: 0 };
  for (const line of lines) {
    const state = countLineState(line);
    if (state.kind === "empty") continue;
    summary.counted += 1;
    if (state.kind === "difference") summary.differences += 1;
    if (state.kind === "invalid" || state.kind === "belowReserved") summary.invalid += 1;
  }
  return summary;
}

/**
 * The count movements to record: only lines whose counted units differ from the balance. A line
 * that matches needs no movement, and the save is refused while any line is invalid.
 */
export function countMovements(
  lines: Iterable<CountedLine>,
  context: { warehouseId: string; reason: string; generation: string; userId: string },
): { productId: string; command: StockMovementInput }[] {
  const movements: { productId: string; command: StockMovementInput }[] = [];
  for (const line of lines) {
    const state = countLineState(line);
    if (state.kind !== "difference") continue;
    movements.push({
      productId: line.balance.productId,
      command: {
        kind: "count",
        warehouseId: context.warehouseId,
        quantity: state.quantity,
        reason: context.reason.trim(),
        version: line.balance.version,
        idempotencyKey: line.idempotencyKey,
        generation: context.generation,
        actorUserId: context.userId,
      },
    });
  }
  return movements;
}
