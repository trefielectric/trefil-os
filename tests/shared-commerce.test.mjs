import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
const dir = new URL("../supabase/migrations/", import.meta.url);
const migration = async (suffix) =>
  readFile(
    new URL(
      (await readdir(dir)).find((f) => f.endsWith(suffix + ".sql")),
      dir,
    ),
    "utf8",
  );
test("Ventas comparte fichas y documentos, respeta fuentes y registra una sola salida y aplicación", async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`create role anon;create role authenticated; create schema auth;create schema workforce;create schema jornada;create schema plant_ops;create schema private;create schema alegra;
 create function auth.jwt() returns jsonb language sql as $$select coalesce(nullif(current_setting('test.jwt',true),''),'{}')::jsonb$$;
 create table workforce.people(id uuid);insert into workforce.people values(gen_random_uuid());
 create function workforce.require_person() returns workforce.people language sql as $$select p from workforce.people p limit 1$$;
 create function workforce.has_permission(workforce.people,text) returns boolean language sql as $$select $2<>all(string_to_array(coalesce(current_setting('test.deny',true),''),','))$$;
 create function jornada.ready(uuid) returns boolean language sql as $$select coalesce(current_setting('test.shift',true),'no')='yes'$$;
 create function plant_ops.prices() returns jsonb language sql as $$select '[]'::jsonb$$;
 create function private.has_access(uuid,uuid) returns boolean language sql as $$select true$$;
 create table alegra.import_batches(id int,status text,completed_at timestamptz,invoice_date_max date);
 insert into alegra.import_batches values(1,'completed',now(),'2026-01-01');
 create table alegra.products(batch_id int,source_code text,reference text,name text,unit text,prices jsonb,imported_at timestamptz);
 insert into alegra.products values(1,'64',null,'Cable','Metro','{"General":3000}',now());
 create table alegra.contacts(source_key uuid default gen_random_uuid(),batch_id int,full_name text,identification text,mobile text,phone text,email text,municipality text,price_list text,status text,address text,payment_term text);
 insert into alegra.contacts(batch_id,full_name,identification,status) values(1,'Empresa','123','Activo');
 create table alegra.invoices(batch_id int,external_id text,number text,customer text,issued_on date,due_on date,total numeric,balance numeric,status text);
 insert into alegra.invoices values(1,'ext','A1','Empresa','2025-10-01',null,900,500,'Por cobrar');
 create table plant_ops.sharepoint_sales_contacts(source_document uuid,sheet text,source_row int,given_names text,surnames text,document_number text,phone text,source_status text,address text);
 insert into plant_ops.sharepoint_sales_contacts values(gen_random_uuid(),'Hoja',1,'Otra','Empresa','34','','ACTIVO','');
 create table public.financial_transactions(id uuid primary key,organization_id uuid,location_id uuid,reference bigint,occurred_on date,party text,support_id uuid,kind text,status text,reversal_of uuid);
 create table public.transaction_entries(transaction_id uuid,account_id uuid,debit numeric);
 create table public.accounts(id uuid,kind text);`);
  await db.exec(await migration("central_inventory_ledger"));
  await db.exec(`create table inventory_hub.document_rows(id uuid,batch_id uuid,sale_general_cop numeric,commercial_date text,documented_code text);
 create table inventory_hub.document_batches(id uuid,period_label text,cutoff_date date,created_at timestamptz);
 insert into inventory_hub.items(code,name,base_unit) values('ENC002','Cable','m');
 select inventory_hub.record('ENC002','principal','conteo',100,'Conteo inicial',0,gen_random_uuid());
 insert into public.accounts values(gen_random_uuid(),'bank');
 insert into public.financial_transactions values(gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),4,current_date,'Empresa',gen_random_uuid(),'income','posted',null);
 insert into public.transaction_entries select t.id,a.id,300 from public.financial_transactions t cross join public.accounts a;`);
  await db.exec(await migration("shared_commerce"));
  const call = async (op, arg = {}) =>
    (
      await db.query("select public.commercial_workspace($1,$2::jsonb) r", [
        op,
        JSON.stringify(arg),
      ])
    ).rows[0].r;
  const write = (op, arg) => call(op, { request: randomUUID(), ...arg });
  await db.exec("set role anon");
  await assert.rejects(call("desk"), /permission denied/);
  await db.exec("reset role;set role authenticated");
  await assert.rejects(
    db.query("select * from commerce.orders"),
    /permission denied/,
  );
  await db.exec(`set test.jwt='{"client_id":"oauth"}'`);
  await assert.rejects(call("desk"), /sesión personal/);
  await db.exec(`set test.jwt='{}';set test.deny='alegra_read'`);
  assert.equal((await call("desk")).customers.length, 0);
  await assert.rejects(call("history"), /Sin acceso/);
  await db.exec("set test.deny=''");
  const mapping = {
    key: "a:64",
    code: "ENC002",
    factor: 1,
    verified: true,
    proof: "Unidad revisada en bodega",
  };
  await db.exec("set test.deny='inventory_approve'");
  await assert.rejects(write("map", mapping));
  await db.exec("set test.deny=''");
  await write("map", mapping);
  const d = await call("desk");
  assert.equal(d.customers.length, 1);
  assert.equal(d.products.length, 2);
  const customer = d.customers[0].key;
  await db.exec("set test.shift='yes'");
  assert.equal((await call("desk")).customers.length, 2);
  assert.equal((await call("history", { customer })).rows[0].linked, false);
  const create = {
    request: randomUUID(),
    customer,
    stage: "quote",
    verified: true,
    lines: [{ key: "a:64", qty: 20, price: 3000 }],
  };
  await db.exec("set test.deny='sales_register'");
  await assert.rejects(call("create", create), /permiso/);
  await db.exec("set test.deny=''");
  const order = await call("create", create);
  assert.deepEqual(await call("create", create), order);
  await assert.rejects(
    call("create", { ...create, note: "changed" }),
    /ya se utilizó/,
  );
  const id = order.id;
  await write("confirm", { id });
  const stock = {
    id,
    verified: true,
    warehouse: "principal",
    revisions: { ENC002: 1 },
    proof: "Conteo físico y entrega comprobados",
  };
  await assert.rejects(
    write("reserve", { ...stock, revisions: {} }),
    /existencia cambió/,
  );
  await write("reserve", stock);
  const bal = async () => (await call("desk")).products[0].stock[0];
  assert.equal((await bal()).reserved, 20);
  assert.equal((await bal()).physical, 100);
  await write("release", stock);
  await write("reserve", { ...stock, revisions: { ENC002: 3 } });
  await write("ship", stock);
  await assert.rejects(write("ship", stock));
  assert.equal((await bal()).physical, 80);
  const today = new Date().toLocaleDateString("sv-SE", {
    timeZone: "America/Bogota",
  });
  await write("invoice", {
    id,
    verified: true,
    number: "TFF42",
    proof: "Documento original",
    date: today,
  });
  assert.equal((await bal()).physical, 80);
  assert.equal((await call("desk")).bills[0].remaining, 60000);
  const link = {
    customer,
    bill: "ext",
    balance: 400,
    date: "2026-01-02",
    proof: "Conciliación bancaria",
    verified: true,
  };
  await write("link", link);
  await assert.rejects(write("link", link));
  assert.equal((await call("history", { customer })).rows[0].linked, true);
  const receipt = d.receipts[0].id,
    apply = { bill: "a:ext", receipt, amount: 200, verified: true };
  await assert.rejects(write("apply", { ...apply, amount: 301 }));
  await write("apply", apply);
  await assert.rejects(write("apply", apply));
  assert.equal(
    (await call("desk")).bills.find((x) => x.id === "a:ext").remaining,
    200,
  );
  await db.exec(
    "reset role;insert into public.financial_transactions(id,kind,status,reversal_of) select gen_random_uuid(),'reversal','posted',id from public.financial_transactions;set role authenticated",
  );
  assert.equal(
    (await call("desk")).bills.find((x) => x.id === "a:ext").remaining,
    400,
  );
  const bill = (await call("desk")).bills.find((x) => x.id === "a:ext");
  assert.equal(bill.proof, link.proof);
  assert.equal(bill.applications[0].active, false);
  await db.exec("set test.deny='cash_view'");
  assert.equal(
    (await call("desk")).bills.find((x) => x.id === "a:ext").applications,
    undefined,
  );
});
