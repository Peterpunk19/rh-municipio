import { readFile } from 'node:fs/promises';
import pg from 'pg';
const url=process.env.DATABASE_URL;
if(!url || !/^postgres(?:ql)?:\/\//i.test(url)) throw new Error('Se requiere DATABASE_URL PostgreSQL');
const parsed=new URL(url);
const schema=parsed.searchParams.get('schema')||'public';
if(!/^[A-Za-z_][A-Za-z0-9_]*$/.test(schema)) throw new Error('Schema invalido');
parsed.searchParams.delete('schema');
const client=new pg.Client({connectionString:parsed.toString()});
await client.connect();
try {
  await client.query(`SET search_path TO "${schema}"`);
  const check=await client.query('SELECT current_schema() AS schema');
  if(check.rows[0].schema!==schema) throw new Error('Schema no disponible');
  await client.query(await readFile(new URL('../sql/002_device_monitor.sql',import.meta.url),'utf8'));
  console.log('Tablas de monitoreo creadas en schema:',schema);
} catch(e) {await client.query('ROLLBACK').catch(()=>{});throw e;}
finally {await client.end();}
