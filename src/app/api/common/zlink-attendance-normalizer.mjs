// Server-side INPUT NORMALIZATION ONLY. No attendance or incident writes.
// Classify directions only. Lateness and incidents belong to AttendanceValidator.
const MIN=60000, DAY=86400000, OFFSET=21600000;
// Server-owned configuration, in minutes. Invalid values fail explicitly.
function policyMinutes(name, fallback, max=1440){
 const raw=process.env[name];
 if(raw===undefined)return fallback;
 if(!/^\d+$/.test(raw)||!Number.isSafeInteger(Number(raw))||Number(raw)>max){
  throw new Error(`${name} debe ser un entero entre 0 y ${max} minutos`);
 }
 return Number(raw);
}
const POLICY=Object.freeze({
 entryBefore:policyMinutes('ZLINK_ENTRY_BEFORE',60),
 entryPreferredAfter:policyMinutes('ZLINK_ENTRY_PREFERRED_AFTER',90),
 exitBefore:policyMinutes('ZLINK_EXIT_BEFORE',30),
 exitAfter:policyMinutes('ZLINK_EXIT_AFTER',60),
 duplicate:policyMinutes('ZLINK_DUPLICATE_MINUTES',2,60)
});
export class ZlinkReview extends Error {}
const check=(ok,msg)=>{if(!ok)throw new ZlinkReview(msg);};
const dayKey=d=>d.toISOString().slice(0,10);
function clock(v){const m=/^(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(v);check(m&&+m[1]<24&&+m[2]<60&&+(m[3]||0)<60,'Hora de catálogo inválida');return (+m[1]*60 + +m[2])*MIN + +(m[3]||0)*1000;}
const pending=e=>e.processingStatus==='PENDING';
const processed=e=>e.processingStatus==='PROCESSED';
const cmp=(a,b)=>+a.punchTimeUtc-+b.punchTimeUtc || (BigInt(a.id)<BigInt(b.id)?-1:BigInt(a.id)>BigInt(b.id)?1:0);
const within=(e,a,b)=>+e.punchTimeLocal>=a&&+e.punchTimeLocal<=b;
const close=(a,b)=>Math.abs(+a.punchTimeUtc-+b.punchTimeUtc)<=POLICY.duplicate*MIN;
const exact=(a,b)=>a!=null&&b!=null&&+a===+b;
// Pure planner. First accepted entry/exit is immutable; subsequent nearby punches
// may be duplicates only of a confirmed Zlink event, never of a manual record.
export function plan({events,attendance,start,end,now=Date.now(),terminalSn=null}){
 const result={entry:null,exit:null,duplicates:[],review:[],status:'REVIEW'};
 const note=(reason,items=[])=>result.review.push({reason,ids:items.map(e=>String(e.id))});
 const all=events.slice().sort(cmp);
 const eligible=e=>!terminalSn||e.terminalSn===terminalSn;
 const future=all.filter(e=>pending(e)&&+e.punchTimeUtc>now);if(future.length)note('Marcaje futuro: revisar reloj',future);
 const entryLimit=Math.min(end-POLICY.exitBefore*MIN,Math.floor(start/DAY)*DAY+DAY);
 const entryWindow=all.filter(e=>+e.punchTimeLocal>=start-POLICY.entryBefore*MIN && +e.punchTimeLocal<entryLimit);
 const exitWindow=all.filter(e=>within(e,end-POLICY.exitBefore*MIN,end+POLICY.exitAfter*MIN));
 const outside=all.filter(e=>pending(e)&&!entryWindow.includes(e)&&!exitWindow.includes(e));if(outside.length)note('Fuera de ventanas',outside);
 function anchor(value,dir){const matches=all.filter(e=>processed(e)&&e.resolvedIsEntry===dir&&exact(e.punchTimeUtc,value));return matches.length===1&&matches[0].employeeAttendanceId===attendance?.id?matches[0]:null;}
 function choose(window,label){
   let candidates=window.filter(pending).filter(e=>+e.punchTimeUtc<=now);
   if(window.some(e=>!pending(e))){note('Eventos previos sin ancla confirmada: '+label,window);return null;}
   if(!candidates.length)return null;
   // Keep the existing cross-terminal ambiguity protection for the full window.
   if(candidates.some(e=>e.terminalSn!==candidates[0].terminalSn)){note('Marcajes ambiguos de '+label,candidates);return null;}
   if(label==='entrada'){
    const preferred=candidates.filter(e=>+e.punchTimeLocal<=start+POLICY.entryPreferredAfter*MIN);
    // Keep the extended window as fallback for a late arrival. The full entry
    // window still reaches duplicates(), which reports additional punches.
    if(preferred.length)candidates=preferred;
   }
   if(!close(candidates[0],candidates.at(-1))){note('Marcajes ambiguos de '+label,candidates);return null;}
   if(!eligible(candidates[0])){note('Checador no coincide: '+label,candidates);return null;}
   return candidates[0];
 }
 function duplicates(window,ref,dir){
   const near=window.filter(e=>pending(e)&&e!==ref&&+e.punchTimeUtc<=now&&e.terminalSn===ref.terminalSn&&close(e,ref)&&eligible(e));
   // A delayed earlier entry could change the official time. Do not discard it.
   for(const e of near){if(dir===1&&+e.punchTimeUtc<+ref.punchTimeUtc){note('Entrada anterior recibida tarde: revisar', [e]);continue;}result.duplicates.push({event:e,dir});}
   const other=window.filter(e=>pending(e)&&e!==ref&&!near.includes(e)&&+e.punchTimeUtc<=now);if(other.length)note('Marcajes adicionales de '+(dir===1?'entrada':'salida'),other);
 }
 let entryRef,exitRef;
 if(attendance){
   if(!attendance.active||!attendance.check_in){note('Asistencia existente sin entrada activa');return result;}
   entryRef=anchor(attendance.check_in,1);
   if(!entryRef||!entryWindow.includes(entryRef)){note('Entrada existente sin evento Zlink PROCESSED coincidente dentro de ventana');return result;}
   if(!eligible(entryRef)){note('Entrada existente pertenece a otro checador');return result;}
 }else{
   if(all.some(processed)){note('Eventos PROCESSED sin asistencia coincidente');return result;}
   entryRef=choose(entryWindow,'entrada');
   if(entryRef)result.entry=entryRef;
 }
 if(!entryRef){note('Sin entrada inequívoca: no se crea salida aislada');return result;}
 duplicates(entryWindow,entryRef,1);
 if(attendance?.check_out){
   exitRef=anchor(attendance.check_out,0);
   if(!exitRef||!eligible(exitRef)||!exitWindow.includes(exitRef)){result.duplicates=[];note('Salida existente sin evento Zlink PROCESSED coincidente o de otro checador');return result;}
 }else{
   exitRef=choose(exitWindow,'salida');
   if(exitRef&&+exitRef.punchTimeUtc<=+entryRef.punchTimeUtc){note('Salida no posterior a entrada',[exitRef]);exitRef=null;}
   if(exitRef)result.exit=exitRef;
 }
 if(exitRef)duplicates(exitWindow,exitRef,0);else note('Salida pendiente; no bloquea entrada');
 result.status=result.entry||result.exit||result.duplicates.length?'READY':'REVIEW';return result;
}

// A request is a snapshot of pending event IDs for one employee/local day.
// The full day is read to catch conflicts, even when a terminal filter is supplied.
export async function normalizeZlinkEvents(tx,{companyId,eventIds,terminalSn=null,locationId=null,now=Date.now()}){
 const requested=new Set(eventIds);
 const rows=await tx.zlinkEvent.findMany({where:{source:'zkbio_zlink',companyId,id:{in:eventIds.map(x=>BigInt(x))}}});
 check(rows.length===eventIds.length,'Evento inexistente o de otra empresa');
 const first=rows[0], date=dayKey(first.punchTimeLocal), employeeCode=first.employeeCode;
 check(rows.every(x=>x.employeeCode===employeeCode&&dayKey(x.punchTimeLocal)===date),'El lote Zlink debe corresponder a un empleado y día');
 check(rows.every(x=>!terminalSn||x.terminalSn===terminalSn),'Evento de otro checador');
 // A lost HTTP response is safe: the committed events are not sent for persistence again.
 if(!rows.some(pending)){
  check(rows.every(x=>['PROCESSED','DUPLICATE'].includes(x.processingStatus)&&x.employeeAttendanceId!=null),'Los eventos ya no están pendientes; revisar su estado');
  return {status:'NOOP',reason:'Eventos ya resueltos'};
 }
 check(rows.every(x=>pending(x)||(['PROCESSED','DUPLICATE'].includes(x.processingStatus)&&x.employeeAttendanceId!=null)),'Estado de evento no compatible');
 const base=new Date(date+'T00:00:00Z');
 const employee=await tx.employee.findUnique({where:{number_employee:employeeCode},include:{employee_ascriptions:{where:{active:true}},employee_location:{where:{active:true}},employee_attendance_type:{where:{active:true},include:{attendance:true}},job_schedule_employee:{where:{active:true},include:{start_day:true,end_day:true,start_hour:true,end_hour:true}},job_schedule_calendar:{where:{active:true,date:{gte:new Date(+base-DAY),lt:new Date(+base+2*DAY)}}}}});
 check(employee?.active,'Empleado inexistente o inactivo');
 check(employee.employee_ascriptions.length===1&&employee.employee_location.length===1&&employee.employee_attendance_type.length===1,'Adscripción, ubicación o modalidad activa no única');
 const [ascription]=employee.employee_ascriptions,[location]=employee.employee_location,[type]=employee.employee_attendance_type;
 check(type.attendance?.name==='digital_clock','Modalidad no compatible: se conserva lista de asistencia; intercalados pendientes');
 check(!locationId||location.location_id===locationId,'Ubicación distinta');
 check(!employee.job_schedule_calendar.length,'Calendario intercalado: pendiente de implementación');
 // Fixed schedules are keyed by the local date on which the shift starts.
 // A Friday 05:00 punch can belong to Thursday's 21:00 shift.
 const shifts=[];
 for(const delta of [-1,0,1]){
  const shiftBase=new Date(+base+delta*DAY),weekday=shiftBase.getUTCDay()||7;
  const schedules=employee.job_schedule_employee.filter(s=>weekday>=s.start_day_id&&weekday<=s.end_day_id);
  for(const schedule of schedules){
   const start=+shiftBase+clock(schedule.start_hour.display_name);
   let end=+shiftBase+clock(schedule.end_hour.display_name);
   // Igualdad no es un horario vacío: RH confirmó jornadas de 24 horas.
   // No automatizar su entrada/salida hasta disponer de la rotación y validar
   // el contrato con el validador compartido (ventanas consecutivas superpuestas).
   if(end===start){
    const reason=clock(schedule.start_hour.display_name)===0
      ? 'Horario 00:00–00:00 sin confirmar'
      : 'Jornada de 24 horas: procesamiento automático pendiente de validar rotación';
    return {status:'REVIEW',entry:null,exit:null,duplicates:[],review:[{reason,ids:rows.filter(pending).map(e=>String(e.id))}],employee,attendance:null,scheduleId:0,journeyDate:date};
   }
   if(end<start)end+=DAY;
   shifts.push({schedule,base:shiftBase,start,end,from:start-POLICY.entryBefore*MIN,to:end+POLICY.exitAfter*MIN,unique:schedules.length===1});
  }
 }
 const pendingRows=rows.filter(pending);
 const reviews=[];
 const candidates=new Map();
 for(const e of pendingRows){
  const matches=shifts.filter(s=>within(e,s.from,s.to));
  if(matches.length!==1){reviews.push({reason:matches.length?'Marcaje en jornadas superpuestas':'Fuera de ventanas',ids:[String(e.id)]});continue;}
  const shift=matches[0];
  if(!candidates.has(shift))candidates.set(shift,[]);
  candidates.get(shift).push(e);
 }
 let deferred=null;
 for(const [shift,own] of [...candidates].sort((a,b)=>a[0].start-b[0].start)){
  try {
   const {schedule,base:shiftBase,start,end,from,to}=shift;
   check(shift.unique,'Horario fijo no determinado');
   // The shared validator selects the fixed schedule using the entry date.
   // Midnight-crossing ENTRY windows are not inferred until that contract is extended.
   check(from>=+shiftBase&&end-POLICY.exitBefore*MIN>start&&to<+shiftBase+2*DAY,'Ventanas de entrada o jornada no compatibles');
   check(!shifts.some(other=>other!==shift&&other.from<=to&&other.to>=from),'Ventanas de jornadas superpuestas');
   // Keep calendar/historical-assignment restrictions of the validated pilot.
   const events=await tx.zlinkEvent.findMany({where:{source:'zkbio_zlink',companyId,employeeCode,punchTimeLocal:{gte:new Date(from),lte:new Date(to)}},orderBy:{punchTimeUtc:'asc'}});
   check(!events.some(x=>pending(x)&&x.employeeAttendanceId!=null),'Evento pendiente con vínculo previo: requiere revisión');
   check(events.every(x=>x.timezoneOffset==='-06:00'&&+x.punchTimeUtc===+x.punchTimeLocal+OFFSET),'Inconsistencia UTC/local');
   const dayStart=new Date(+shiftBase+OFFSET),dayEnd=new Date(+dayStart+DAY);
   const exitEnd=new Date(to+OFFSET);
   // Do not include every older open attendance. An omitted exit on another
   // non-overlapping shift must remain open, but cannot block this new shift.
   // Detect isolated exits and records that actually overlap this shift.
   const records=await tx.employeeAttendance.findMany({where:{employee_id:employee.id,OR:[
    {check_in:{gte:dayStart,lt:dayEnd}},
    {check_in:null,check_out:{gte:dayStart,lte:new Date(Math.max(+dayEnd-1,+exitEnd))}},
    {check_in:{lt:dayStart},check_out:{gte:new Date(from+OFFSET),lte:exitEnd}},
   ]}});
   check(records.length<=1,'Múltiples asistencias de la jornada');
   const attendance=records[0]??null;
   if(attendance){check(attendance.active&&attendance.check_in&&+attendance.check_in>=+dayStart&&+attendance.check_in<+dayEnd,'Asistencia de otra jornada o salida aislada');check(attendance.job_schedule_employee_id===schedule.id&&attendance.job_schedule_calendar_id==null&&attendance.employee_ascription_id===ascription.id&&attendance.employee_location_id===location.id&&attendance.employee_attendance_type_id===type.id,'Asistencia existente con asignación u horario diferente');}
   const p=plan({events,attendance,start,end,now,terminalSn});
   const selected=[p.entry,p.exit,...p.duplicates.map(x=>x.event)].filter(Boolean);
   // A same-day race is still a retry. Adjacent-day punches provide context,
   // but may not be written unless their IDs were explicitly requested.
   check(selected.every(e=>requested.has(String(e.id))||dayKey(e.punchTimeLocal)!==date),'Llegaron nuevos eventos durante la consulta; reintentar el grupo completo');
   const allowed=e=>e&&requested.has(String(e.id));
   if(p.entry&&!allowed(p.entry)){
    p.review.push({reason:'Entrada de la jornada anterior pendiente: incluir su fecha en --from',ids:[String(p.entry.id)]});
    p.entry=null;p.exit=null;p.duplicates=[];
   }else{
    if(p.exit&&!allowed(p.exit)){
     p.review.push({reason:'Salida de otra fecha: se procesará al enviar sus propios eventos',ids:[String(p.exit.id)]});
     p.exit=null;p.duplicates=p.duplicates.filter(d=>d.dir!==0);
    }
    p.duplicates=p.duplicates.filter(d=>allowed(d.event));
   }
   p.status=p.entry||p.exit||p.duplicates.length?'READY':'REVIEW';
   const result={...p,employee,attendance,scheduleId:schedule.id,journeyDate:dayKey(shiftBase)};
   if(p.status==='READY'){
    const other=pendingRows.filter(e=>!own.includes(e)&&!reviews.some(r=>r.ids.includes(String(e.id))));
    if(other.length)result.review.push({reason:'Otra jornada del mismo día: se evaluará en el siguiente ciclo',ids:other.map(e=>String(e.id))});
    result.review.push(...reviews);return result;
   }
   deferred??=result;
  }catch(error){if(!(error instanceof ZlinkReview))throw error;reviews.push({reason:error.message,ids:own.map(e=>String(e.id))});}
 }
 if(deferred){deferred.review.push(...reviews);return deferred;}
 // No writes when the requested punches cannot be assigned unambiguously.
 return {status:'REVIEW',entry:null,exit:null,duplicates:[],review:reviews.length?reviews:[{reason:'Horario fijo no determinado',ids:eventIds}],employee,attendance:null,scheduleId:0,journeyDate:date};
}

export function summarizePlan(p){
 return {status:p.status,...(p.journeyDate?{journeyDate:p.journeyDate}:{}),entryId:p.entry?String(p.entry.id):null,exitId:p.exit?String(p.exit.id):null,duplicates:(p.duplicates??[]).map(x=>({id:String(x.event.id),isEntry:x.dir})),review:p.review??[],...(p.reason?{reason:p.reason}:{}),entryUtc:p.entry?.punchTimeUtc??null,exitUtc:p.exit?.punchTimeUtc??null};
}
