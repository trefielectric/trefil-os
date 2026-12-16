import { PGlite } from "@electric-sql/pglite";
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
test("Turnos, cartera, deudas, correcciones y bandeja privada", async () => {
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
            pending: boolean;
            today: string;
          };
        }>("select public.trefil_daily_cash($1,$2,$3) v", [
          day,
          op,
          { id: crypto.randomUUID(), ...body },
        ])
      ).rows[0].v;

    await db.exec(`
create schema auth;create schema private;create schema inventory_hub;
create function auth.uid() returns uuid language sql as $$select null::uuid$$;
create function private.payroll_has_permission(uuid,text) returns boolean language sql as $$select false$$;
create table private.payroll_payments(id uuid,registered_by uuid,organization_id uuid,paid_on date);
create table inventory_hub.catalog_inventory_events(id uuid,kind text,reference text,occurred_on date,created_at timestamptz,actor uuid);
create schema plant_ops;create table plant_ops.events(request uuid,actor uuid,area text,action text,at_time timestamptz);create schema commerce;create schema jornada;
create function jornada.ready(uuid) returns boolean language sql as $$select true$$;
create table plant_ops.access(person uuid,profile text,delegated boolean default false);
create table workforce.tasks(id uuid,title text,status text,person_id uuid,assigned_by uuid,scheduled_on date,deadline date,updated_at timestamptz,completed_at timestamptz);
create table commerce.orders(id uuid,actor uuid,seq bigint,stage text,changed timestamptz);
create table commerce.people(key text,name text);
create table commerce.receivables(id text primary key,customer text,number text,as_of date,opening numeric);
create table commerce.applications(bill text,amount numeric,receipt uuid);
create table commerce.posted(id uuid);
insert into commerce.receivables values('t:1','customer','FE1','2026-12-01',5000),('t:2','customer','FE2','2026-12-01',3000);
create view commerce.balances as select *,opening as remaining from commerce.receivables;
set app.canclose='yes';`);
    const migration = await readFile(
      "supabase/migrations/20261216190000_cash_controls.sql",
      "utf8",
    );
    await db.exec(
      migration.replaceAll(
        "(now() at time zone 'America/Bogota')::date",
        "date '2027-01-15'",
      ),
    );
    const init = await run();
    const account = init.accounts[0].id,
      day = "2027-01-15";
    await assert.rejects(run("open", { account, amount: 0, note: "Prueba" }));
    await run("open", { account, amount: 10000, note: "Prueba" }, "2027-01-15");
    const concept = crypto.randomUUID(),
      target = crypto.randomUUID();
    await run(
      "concept",
      { id: concept, category: "Locativos", label: "Prueba", direction: -1 },
      day,
    );
    await run(
      "move",
      { account, concept, amount: 1000, party: "Local", id: target },
      day,
    );
    const change = {
      target,
      concept,
      version: 1,
      amount: 2000,
      party: "Local",
      reason: "Corrección",
    };
    assert.equal((await run("change", change, day)).pending, false);
    await run(
      "close",
      { account, amount: 8000, counts: [0, 0, 0, 0, 1, 1, 1, 0, 0, 0, 0] },
      day,
    );
    const request = crypto.randomUUID();
    assert.equal(
      (
        await run(
          "change",
          { ...change, version: 2, id: request, void: true },
          day,
        )
      ).pending,
      true,
    );
    await assert.rejects(run("approve", { target: request }, day));
    await db.exec(
      "insert into plant_ops.access(person,profile) select id,'CREADOR' from workforce.people",
    );
    await run("approve", { target: request }, day);
    assert.deepEqual(
      (
        await db.query(
          "select amount,actual from daily_cash.journal where op='close'",
        )
      ).rows,
      [{ amount: 10000, actual: 8000 }],
    );
    const bank = init.accounts[1].id;
    await run("open", { account: bank, amount: 0, note: "Prueba" });
    const selected = async (link: string) =>
      (
        await db.query<{ id: string }>(
          "select id from daily_cash.concepts where link=$1",
          [link],
        )
      ).rows[0].id;
    const payment = {
      account: bank,
      concept: await selected("bill"),
      amount: 5000,
      party: "Cliente",
      support: "ref1",
      verified: true,
      allocations: [
        { bill: "t:1", amount: 4000 },
        { bill: "t:2", amount: 1000 },
      ],
    };
    const linked=crypto.randomUUID()
    await run("move", {...payment,id:linked});
    assert.deepEqual((await db.query('select remaining from commerce.balances order by id')).rows,[{remaining:"1000"},{remaining:"2000"}])

    await assert.rejects(run("move", payment));
    await db.exec(
      `select public.trefil_obligations('{"creditor":"Banco","document":"pago1","due":"2027-01-15","principal":5000}')`,
    );
    const debt = (
      await db.query<{ id: string }>("select id from daily_cash.obligations")
    ).rows[0].id;
    const expense=crypto.randomUUID()
    await run("move", {
      ...payment,id:expense,
      allocations: undefined,
      concept: await selected("debt"),
      support: "ref2",
      debt,
      capital: 4000,
      interest: 1000,
      insurance: 0,
      fees: 0,
      other: 0,
    });
    assert.equal(
      (
        await db.query<{ remaining: string }>(
          "select remaining from daily_cash.debt_balances",
        )
      ).rows[0].remaining,
      "1000",
    );
    const inbox = async (key: string | null = null) =>
      (
        await db.query<{ v: { items: { key: string; read: boolean }[] } }>(
          "select public.trefil_inbox($1) v",
          [key],
        )
      ).rows[0].v.items;
    const first = (await inbox())[0];
    assert.ok(first && !first.read);
    await inbox(first.key);
    assert.ok((await inbox()).find((x) => x.key === first.key)?.read);
    const reverse=async(target:string)=>run('change',{target,version:1,void:true,reason:"Prueba anulación"})
    await assert.rejects(reverse(linked))
    await reverse(expense)
    await reverse(linked)
    assert.deepEqual((await db.query('select remaining from commerce.balances order by id')).rows,[{remaining:"5000"},{remaining:"3000"}])
    assert.deepEqual((await db.query('select remaining from daily_cash.debt_balances')).rows,[{remaining:"5000"}])
    await db.exec("set role anon");
    await assert.rejects(run());
    await assert.rejects(inbox());
    await db.exec("reset role");
    await db.exec("set role authenticated");
    await assert.rejects(
      db.exec("select * from daily_cash.trefil_daily_cash('2026-12-01')"),
    );
    await db.exec("reset role");
  } finally {
    await db.close();
  }
});
