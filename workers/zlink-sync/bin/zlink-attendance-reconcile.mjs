// RH-Municipio: conservative historical event links. Does not create attendance,
// change statuses, create incidents, or invent an original processing timestamp.
import {pathToFileURL} from 'node:url';
import {readFileSync,mkdirSync,openSync,writeFileSync,closeSync,unlinkSync} from 'node:fs';
import path from 'node:path';
const DAY=86400000, OFFSET=21600000, TOLERANCE=120000;
const HELP=`Uso: node workers/zlink-sync/bin/zlink-attendance-reconcile.mjs --from=YYYY-MM-DD --to=YYYY-MM-DD [--employee=NUM] [--apply]\nSimulación por defecto. Solo vincula PROCESSED y DUPLICATE sin relación previa. No cambia estados ni asistencias.`;
function check(ok,msg){if(!ok)throw Error(msg);}
const dateKey=d=>d.toISOString().slice(0,10);
export function parseArgs(args){
 if(args.length===1&&['--help','-h'].includes(args[0]))return {help:true};
 const opts={from:null,to:null,employee:null,apply:false},seen=new Set();
 for(const arg of args){const m=/^--(from|to|employee)=(.+)$/.exec(arg),key=arg==='--apply'?'apply':m?.[1];check(key&&!seen.has(key),'Argumento inválido o repetido: '+arg);seen.add(key);
 if(key==='apply')opts.apply=true;else if(key==='employee'){check(/^\d{1,20}$/.test(m[2]),'Empleado inválido');opts.employee=m[2];}else{const d=new Date(m[2]+'T00:00:00Z');check(/^\d{4}-\d{2}-\d{2}$/.test(m[2])&&Number.isFinite(+d)&&dateKey(d)===m[2],'Fecha inválida');opts[key]=m[2];}}
 check(opts.from&&opts.to&&opts.from<=opts.to,'Se exige rango explícito --from y --to');return opts;
}
const valid=e=>e.timezoneOffset==='-06:00'&&+e.punchTimeUtc===+e.punchTimeLocal+OFFSET&&(e.resolvedIsEntry===0||e.resolvedIsEntry===1);
const instant=(a,dir)=>dir===1?a.check_in:a.check_out;
const same=(x,y)=>x!=null&&y!=null&&+x===+y;
export function planLinks(events,attendances){
 const proposals=[],review=[],anchors=[];
 const reject=(e,reason)=>{if(e.employeeAttendanceId==null)review.push({eventId:String(e.id),reason});};
 for(const e of events.filter(e=>e.processingStatus==='PROCESSED')){
  if(!valid(e)){reject(e,'Hora o dirección inválida');continue;}
  const matches=attendances.filter(a=>same(instant(a,e.resolvedIsEntry),e.punchTimeUtc));
  const peers=events.filter(x=>x.processingStatus==='PROCESSED'&&x.resolvedIsEntry===e.resolvedIsEntry&&same(x.punchTimeUtc,e.punchTimeUtc));
  if(matches.length!==1||peers.length!==1||!matches[0].active){reject(e,'No existe coincidencia activa única de hora exacta');continue;}
  const a=matches[0];
  if(e.employeeAttendanceId!=null&&e.employeeAttendanceId!==a.id){continue;}
  if(e.employeeAttendanceId==null){if(e.processedAt!=null||e.processingReason!=null){reject(e,'Evento con trazabilidad previa sin vínculo: revisar');continue;}proposals.push({event:e,attendanceId:a.id,reason:'HISTORICAL_EXACT_MATCH'});}
  anchors.push({event:e,attendanceId:a.id});
 }
 for(const e of events.filter(e=>e.processingStatus==='DUPLICATE'&&e.employeeAttendanceId==null)){
  if(!valid(e)){reject(e,'Hora o dirección inválida');continue;}
  if(e.processedAt!=null||e.processingReason!=null){reject(e,'Evento con trazabilidad previa sin vínculo: revisar');continue;}
  const candidates=anchors.filter(a=>a.event.terminalSn===e.terminalSn&&a.event.resolvedIsEntry===e.resolvedIsEntry&&Math.abs(+a.event.punchTimeUtc-+e.punchTimeUtc)<=TOLERANCE&&(e.resolvedIsEntry===0||+e.punchTimeUtc>=+a.event.punchTimeUtc));
  if(candidates.length!==1){reject(e,'Duplicado sin ancla única confirmada del mismo checador');continue;}
  proposals.push({event:e,attendanceId:candidates[0].attendanceId,reason:'HISTORICAL_DUPLICATE_MATCH'});
 }
 return {proposals,review};
}
export async function reconcileGroup(tx,{companyId,apply},g){
 const base=new Date(g.date+'T00:00:00Z'),start=new Date(+base+OFFSET),end=new Date(+start+DAY);
 const scope={source:'zkbio_zlink',companyId,employeeCode:g.employeeCode};
 const events=await tx.zlinkEvent.findMany({where:{...scope,processingStatus:{in:['PROCESSED','DUPLICATE']},punchTimeLocal:{gte:base,lt:new Date(+base+DAY)}}});
 const employee=await tx.employee.findUnique({where:{number_employee:g.employeeCode},select:{id:true}});
 if(!employee)return {linked:[],review:events.filter(e=>e.employeeAttendanceId==null).map(e=>({eventId:String(e.id),reason:'Empleado inexistente'}))};
 const attendances=await tx.employeeAttendance.findMany({where:{employee_id:employee.id,OR:[{check_in:{gte:start,lt:end}},{check_out:{gte:start,lt:end}}]}});
 const {proposals,review}=planLinks(events,attendances);
 if(apply)for(const {event,attendanceId,reason} of proposals){const r=await tx.zlinkEvent.updateMany({where:{...scope,id:event.id,processingStatus:event.processingStatus,resolvedIsEntry:event.resolvedIsEntry,employeeAttendanceId:null,processedAt:null,processingReason:null},data:{employeeAttendanceId:attendanceId,processingReason:reason}});check(r.count===1,'Evento cambió durante reconciliación');}
 return {linked:proposals.map(p=>({eventId:String(p.event.id),attendanceId:p.attendanceId,status:p.event.processingStatus,reason:p.reason})),review};
}
async function main(){
 const opts=parseArgs(process.argv.slice(2));if(opts.help){console.log(HELP);return;}
 const {parse}=await import('dotenv');const worker=parse(readFileSync('workers/zlink-sync/.env')),app=parse(readFileSync('.env'));
 const w=new URL(worker.DATABASE_URL),a=new URL(app.DATABASE_URL),local=h=>['localhost','127.0.0.1','[::1]'].includes(h);
 check(w.protocol==='mysql:'&&a.protocol==='mysql:'&&local(w.hostname)&&local(a.hostname)&&w.port!=='3309'&&(w.port||'3306')===(a.port||'3306')&&w.pathname===a.pathname,'Se exige misma base MySQL local; no túnel AWS');check(worker.ZLINK_COMPANY_ID,'Falta compañía');
 const companyId=worker.ZLINK_COMPANY_ID,actorId=Number(app.ATTENDANCE_IMPORT_USER_ID);
 const {PrismaClient}=await import('@prisma/client');const prisma=new PrismaClient({datasourceUrl:worker.DATABASE_URL});
 const dir='workers/zlink-sync/.data',lock=path.join(dir,'attendance-batch.lock');mkdirSync(dir,{recursive:true,mode:0o700});let fd,stop=false;
 try{
  if(opts.apply){check(Number.isSafeInteger(actorId)&&actorId>0,'Falta usuario importador');try{fd=openSync(lock,'wx',0o600);writeFileSync(fd,String(process.pid));}catch{throw Error('No se pudo obtener el lock compartido');}const actor=await prisma.user.findUnique({where:{id:actorId},include:{role:true}});check(actor?.active&&actor.role?.active&&actor.role.name==='admin'&&!actor.must_change_password,'Usuario administrador importador inválido');}
  process.once('SIGINT',()=>{stop=true;});process.once('SIGTERM',()=>{stop=true;});
  const where={source:'zkbio_zlink',companyId,processingStatus:{in:['PROCESSED','DUPLICATE']},employeeAttendanceId:null,punchTimeLocal:{gte:new Date(opts.from+'T00:00:00Z'),lt:new Date(+new Date(opts.to+'T00:00:00Z')+DAY)},...(opts.employee?{employeeCode:opts.employee}:{})};
  const events=await prisma.zlinkEvent.findMany({where,select:{employeeCode:true,punchTimeLocal:true}}),groups=new Map();for(const e of events){const date=dateKey(e.punchTimeLocal);groups.set(JSON.stringify([e.employeeCode,date]),{employeeCode:e.employeeCode,date});}
  const report={startedAt:new Date(),filters:opts,candidates:events.length,groups:groups.size,results:[]};let fatal=false;
  for(const g of [...groups.values()].sort((a,b)=>a.date.localeCompare(b.date)||a.employeeCode.localeCompare(b.employeeCode))){if(stop)break;try{const r=await prisma.$transaction(tx=>reconcileGroup(tx,{companyId,apply:opts.apply},g),{isolationLevel:'Serializable',timeout:15000,maxWait:5000});report.results.push({...g,...r});console.log(g.date,g.employeeCode,opts.apply?'VINCULADOS':'PROPUESTOS',r.linked.length,'REVIEW',r.review.length);}catch(e){report.results.push({...g,error:'Transacción no confirmada: '+(e.code??'revisar logs')});fatal=true;break;}}
  report.finishedAt=new Date();report.summary={linked:report.results.reduce((n,r)=>n+(r.linked?.length??0),0),review:report.results.reduce((n,r)=>n+(r.review?.length??0),0),errors:report.results.filter(r=>r.error).length,notEvaluated:groups.size-report.results.length};
  const file=path.join(dir,`attendance-reconcile-${opts.apply?'apply':'dry-run'}-${new Date().toISOString().replace(/[:.]/g,'-')}.json`);writeFileSync(file,JSON.stringify(report,null,2),{mode:0o600,flag:'wx'});console.log('Resumen:',report.summary,'Reporte:',file);if(fatal)throw Error('Reconciliación detenida: revisar reporte');
 }finally{if(fd!==undefined){closeSync(fd);unlinkSync(lock);}await prisma.$disconnect();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)main().catch(e=>{console.error('ERROR:',e.message);process.exitCode=1;});
