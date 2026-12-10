import { expect, test } from "bun:test";
import { stockMovementInputSchema } from "@sob/contracts";
import { type CountedLine, countLineState, countMovements, summarizeCount } from "./stock-count";

const balance = {
  productId: "0198f5a0-7b1c-7000-8000-000000000100",
  sku: "SERUM",
  name: "Repair serum",
  active: true,
  version: 4,
  onHand: 5,
  reserved: 2,
};
const line = (counted: string, extra: Partial<CountedLine["balance"]> = {}): CountedLine => ({
  balance: { ...balance, ...extra },
  counted,
  idempotencyKey: `count-${counted}-${extra.productId ?? balance.productId}`,
});

test("a counted value is compared with the balance it was counted against", () => {
  expect(countLineState(line(""))).toEqual({ kind: "empty" });
  expect(countLineState(line(" 5 "))).toEqual({ kind: "matches" });
  expect(countLineState(line("7"))).toEqual({ kind: "difference", quantity: 7, delta: 2 });
  expect(countLineState(line("3"))).toEqual({ kind: "difference", quantity: 3, delta: -2 });
  expect(countLineState(line("0", { reserved: 0 }))).toEqual({
    kind: "difference",
    quantity: 0,
    delta: -5,
  });
});

test("a count is invalid when it is not whole units or leaves reserved units uncovered", () => {
  expect(countLineState(line("2,5"))).toEqual({ kind: "invalid" });
  expect(countLineState(line("-1"))).toEqual({ kind: "invalid" });
  expect(countLineState(line("1"))).toEqual({ kind: "belowReserved", reserved: 2 });
});

test("the summary counts touched lines, differences and lines to fix", () => {
  expect(summarizeCount([line(""), line("5"), line("8"), line("1"), line("x")])).toEqual({
    counted: 4,
    differences: 1,
    invalid: 2,
  });
});

test("only lines with a difference become count movements the API accepts", () => {
  const other = "0198f5a0-7b1c-7000-8000-000000000101";
  const movements = countMovements(
    [line("5"), line("9"), line("", { productId: other }), line("3", { productId: other })],
    {
      warehouseId: "main",
      reason: "  Inventory count  ",
      generation: "reviewed-stock",
      userId: "user-1",
    },
  );
  expect(movements.map((row) => row.productId)).toEqual([balance.productId, other]);
  expect(movements[0]?.command).toEqual({
    kind: "count",
    warehouseId: "main",
    quantity: 9,
    reason: "Inventory count",
    version: 4,
    idempotencyKey: `count-9-${balance.productId}`,
    generation: "reviewed-stock",
    actorUserId: "user-1",
  });
  for (const movement of movements)
    expect(stockMovementInputSchema.safeParse(movement.command).success).toBe(true);
});
