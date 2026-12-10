import test from "node:test";
import assert from "node:assert/strict";
import { canOrder, relatedCards } from "../src/lib/commercial-directory";

test("El directorio enlaza coincidencias visibles sin perder dígitos, cambiar la ficha ni mezclar identidades", () => {
  const a = { key: "a", doc: "01.234-5" },
    b = { key: "b", doc: "012345" };
  const cards = [a, b, { key: "c", doc: "12345" }, { key: "d", doc: "012346" }];
  assert.deepEqual(relatedCards(cards, a), [b]);
  assert.deepEqual(relatedCards([a], a), []);
  for (const doc of [null, "", "SIN DATO", "000000", "123"])
    assert.deepEqual(relatedCards([{ key: "b", doc }], { key: "a", doc }), []);
});
test("Las fichas inactivas conservan consulta y no ofrecen nuevos pedidos", () => {
  assert.equal(canOrder("INACTIVA"), false);
  assert.equal(canOrder(" Inactivo "), false);
  assert.equal(canOrder("Activo"), true);
});
