// RH-Municipio: batch processor based on the validated local pilot.
// Run from repository root. Supports batch, individual and manual selection.
// Does not replace zlink:daemon. All modes share the same write lock.
import { pathToFileURL } from 'node:url';
import { readFileSync, mkdirSync, openSync, closeSync, unlinkSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import path from 'node:path';
const MIN = 60000;
const DAY = 86400000;
const policy = { entryBefore: 60, entryAfter: 90, exitBefore: 30, exitAfter: 60, duplicate: 2 };
const isoDay = d => d.toISOString().slice(0, 10);
const time = v => {
  const m = /^(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(v);
  if (!m || +m[1]>23 || +m[2]>59 || +(m[3]||0)>59) throw Error(`Hora de catálogo inválida: ${v}`);
  return (+m[1]*60 + +m[2])*MIN + +(m[3]||0)*1000;
};
export function classify(events, start, end, p = policy) {
  const rows = events.map(e => {
    const t = +e.punchTimeLocal;
    const a = t >= start-p.entryBefore*MIN && t <= start+p.entryAfter*MIN;
    const b = t >= end-p.exitBefore*MIN && t <= end+p.exitAfter*MIN;
    return {event:e, kind:a && b ? 'AMBIGUOUS' : a ? 'ENTRY' : b ? 'EXIT' : 'AMBIGUOUS', reason:a&&b?'Ventanas superpuestas':!a&&!b?'Fuera de ventanas':null};
  });
  for (const kind of ['ENTRY','EXIT']) {
    const group = rows.filter(r=>r.kind===kind).sort((a,b)=>+a.event.punchTimeLocal-+b.event.punchTimeLocal || String(a.event.id).localeCompare(String(b.event.id)));
    if (!group.length) continue;
    const span = +group.at(-1).event.punchTimeLocal - +group[0].event.punchTimeLocal;
    if (span > p.duplicate*MIN) {
      for (const r of group) {r.kind='AMBIGUOUS';r.reason='Varios marcajes candidatos separados';}
      continue;
    }
    const chosen = kind==='ENTRY'?group[0]:group.at(-1);
    for (const r of group) if(r!==chosen){r.kind='DUPLICATE';r.reason='Marcaje cercano (solo propuesta)';}
  }
  return rows;
}
class ReviewRequired extends Error {}
function requireOk(x,msg){if(!x)throw new ReviewRequired(msg);}
export const HELP = `Uso: node workers/zlink-sync/bin/zlink-attendance-pilot.mjs [NUM_EMPLEADO YYYY-MM-DD] [opciones]

  --employee=NUM          Número de empleado (Incidencias / Zlink)
  --from=YYYY-MM-DD       Fecha inicial local, inclusive
  --to=YYYY-MM-DD         Fecha final local, inclusive
  --entry-id=ID           ID local de la checada de entrada
  --exit-id=ID            ID local de la checada de salida
  --location-id=ID        ID de la ubicación activa asignada al empleado (Location.id)
  --terminal-sn=SERIE     Solo pares seleccionados del checador indicado
  --port=PUERTO          Puerto local de Next.js (3001)
  --apply                Guarda cambios (por defecto: simulación)
  --watch                Repite el ciclo tras 60 segundos
  --help, -h             Muestra esta ayuda sin conectar a la BD

Selección manual: ambos IDs, un empleado y una sola fecha; sin --watch.
La forma posicional NUM_EMPLEADO YYYY-MM-DD equivale a --employee y --from/--to con la misma fecha.
--watch no se combina con --to ni con la forma posicional.
Se evalúan todos los marcajes del empleado/día, incluso los de otros checadores,
para detectar conflictos. Con --terminal-sn ambos seleccionados deben coincidir.
Se mantienen las restricciones del piloto: reloj digital, turno fijo diurno,
entrada y salida válidas, cierre de ventana, sin retardos >15 min ni asistencias existentes.
Los duplicados y marcajes no seleccionados permanecen intactos.
`;

function validDate(value) {
  const d = new Date(value+'T00:00:00Z');
  requireOk(/^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(+d) && isoDay(d)===value,'Fecha inválida: '+value);
  return value;
}
function positiveSafeId(value,label,max=Number.MAX_SAFE_INTEGER) {
  requireOk(/^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value)) && Number(value)<=max, label+' inválido');
  return Number(value);
}
export function parseArgs(args) {
  const o={apply:false,watch:false,help:false,port:3001,from:null,to:null,employee:null,entryId:null,exitId:null,locationId:null,terminalSn:null};
  const seen=new Set(), positional=[];
  for (const f of args) {
    if (!f.startsWith('-')) { positional.push(f); continue; }
    const m=/^--(port|from|to|employee|entry-id|exit-id|location-id|terminal-sn)=(.+)$/.exec(f);
    const k=f==='--apply'?'apply':f==='--watch'?'watch':f==='--help'||f==='-h'?'help':m?.[1];
    requireOk(k && !seen.has(k), 'Argumento inválido o repetido: '+f); seen.add(k);
    if(k==='apply'||k==='watch'||k==='help') o[k]=true;
    else if(k==='port') o.port=positiveSafeId(m[2],'Puerto',65535);
    else if(k==='from'||k==='to') o[k]=validDate(m[2]);
    else if(k==='employee') { requireOk(/^\d{1,191}$/.test(m[2]),'Número de empleado inválido'); o.employee=m[2]; }
    else if(k==='entry-id'||k==='exit-id') { positiveSafeId(m[2],'ID de evento'); o[k==='entry-id'?'entryId':'exitId']=m[2]; }
    else if(k==='location-id') o.locationId=positiveSafeId(m[2],'ID de ubicación',2147483647);
    else if(k==='terminal-sn') { requireOk(m[2]===m[2].trim() && /^[A-Za-z0-9_.-]{1,191}$/.test(m[2]),'Serie de checador inválida'); o.terminalSn=m[2]; }
  }
  if(positional.length) {
    requireOk(positional.length===2 && !seen.has('employee') && !seen.has('from') && !seen.has('to'),'Usa NUM_EMPLEADO YYYY-MM-DD o los filtros --employee/--from/--to, sin mezclarlos');
    requireOk(/^\d{1,191}$/.test(positional[0]),'Número de empleado inválido');
    o.employee=positional[0]; o.from=o.to=validDate(positional[1]);
  }
  requireOk(!o.from||!o.to||o.from<=o.to,'Rango invertido');
  requireOk(!o.watch||!o.to,'--watch no se combina con --to');
  requireOk(Boolean(o.entryId)===Boolean(o.exitId),'Especifica ambos IDs: --entry-id y --exit-id');
  if(o.entryId) {
    requireOk(o.entryId!==o.exitId,'Entrada y salida deben ser eventos diferentes');
    requireOk(o.employee && o.from && o.from===o.to && !o.watch,'La selección manual exige un empleado, una sola fecha y no admite --watch');
  }
  requireOk(!o.help || args.length===1,'Usa --help sin otros argumentos');
  return o;
}

