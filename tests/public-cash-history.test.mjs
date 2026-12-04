import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

test("el historial público de Caja solo publica el corte y los originales seleccionados", async (t) => {
  const dir = new URL("../supabase/migrations/", import.meta.url);
  const file = (await readdir(dir)).find((name) => name.endsWith("_public_cash_history_202611.sql"));
  assert.ok(file);
  const migration = await readFile(new URL(file, dir), "utf8");
  const manifest = [...migration.matchAll(/\(\d+, '([a-f0-9]{64})'\)/g)].map((match) => match[1]);
  const cutoffHash = migration.match(/d\.sha256_hex = '([a-f0-9]{64})'/)?.[1];
  assert.ok(cutoffHash);
  assert.equal(new Set(manifest).size, 31);

  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role;
    create schema developer;
    create schema jornada;
    create table developer.recovered_documents (
      id uuid primary key, filename text, source_url text, source_path text,
      sha256_hex text unique, content bytea
    );
    create table jornada.publication_test (enabled boolean);
    insert into jornada.publication_test values (true);
    create function jornada.preview_enabled() returns boolean language sql stable
    as $$ select enabled from jornada.publication_test $$;
    revoke all on developer.recovered_documents from public, anon, authenticated, service_role;
  `);
  const path = "TREFIL os/01 - Documentación original/2026/1. Manejo de caja";
  const original = "10000000-0000-4000-8000-000000000001";
  const unrelated = "10000000-0000-4000-8000-000000000002";
  const outsideScope = "10000000-0000-4000-8000-000000000003";
  const cutoff = "10000000-0000-4000-8000-000000000004";
  const add = (id, name, url, folder, hash, content) => db.query(
    "insert into developer.recovered_documents values ($1,$2,$3,$4,$5,convert_to($6,'UTF8'))",
    [id, name, url, folder, hash, content],
  );
  const url = "https://onedrive.example.test/original";
  await add(original, "Caja.xlsx", url, path, manifest[0], "sample");
  await add(unrelated, "Otro.xlsx", url, path, "unlisted", "private");
  await add(outsideScope, "Otro origen.xlsx", url, path + " ajena", manifest[1], "private");
  await add(cutoff, "CorteCaja202611.json", null, "Caja", cutoffHash, '{"rows":[]}');
  await db.exec(migration);

  const value = async (query, params = []) => (await db.query(query, params)).rows[0].value;
  await db.exec("set role anon");
  assert.deepEqual(await value("select public.cash_history_public_202611() as value"), { rows: [] });
  assert.deepEqual(await value("select public.cash_history_public_files() as value"), [
    { id: original, filename: "Caja.xlsx", bytes: 6 },
  ]);
  const get = (id) => value("select public.cash_history_public_file($1) as value", [id]);
  assert.deepEqual(await get(original), { filename: "Caja.xlsx", content: "c2FtcGxl" });
  for (const id of [unrelated, outsideScope, cutoff]) assert.equal(await get(id), null);
  await assert.rejects(db.query("select * from developer.recovered_documents"), /permission denied/);
  await db.exec("reset role; update jornada.publication_test set enabled = false; set role anon;");
  assert.equal(await value("select public.cash_history_public_202611() as value"), null);
  assert.equal(await value("select public.cash_history_public_files() as value"), null);
  assert.equal(await get(original), null);
});
