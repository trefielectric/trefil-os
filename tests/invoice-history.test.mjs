import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

test("Las facturas se consultan con permiso sin abrir jornada y sin habilitar operaciones", async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`create role anon;create role authenticated;
 create schema jornada;create schema auth;create schema alegra;
 grant usage on schema jornada,auth,alegra to authenticated;
 create function auth.jwt() returns jsonb language sql as $$select current_setting('test.jwt')::jsonb$$;
 create function jornada.check_operational_request() returns void language plpgsql as $$begin raise exception 'Requiere jornada';end$$;
 create function alegra.snapshot(kind text,term text,p integer,n integer) returns jsonb language plpgsql as $$
 begin
 if current_setting('test.read') <> 'yes' then raise exception 'Sin permiso';end if;
 if kind='summary' then return '{"ready":true,"batch":{"invoices":51}}'::jsonb;end if;
 if kind<>'invoices' then raise exception 'Fuera de alcance';end if;
 return jsonb_build_object('ready',true,'page',p,'page_size',n,'term',term);end$$;`);
  const dir = new URL("../supabase/migrations/", import.meta.url);
  const file = (await readdir(dir)).find((f) =>
    f.endsWith("_sales_invoice_history.sql"),
  );
  await db.exec(await readFile(new URL(file, dir), "utf8"));
  const query = "select public.sales_invoice_history('ABC',2) as result";
  await db.exec("set role anon");
  await assert.rejects(db.query(query), /permission denied/);
  await db.exec(
    "reset role;set role authenticated;select set_config('test.jwt','{}',false),set_config('test.read','no',false),set_config('request.path','/rpc/sales_invoice_history',false);select jornada.check_request()",
  );
  await assert.rejects(db.query(query), /Sin permiso/);
  await db.exec("select set_config('test.read','yes',false)");
  assert.deepEqual((await db.query(query)).rows[0].result, {
    ready: true,
    page: 2,
    page_size: 50,
    count: 51,
    first: null,
    last: null,
    term: "ABC",
  });
  await db.exec(
    `select set_config('test.jwt','{"client_id":"external"}',false)`,
  );
  await assert.rejects(db.query(query), /personal/);
  await db.exec("select set_config('request.path','/rpc/other',false)");
  await assert.rejects(
    db.query("select jornada.check_request()"),
    /Requiere jornada/,
  );
});
