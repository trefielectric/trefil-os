import { PGlite } from "@electric-sql/pglite";
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
test("Caja compartida: permisos, conceptos, traslado, arqueo y bloqueo de fechas", async () => {
  const db = new PGlite();
  try {
    await db.exec(`create role anon;create role authenticated;create schema workforce;
create table workforce.people(id uuid primary key default gen_random_uuid(),full_name text);
insert into workforce.people(full_name) values('Prueba');
create function workforce.require_person() returns workforce.people language sql as $$ select * from workforce.people limit 1 $$;
create function workforce.has_permission(workforce.people,text) returns boolean language sql as $$ select $2<>'cash_close' or current_setting('app.canclose',true)='yes' $$;
create table public.accounts(id uuid primary key default gen_random_uuid(),name text,kind text,business_use_authorized_until date,active boolean default true,organization_id uuid default '078fbd60-6fc6-4bb3-989a-b825b863f1b4',location_id uuid default '5d00efd6-2b45-494b-bb2c-30b2bd012032');
insert into public.accounts(name,kind) values('Efectivo','cash'),('Banco','bank')`);
    const sql = await readFile(
      "supabase/migrations/20261216180000_daily_cash.sql",
      "utf8",
    );
    await db.exec(
      sql.replace(
        "(now() at time zone 'America/Bogota')::date",
        "date '2027-01-15'",
      ),
    );
    const run = async (op = "read", body = {}, day = "2026-12-01") =>
      (
        await db.query<{
          v: {
            accounts: { id: string; base: number }[];
            concepts: { id: string }[];
            entries: unknown[];
          };
        }>("select public.trefil_daily_cash($1,$2,$3) v", [
          day,
          op,
          { id: crypto.randomUUID(), ...body },
        ])
      ).rows[0].v;
    const init = await run();
    assert.equal(init.concepts.length, 103);
    const [account, peer] = init.accounts.map((a) => a.id);
    const open = { account, amount: 10000, note: "Soporte" };
    await assert.rejects(run("open", open));
    await db.exec("set app.canclose='yes'");
    await run("open", open);
    await run("open", { ...open, account: peer });
    await assert.rejects(run("open", open));
    const id = crypto.randomUUID(),
      item = { id, category: "Locativos", direction: -1, label: "Prueba" };
    await run("concept", item);
    await assert.rejects(
      run("concept", { ...item, id: crypto.randomUUID(), label: " PRUEBA " }),
    );
    await run("move", {
      account,
      concept: id,
      amount: 3000,
      party: "Proveedor",
    });
    await assert.rejects(run("transfer", { account, peer, amount: 8000 }));
    const transfer = { account, peer, amount: 2000, id: crypto.randomUUID() };
    await run("transfer", transfer);
    await assert.rejects(run("transfer", transfer));
    await assert.rejects(
      run("close", { account, amount: 5000, counts: Array(11).fill(0) }),
    );
    await run("close", {
      account,
      amount: 5000,
      counts: [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0],
    });
    await assert.rejects(
      run("move", { account, concept: id, amount: 1, party: "A" }),
    );
    assert.deepEqual(
      (await run("read", {}, "2027-01-01")).accounts.map((a) => a.base),
      [5000, 12000],
    );
    const box = crypto.randomUUID();
    await run("box", { id: box, kind: "nequi", label: "Nequi Zona Norte" });
    await assert.rejects(
      run("box", { kind: "cash", label: " nequi zona norte " }),
    );
    await run("open", { ...open, account: box });
    await run("close", { account: box, amount: 10000 });
  } finally {
    await db.close();
  }
});
