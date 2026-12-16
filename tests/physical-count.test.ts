import {PGlite} from "@electric-sql/pglite";
import {readFile} from "node:fs/promises";
import test from "node:test";
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import {readCounts} from "../src/components/physical-count";
test("Excel y traslado conservan el lote y rechazan plantillas repetidas o vencidas",async()=>{
 const db=new PGlite();
 try{
 await db.exec(`
 create role anon;create role authenticated;create schema workforce; create schema inventory_hub;
 create table workforce.people(id uuid primary key,full_name text);
 insert into workforce.people values(gen_random_uuid(),'Prueba');
 create function workforce.require_person() returns workforce.people language sql as $$select * from workforce.people limit 1$$;
 create function workforce.has_permission(workforce.people,text) returns boolean language sql as $$select true$$;
 set search_path=inventory_hub,public;
 create table catalog_privileged_users as select id person_id from workforce.people;
 create table catalog_warehouses(id uuid primary key default gen_random_uuid(),inventory_type text default 'producto_terminado',active boolean default true,name text constraint catalog_warehouses_name_check check(name is not null));
 insert into catalog_warehouses(name) values('Bodega principal'),('Bodega despachos');
 create table catalog_items as select gen_random_uuid() id,'A'::text documented_code,'a'::text family,'b'::text reference,'c'::text variant,'kg'::text presentation_unit,true active,'producto_terminado'::text inventory_type;
 create table catalog_item_warehouses as select i.id item_id,w.id warehouse_id from catalog_items i,catalog_warehouses w;
 create table catalog_inventory_events(item_id uuid,warehouse_id uuid,kind text,quantity numeric,occurred_on date,reference text,support_reference text,note text,actor uuid,lot_id uuid,source_kind text,source_reference text);
 create table catalog_lots(id uuid default gen_random_uuid(),serial text,item_id uuid,source_kind text,source_reference text,unit_cost numeric,received_on date,original_quantity numeric,note text,actor uuid);
 create table catalog_serial_counters(kind text primary key,last_value bigint);
 `);
 const sql=async(file:string)=>readFile(new URL('../supabase/migrations/'+file+'.sql',import.meta.url),'utf8');
 await db.exec(await sql('20261216161000_inventory_physical_counts'));
 await db.exec((await sql('20261211160000_enforce_inventory_lot_receipts_and_stock_locks')).split('\n').slice(18,40).join('\n'));
 await db.exec(`select catalog_create_lot(i.id,w.id,'manufacture','Test',null,12,current_date,'') from catalog_items i,catalog_warehouses w where w.name='Bodega Producción';
 select catalog_transfer_lot(l.id,a.id,b.id,5,current_date,'') from catalog_lots l,catalog_warehouses a,catalog_warehouses b where a.name='Bodega Producción' and b.name='Bodega despachos'`);
 const call=async(id?:string,values?:number[])=> (await db.query<{d:{id:string;rows:Parameters<typeof readCounts>[1]}}>(`select public.inventory_count_excel(id,inventory_type,(now() at time zone 'America/Bogota')::date,$1,$2) d from catalog_warehouses where name='Bodega despachos'`,[id??null,values?JSON.stringify(values):null])).rows[0].d;
 const a=await call(),b=await call(),r=a.rows[0];
 assert.equal(r.qty,5);assert.equal(r.serial,"LP-001");
 const book=new ExcelJS.Workbook(),ws=book.addWorksheet("Conteo");
 ws.getRow(8).values=[r.code,r.product,r.unit,r.serial,r.qty,null,r.item,r.lot];
 assert.deepEqual(readCounts(ws,a.rows),[null]);
 ws.getCell("F8").value=0;assert.deepEqual(readCounts(ws,a.rows),[0]);
 ws.getCell("F8").value=-1;assert.throws(()=>readCounts(ws,a.rows));
 await assert.rejects(call(a.id,[-1]));await call(a.id,[0]);
 await assert.rejects(call(a.id,[1]));await assert.rejects(call(b.id,[5]));
 assert.equal((await call()).rows[0].qty,0);
 }finally{await db.close()}
});
