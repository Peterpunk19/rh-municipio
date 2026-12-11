import { readFile,writeFile,copyFile,access } from 'node:fs/promises';
import { resolve } from 'node:path';
// Ejecutar desde raiz del proyecto, despues de copiar los archivos nuevos.
const target=resolve(process.argv[2]||'src/sync-service.mjs');
const original=await readFile(target,'utf8');
if(original.includes('maybeMonitorDevices')) {console.log('El hook ya existe; revisa el archivo.');process.exit(0);}
const anchor='return summary;';
if(original.split(anchor).length!==2 || !original.includes('async run({range=null,dryRun=false}={})') || !original.includes('this.db=db')) throw new Error('Version diferente: integra el hook manualmente segun README. No se modifico el archivo.');
await access(resolve(target,'../device-monitor.mjs'));
const backup=target+'.before-monitor-'+Date.now();
await copyFile(target,backup);
const changed="import { maybeMonitorDevices } from './device-monitor.mjs';\n"+original.replace(anchor,'if (!dryRun && !range) await maybeMonitorDevices(this);\n      '+anchor);
await writeFile(target,changed);
console.log('Modificado:',target,'Respaldo:',backup);