// Manual selection resolves ambiguity, but never bypasses the remaining write guards.
export function resolveManual(events,start,end,entryId,exitId,p=policy) {
  requireOk(entryId!==exitId,'Entrada y salida deben ser eventos diferentes');
  const entry=events.find(e=>String(e.id)===entryId), exit=events.find(e=>String(e.id)===exitId);
  requireOk(entry && exit,'Los IDs deben pertenecer al empleado, empresa y fecha consultados');
  const a=+entry.punchTimeLocal,b=+exit.punchTimeLocal;
  requireOk(a>=start-p.entryBefore*MIN && a<=start+p.entryAfter*MIN,'Entrada seleccionada fuera de ventana');
  requireOk(b>=end-p.exitBefore*MIN && b<=end+p.exitAfter*MIN,'Salida seleccionada fuera de ventana');
  requireOk(a<b,'La entrada debe ser anterior a la salida');
  requireOk([entry,exit].every(e=>e.processingStatus==='PENDING'),'Los dos eventos seleccionados deben estar PENDING');
  return events.map(event=>({event,kind:event===entry?'ENTRY':event===exit?'EXIT':'NOT_SELECTED',reason:event===entry||event===exit?'Selección manual':'No seleccionado manualmente'}));
}

function describeRows(rows) {
  return rows.map(r=>({id:String(r.event.id),eventId:r.event.eventId,terminalSn:r.event.terminalSn,hora:r.event.punchTimeLocal.toISOString().slice(11,19),classification:r.kind,reason:r.reason,status:r.event.processingStatus}));
}

