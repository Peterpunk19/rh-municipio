// RH-Municipio: incremental attendance processor, HTTP transport (local pilot only).
// Reads pending groups; all classification and writes happen in the authenticated RH endpoint.
import { pathToFileURL } from 'node:url';
import { readFileSync, mkdirSync, openSync, closeSync, unlinkSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
const DAY=86400000, OFFSET=21600000;
const dayKey=d=>d.toISOString().slice(0,10);
const localToday=()=>dayKey(new Date(Date.now()-OFFSET));
class Review extends Error {}
const check=(ok,msg)=>{if(!ok)throw new Review(msg);};
const positive=(v,max=Number.MAX_SAFE_INTEGER)=>/^\d+$/.test(v)&&Number.isSafeInteger(+v)&&+v>0&&+v<=max;
function date(v){const d=new Date(v+'T00:00:00Z');check(/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(+d)&&dayKey(d)===v,'Fecha inválida: '+v);return v;}
export const HELP=`Uso: node workers/zlink-sync/bin/zlink-attendance-processor.mjs [opciones]
  --from=YYYY-MM-DD    Inicio local inclusivo (obligatorio con --apply)
  --to=YYYY-MM-DD      Fin local inclusivo (no se combina con --watch)
  --employee=NUM       Número de Incidencias / Zlink
  --location-id=ID     Location.id activo del empleado
  --terminal-sn=SERIE  Solo eventos de ese checador (se revisan también los demás)
  --interval=SEGUNDOS  Espera entre ciclos, 30 por defecto (5 a 3600)
  --port=PUERTO        Puerto local de Next.js (3001 por defecto)
  --apply              Solicita escritura al servidor, por defecto simulación
  --watch              Ejecutar continuamente
  --help, -h           Ayuda
Sin --from ni --to, simula desde hoy en Tuxtla. El servidor decide todos los horarios,
clasifica las checadas y persiste asistencia, incidencia y trazabilidad.
`;
export function parseArgs(args){
 const o={apply:false,watch:false,help:false,from:null,to:null,employee:null,locationId:null,terminalSn:null,interval:30,port:3001};const seen=new Set();
 for(const a of args){const m=/^--(from|to|employee|location-id|terminal-sn|interval|port)=(.+)$/.exec(a);const k=a==='--apply'?'apply':a==='--watch'?'watch':a==='--help'||a==='-h'?'help':m?.[1];check(k&&!seen.has(k),'Argumento inválido o repetido: '+a);seen.add(k);
 if(['apply','watch','help'].includes(k))o[k]=true;else if(k==='from'||k==='to')o[k]=date(m[2]);else if(k==='employee'){check(/^\d{1,20}$/.test(m[2]),'Empleado inválido');o.employee=m[2];}else if(k==='location-id'){check(positive(m[2],2147483647),'Ubicación inválida');o.locationId=+m[2];}else if(k==='terminal-sn'){check(/^[A-Za-z0-9_.-]{1,191}$/.test(m[2]),'Serie inválida');o.terminalSn=m[2];}else if(k==='port'){check(positive(m[2],65535),'Puerto inválido');o.port=+m[2];}else {check(positive(m[2],3600)&&+m[2]>=5,'Intervalo de 5 a 3600 segundos');o.interval=+m[2];}}
 check(!o.help||args.length===1,'Usa --help solo');if(o.help)return o;
 check(!o.apply||o.from,'--apply exige --from para no importar históricos accidentalmente');check(!o.watch||!o.to,'--watch no se combina con --to');check(!o.from||!o.to||o.from<=o.to,'Rango invertido');if(!o.from&&!o.to)o.from=localToday();return o;
}
export async function sendGroup({port,token,companyId,database,dbPort,opts},g,fetcher=fetch){
 check(Array.isArray(g.eventIds)&&g.eventIds.length>0&&g.eventIds.length<=1000,"Grupo inválido o superior a 1000 eventos; requiere revisión");
 const response=await fetcher(`http://127.0.0.1:${port}/api/employee-attendance/bulk-import`,{
  method:'POST',redirect:'error',headers:{'Content-Type':'application/json','x-attendance-import-key':token},
  body:JSON.stringify({source:"zlink",companyId,database,dbPort,eventIds:g.eventIds,apply:opts.apply,locationId:opts.locationId,terminalSn:opts.terminalSn}),signal:AbortSignal.timeout(45000)
 });
 if(!response.ok)throw Error(`HTTP ${response.status}: revisar backend; no se confirma procesamiento`);
 const data=await response.json(),r=data.responseObject;
 check(data.success===true&&r&&['READY','REVIEW','APPLIED','NOOP'].includes(r.status),'Respuesta de integración inválida');
 check(opts.apply||r.status!=='APPLIED','El servidor devolvió escritura en simulación');
 check(!opts.apply||r.status!=='READY','El servidor no confirmó escritura');
 return r;
}
let stopping=false;
export async function discoverGroups(prisma,companyId,opts){
 const where={source:'zkbio_zlink',companyId,processingStatus:'PENDING'};
 if(opts.from||opts.to)where.punchTimeLocal={...(opts.from?{gte:new Date(opts.from+'T00:00:00Z')}:{}),...(opts.to?{lt:new Date(+new Date(opts.to+'T00:00:00Z')+DAY)}:{})};
 if(opts.employee)where.employeeCode=opts.employee;
 if(opts.locationId){const es=await prisma.employee.findMany({where:{...(opts.employee?{number_employee:opts.employee}:{}),employee_location:{some:{active:true,location_id:opts.locationId}}},select:{number_employee:true}});where.employeeCode={in:es.map(e=>e.number_employee)};}
 if(opts.terminalSn)where.terminalSn=opts.terminalSn;
 const events=await prisma.zlinkEvent.findMany({where,select:{id:true,employeeCode:true,punchTimeLocal:true},orderBy:{punchTimeUtc:"asc"}});
 const groups=new Map();for(const e of events){const date=dayKey(e.punchTimeLocal),key=JSON.stringify([e.employeeCode,date]);if(!groups.has(key))groups.set(key,{employeeCode:e.employeeCode,date,eventIds:[]});groups.get(key).eventIds.push(String(e.id));}
 return {pending:events.length,groups:[...groups.values()].sort((a,b)=>a.date.localeCompare(b.date)||a.employeeCode.localeCompare(b.employeeCode))};
}
let previousSignature=null;
async function run(prisma,ctx){
 const {opts,companyId}=ctx,{pending,groups}=await discoverGroups(prisma,companyId,opts);
 const report={startedAt:new Date().toISOString(),filters:opts,pending,groups:groups.length,results:[]};let fatal=false;
 console.log(`${opts.apply?'APLICAR':'SIMULAR'}: ${pending} pendientes, ${groups.length} empleado/día`);
 for(const g of groups){if(stopping)break;if(g.eventIds.length>1000){report.results.push({...g,status:"REVIEW",reason:"Más de 1000 eventos en el mismo empleado/día"});continue;}try{const r=await sendGroup(ctx,g);report.results.push({...g,...r});console.log(g.date,g.employeeCode,r.status,'entrada:',r.entryId??'-','salida:',r.exitId??'-','duplicados:',r.duplicates?.length??0,r.reason??r.review?.map(x=>x.reason).join('; ')??'');}catch(err){report.results.push({...g,status:'ERROR',reason:err instanceof Review?err.message:'Petición no confirmada; consultar logs del backend y reintentar'});console.error(g.date,g.employeeCode,err instanceof Error?err.message:'Error HTTP');fatal=true;break;}}
 report.finishedAt=new Date().toISOString();report.summary=report.results.reduce((a,r)=>(a[r.status]=(a[r.status]||0)+1,a),{});
 // Avoid creating identical watch reports every 10 seconds. Always report writes or errors.
 const signature=JSON.stringify([pending,report.results]);
 if(!opts.watch||fatal||report.summary.APPLIED||signature!==previousSignature){const file=path.join('workers/zlink-sync/.data',`attendance-processor-${opts.apply?'apply':'dry-run'}-${new Date().toISOString().replace(/[:.]/g,'-')}.json`);writeFileSync(file,JSON.stringify(report,null,2),{mode:0o600,flag:'wx'});console.log('Resumen:',report.summary,'Reporte:',file);}else console.log('Resumen:',report.summary,'(sin cambios)');
 previousSignature=signature;if(fatal)throw Error('Procesamiento detenido; comprueba backend y reanuda. No se hacen escrituras desde el worker.');
}
// Only permit the existing local configuration or the explicit Compose mapping.
export function validateDatabaseTarget(w,a){
 const local=h=>['localhost','127.0.0.1','[::1]'].includes(h);
 const workerPort=w.port||'3306',appPort=a.port||'3306';
 const sameLocal=local(w.hostname)&&local(a.hostname)&&workerPort===appPort;
 const docker=local(w.hostname)&&workerPort==='3307'&&a.hostname==='mysql'&&appPort==='3306';
 check(w.protocol==='mysql:'&&a.protocol==='mysql:'&&workerPort!=='3309'&&appPort!=='3309'&&w.pathname.length>1&&w.pathname===a.pathname&&(sameLocal||docker),'Se requiere la misma base MySQL local; no túnel AWS');
 return {docker,workerPort,appPort};
}
function compose(args){
 try{return execFileSync('docker',['compose',...args],{encoding:'utf8',timeout:30000,stdio:['ignore','pipe','pipe']}).trim();}
 catch{throw new Review('No se pudo verificar Docker Compose; revisa que mysql y nextjs estén activos');}
}
async function verifyDockerTarget(prisma,a,opts,workerPort){
 const published=(service,internal,external)=>compose(['port',service,internal]).split(/\r?\n/).some(line=>line.endsWith(':'+external));
 check(published('mysql','3306',workerPort),'El puerto MySQL publicado no coincide con el worker');
 check(published('nextjs','3000',String(opts.port)),'El puerto Next.js publicado no coincide con --port');
 const probe=`
 const {loadEnvConfig}=require('@next/env');
 loadEnvConfig(process.cwd(),process.env.NODE_ENV!=='production');
 const {PrismaClient}=require('@prisma/client');
 (async()=>{
  const u=new URL(process.env.DATABASE_URL);
  if(u.protocol!=='mysql:'||u.hostname!=='mysql'||(u.port||'3306')!=='3306')throw Error('Destino no local');
  const p=new PrismaClient();
  try{const [r]=await p.$queryRawUnsafe('SELECT @@server_uuid AS uuid, DATABASE() AS db');console.log(JSON.stringify({uuid:r.uuid,db:r.db,path:u.pathname}));}
  finally{await p.$disconnect();}
 })().catch(()=>{process.exitCode=1;});`;
 let remote;
 try{remote=JSON.parse(compose(['exec','-T','nextjs','node','-e',probe]).split(/\r?\n/).at(-1));}
 catch{throw new Review('No se pudo comprobar la identidad de MySQL desde Next.js');}
 const [local]=await prisma.$queryRawUnsafe('SELECT @@server_uuid AS uuid, DATABASE() AS db');
 check(local?.uuid&&remote?.uuid===local.uuid&&remote.db===local.db&&remote.path===a.pathname,'MySQL del worker y Next.js no coinciden; procesamiento bloqueado');
 console.log('Docker: identidad MySQL verificada; puerto externo',workerPort,'interno',a.port||'3306');
}
async function main(){
 const opts=parseArgs(process.argv.slice(2));if(opts.help){console.log(HELP);return;}
 const {parse}=await import('dotenv');const worker=parse(readFileSync('workers/zlink-sync/.env')),app=parse(readFileSync('.env'));
 const w=new URL(worker.DATABASE_URL),a=new URL(app.DATABASE_URL);
 const {docker,workerPort,appPort}=validateDatabaseTarget(w,a);
 check(worker.ZLINK_COMPANY_ID&&worker.ZLINK_COMPANY_ID===app.ZLINK_COMPANY_ID,'ZLINK_COMPANY_ID debe coincidir en ambos .env');
 check(app.ZLINK_ATTENDANCE_API_ENABLED==='true','Falta ZLINK_ATTENDANCE_API_ENABLED=true en .env principal');
 const token=app.ATTENDANCE_IMPORT_TOKEN;check(/^[a-f0-9]{64}$/i.test(token||''),'Falta token de importación en .env principal');
 console.log('Destino MySQL (solo lectura):',w.hostname,w.port||'3306',w.pathname,'Backend local:',opts.port);
 const {PrismaClient}=await import('@prisma/client');const prisma=new PrismaClient({datasourceUrl:worker.DATABASE_URL});mkdirSync('workers/zlink-sync/.data',{recursive:true,mode:0o700});const lock='workers/zlink-sync/.data/attendance-batch.lock';let fd;
 try{if(docker)await verifyDockerTarget(prisma,a,opts,workerPort);
 if(opts.apply){try{fd=openSync(lock,'wx',0o600);writeFileSync(fd,String(process.pid));}catch{throw new Review('No se pudo obtener el lock compartido con el piloto');}}
 process.once('SIGINT',()=>{stopping=true;});process.once('SIGTERM',()=>{stopping=true;});
 do{await run(prisma,{port:opts.port,token,companyId:worker.ZLINK_COMPANY_ID,database:w.pathname,dbPort:appPort,opts});if(!opts.watch||stopping)break;for(let i=0;i<opts.interval&&!stopping;i++)await sleep(1000);}while(!stopping);
 }finally{if(fd!==undefined){closeSync(fd);unlinkSync(lock);}await prisma.$disconnect();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(e=>{console.error('ERROR:',e instanceof Error?e.message:'No se completó la ejecución');process.exitCode=1;});