export function groupPending(events) {
  const groups=new Map();
  for(const e of events){
    const date=isoDay(e.punchTimeLocal), key=JSON.stringify([e.employeeCode,date]);
    if(!groups.has(key))groups.set(key,{employeeCode:e.employeeCode,date,pending:0});
    groups.get(key).pending++;
  }
  return [...groups.values()].sort((a,b)=>a.date.localeCompare(b.date)||a.employeeCode.localeCompare(b.employeeCode));
}
export async function processGroup({prisma,worker,token,port,apply,opts={}}, {employeeCode,date}) {
  const base=new Date(date+'T00:00:00Z');
  const e=await prisma.employee.findUnique({where:{number_employee:employeeCode},include:{employee_ascriptions:{where:{active:true}},employee_location:{where:{active:true}},employee_attendance_type:{where:{active:true},include:{attendance:true}},job_schedule_employee:{where:{active:true},include:{start_hour:true,end_hour:true}},job_schedule_calendar:{where:{active:true,date:{gte:new Date(+base-DAY),lt:new Date(+base+2*DAY)}}}}});
  requireOk(e?.active,'Empleado inexistente o inactivo');
  requireOk(e.employee_ascriptions.length===1 && e.employee_location.length===1 && e.employee_attendance_type.length===1,'Se requiere una adscripción, ubicación y modalidad activas y únicas');
  requireOk(!opts.locationId || e.employee_location[0].location_id===opts.locationId,'La ubicación activa no coincide con --location-id');
  requireOk(e.employee_attendance_type[0].attendance?.name==='digital_clock','Piloto limitado a modalidad digital_clock');
  requireOk(!e.job_schedule_calendar.length,'Piloto no aplica a calendarios intercalados');
  const weekday=base.getUTCDay()||7;
  const schedules=e.job_schedule_employee.filter(s=>weekday>=s.start_day_id&&weekday<=s.end_day_id);
  requireOk(schedules.length===1,'Se necesita exactamente un horario fijo para este día');
  const s=schedules[0];
  const start=+base+time(s.start_hour.display_name), end=+base+time(s.end_hour.display_name);
  requireOk(end>start && start-policy.entryBefore*MIN>=+base && end+policy.exitAfter*MIN<+base+DAY,'Piloto limitado a turno diurno sin ventanas que crucen medianoche');
  requireOk(start+policy.entryAfter*MIN < end-policy.exitBefore*MIN,'Ventanas de entrada y salida superpuestas');
  const events=await prisma.zlinkEvent.findMany({where:{source:'zkbio_zlink',companyId:worker.ZLINK_COMPANY_ID,employeeCode,punchTimeLocal:{gte:base,lt:new Date(+base+DAY)}},orderBy:{punchTimeUtc:'asc'}});
  requireOk(events.length,'No hay marcajes para ese empleado/empresa/fecha');
  for(const event of events) requireOk(event.timezoneOffset==='-06:00' && +event.punchTimeUtc===+event.punchTimeLocal+6*60*MIN,'Hora local/UTC incompatible con el piloto de Tuxtla UTC-06');
  const automaticRows=classify(events,start,end);
  let rows=automaticRows;
  let candidates, entry;
  try {
    if(opts.entryId) rows=resolveManual(events,start,end,opts.entryId,opts.exitId);
    // Wait for the exit window and a short grace period to close before selecting a pair.
    requireOk(Date.now() >= end + (policy.exitAfter + 5)*MIN + 6*60*MIN, 'Ventana de salida aún abierta');
    requireOk(opts.entryId || !rows.some(r => r.kind === 'AMBIGUOUS' && r.reason !== 'Fuera de ventanas'), 'Existen marcajes ambiguos que requieren revisión');
    candidates=rows.filter(r=>['ENTRY','EXIT'].includes(r.kind));
    requireOk(candidates.length,'No hay marcajes resueltos');
    entry=candidates.find(r=>r.kind==='ENTRY');
    requireOk(entry && candidates.some(r=>r.kind==='EXIT'),'Piloto de escritura requiere un par entrada/salida; no importa jornadas incompletas');
    requireOk(+entry.event.punchTimeLocal<=start+15*MIN,'Piloto de escritura no genera retardos: revisar incidencias por separado');
    requireOk(candidates.every(r=>r.event.processingStatus==='PENDING'&&r.event.employeeAttendanceId==null),'Hay candidatos ya procesados o en otro estado; no reenviar');
    requireOk(+entry.event.punchTimeUtc < +candidates.find(r=>r.kind==='EXIT').event.punchTimeUtc,'Entrada posterior o igual a salida');
    requireOk(!opts.terminalSn || candidates.every(r=>r.event.terminalSn===opts.terminalSn),'El par seleccionado no pertenece íntegramente al checador solicitado');
    requireOk(!events.some(e=>e.processingStatus==='PROCESSED'),'Hay eventos ya procesados en la jornada; no reenviar');
  } catch(err) {
    if(err instanceof ReviewRequired) err.events=describeRows(rows);
    throw err;
  }
  const localStart=new Date(+base+6*60*MIN),localEnd=new Date(+localStart+DAY);
  const attendanceWhere={employee_id:e.id,OR:[{check_in:{gte:localStart,lt:localEnd}},{check_out:{gte:localStart,lt:localEnd}},{check_in:{lt:localStart},check_out:null}]};
  const existing=await prisma.employeeAttendance.findMany({where:attendanceWhere});
  if(existing.length){const err=new ReviewRequired('Ya existe asistencia del día o una entrada anterior abierta. Piloto no reenvía ni corrige automáticamente.');err.events=describeRows(rows);throw err;}
  const payload=candidates.sort((a,b)=>+a.event.punchTimeUtc-+b.event.punchTimeUtc).map(r=>{const id=Number(r.event.id);requireOk(Number.isSafeInteger(id),'ID excede el rango numérico del endpoint');return {id,numberEmployee:employeeCode,dateTime:r.event.punchTimeUtc.toISOString(),isEntry:r.kind==='ENTRY'?1:0};});
  const selection=describeRows(rows);
  if(!apply)return {status:'READY',events:selection,eligible:payload.length};
  // Re-read candidates and attendance just before POST; a second writer is not allowed.
  const latest=await prisma.zlinkEvent.findMany({where:{source:'zkbio_zlink',companyId:worker.ZLINK_COMPANY_ID,employeeCode,punchTimeLocal:{gte:base,lt:new Date(+base+DAY)}},orderBy:{punchTimeUtc:'asc'}});
  const fingerprint=arr=>arr.map(x=>[String(x.id),x.processingStatus,+x.punchTimeUtc,+x.punchTimeLocal,x.timezoneOffset,x.terminalSn,x.employeeAttendanceId].join(':')).sort().join('|');
  requireOk(fingerprint(events)===fingerprint(latest),'Llegaron nuevos eventos; volver a evaluar');
  requireOk(!(await prisma.employeeAttendance.findMany({where:attendanceWhere})).length,'Apareció asistencia durante la validación');
  try {
    const response=await fetch(`http://127.0.0.1:${port}/api/employee-attendance/bulk-import`,{method:'POST',redirect:'error',headers:{'Content-Type':'application/json','x-attendance-import-key':token},body:JSON.stringify(payload),signal:AbortSignal.timeout(30000)});
    const result=await response.json();

    requireOk(response.ok&&result.success&&Array.isArray(result.responseObject),'Importación no confirmada; revisar BD antes de reintentar');
    requireOk(payload.every(p=>result.responseObject.some(r=>r.id===p.id&&r.status==='success')),'Respuesta parcial o fallida: revisar asistencias antes de reintentar');
    const saved=await prisma.employeeAttendance.findMany({where:attendanceWhere});
    const exit=candidates.find(r=>r.kind==='EXIT');
    requireOk(saved.length===1 && saved[0].active && saved[0].job_schedule_employee_id===s.id && +saved[0].check_in===+entry.event.punchTimeUtc && (exit?+saved[0].check_out===+exit.event.punchTimeUtc:saved[0].check_out===null),'La asistencia guardada no coincide; revisar BD antes de reintentar');
    const processedAt=new Date();
    await prisma.$transaction(candidates.map(r=>prisma.zlinkEvent.update({where:{id:r.event.id,processingStatus:'PENDING',employeeAttendanceId:null},data:{processingStatus:'PROCESSED',resolvedIsEntry:r.kind==='ENTRY'?1:0,employeeAttendanceId:saved[0].id,processedAt,processingReason:opts.entryId?'PILOT_MANUAL_SELECTION':'PILOT_AUTOMATIC_PAIR'}}))); 
    return {status:'PROCESSED',events:selection.map(r=>['ENTRY','EXIT'].includes(r.classification)?{...r,status:'PROCESSED'}:r),eligible:payload.length,attendanceId:String(saved[0].id)};
  } catch (err) {
    // The POST may have succeeded partly or entirely. Do not automatically retry or continue writing.
    throw new Error('Escritura no confirmada; revisar asistencia y eventos de este grupo antes de reintentar: '+ (err instanceof ReviewRequired ? err.message : 'fallo de API o base de datos'));
  }
}
export async function runBatch(ctx,opts) {
  const {prisma,worker}=ctx;
  const where={source:'zkbio_zlink',companyId:worker.ZLINK_COMPANY_ID,processingStatus:'PENDING'};
  if(opts.from||opts.to)where.punchTimeLocal={...(opts.from?{gte:new Date(opts.from+'T00:00:00Z')}:{}),...(opts.to?{lt:new Date(+new Date(opts.to+'T00:00:00Z')+DAY)}:{})};
  if(opts.employee) where.employeeCode=opts.employee;
  if(opts.locationId) {
    const employees=await prisma.employee.findMany({where:{...(opts.employee?{number_employee:opts.employee}:{}),employee_location:{some:{active:true,location_id:opts.locationId}}},select:{number_employee:true}});
    where.employeeCode={in:employees.map(e=>e.number_employee)};
  }
  if(opts.terminalSn) where.terminalSn=opts.terminalSn;
  const events=await prisma.zlinkEvent.findMany({where,select:{employeeCode:true,punchTimeLocal:true}});
  const groups=groupPending(events);
  // A single explicitly requested day is also inspected when nothing is PENDING.
  if(opts.employee && opts.from && opts.from===opts.to && !groups.length) groups.push({employeeCode:opts.employee,date:opts.from,pending:0});
  const report={startedAt:new Date().toISOString(),apply:opts.apply,filters:{employee:opts.employee,from:opts.from,to:opts.to,locationId:opts.locationId,terminalSn:opts.terminalSn,entryId:opts.entryId,exitId:opts.exitId},pending:events.length,groups:groups.length,results:[]};
  console.log(`${opts.apply?'APLICAR':'SIMULAR'}: ${events.length} eventos pendientes, ${groups.length} empleado/día`);
  let fatal;
  for(const g of groups){
    if(stopping)break;
    try {const result=await processGroup({...ctx,opts},g); report.results.push({...g,...result});console.log(g.date,g.employeeCode,result.status,result.eligible);}
    catch(err){
      const expected=err instanceof ReviewRequired;
      const reason=expected?err.message:'Error no recuperable: '+(String(err.message).startsWith('Escritura no confirmada')?err.message:'consulta/configuración fallida; revisar logs de la aplicación');
      report.results.push({...g,status:expected?'REVIEW':'ERROR',reason,...(expected&&err.events?{events:err.events}:{})});console.log(g.date,g.employeeCode,reason);
      if(!expected){fatal=err;break;}
    }
  }
  if(opts.employee && opts.from && opts.from===opts.to && report.results[0]?.events) console.table(report.results[0].events);
  report.finishedAt=new Date().toISOString();
  report.notEvaluated=groups.length-report.results.length;
  report.summary=report.results.reduce((a,r)=>(a[r.status]=(a[r.status]||0)+1,a),{});
  report.eventsEligible=report.results.reduce((n,r)=>n+(r.eligible||0),0);
  const reportPath=path.join('workers/zlink-sync/.data',`attendance-batch-${opts.apply?'apply':'dry-run'}-${new Date().toISOString().replace(/[:.]/g,'-')}.json`);
  writeFileSync(reportPath,JSON.stringify(report,null,2),{mode:0o600,flag:'wx'});
  console.log('Resumen:',report.summary,'Eventos elegibles/procesados:',report.eventsEligible,'No evaluados:',report.notEvaluated,'Reporte:',reportPath);
  if(fatal)throw new Error('Lote detenido por error. Consulta el reporte antes de repetir.');
  return report;
}
let stopping=false;
async function main(){
  const opts=parseArgs(process.argv.slice(2));
  if(opts.help){console.log(HELP);return;}
  const {parse}=await import('dotenv');
  const worker=parse(readFileSync('workers/zlink-sync/.env'));
  const app=parse(readFileSync('.env'));
  const url=new URL(worker.DATABASE_URL);
  const appUrl=new URL(app.DATABASE_URL);
  const localHost=h=>['localhost','127.0.0.1','[::1]'].includes(h);
  requireOk(url.protocol==='mysql:'&&appUrl.protocol==='mysql:'&&localHost(url.hostname)&&localHost(appUrl.hostname)&&url.port!=='3309'&&(url.port||'3306')===(appUrl.port||'3306')&&url.pathname===appUrl.pathname,'Se exige la misma BD MySQL local en ambos .env; no túnel AWS 3309');
  requireOk(worker.ZLINK_COMPANY_ID,'Falta ZLINK_COMPANY_ID');
  const token=app.ATTENDANCE_IMPORT_TOKEN;
  if(opts.apply)requireOk(/^[a-f0-9]{64}$/i.test(token||''),'Falta token de importación en .env principal');
  console.log('Destino MySQL:',url.hostname,url.port||'3306',url.pathname);
  const {PrismaClient}=await import('@prisma/client');
  const prisma=new PrismaClient({datasourceUrl:worker.DATABASE_URL});
  mkdirSync('workers/zlink-sync/.data',{recursive:true,mode:0o700});
  const lockPath='workers/zlink-sync/.data/attendance-batch.lock';
  let fd;
  try {
    if(opts.apply){try{fd=openSync(lockPath,'wx',0o600);writeFileSync(fd,String(process.pid));}catch{throw new Error('No se pudo obtener lock de procesamiento. Comprueba si hay otra instancia activa.');}}
    if(opts.apply){const actor=await prisma.user.findUnique({where:{id:Number(app.ATTENDANCE_IMPORT_USER_ID||0)},include:{role:true}});requireOk(actor?.active&&actor.role?.active&&!actor.must_change_password,'Usuario importador inválido');}
    process.once('SIGINT',()=>{stopping=true;});process.once('SIGTERM',()=>{stopping=true;});
    const ctx={prisma,worker,token,port:opts.port,apply:opts.apply};
    do {const report=await runBatch(ctx,opts);if(opts.employee&&opts.from&&opts.from===opts.to&&report.summary.REVIEW)process.exitCode=1;if(!opts.watch||stopping)break;for(let i=0;i<60&&!stopping;i++)await sleep(1000);} while(!stopping);
  } finally {if(fd!==undefined){closeSync(fd);unlinkSync(lockPath);}await prisma.$disconnect();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(err=>{console.error('ERROR:',err instanceof ReviewRequired?err.message:err.message.startsWith('Lote detenido')||err.message.startsWith('No se pudo obtener lock')?err.message:'No se completó la ejecución; verifica configuración local y dependencias.');process.exitCode=1;});
