import test from 'node:test';
import assert from 'node:assert/strict';
import {plan, normalizeZlinkEvents} from '../../../src/app/api/common/zlink-attendance-normalizer.mjs';
import {parseArgs,sendGroup,discoverGroups} from '../bin/zlink-attendance-processor.mjs';
const base=Date.parse('2026-12-09T00:00:00Z'), start=base+9*3600000,end=base+17*3600000;
const event=(id,h,status='PENDING',dir=null,sn='A')=>({id:BigInt(id),source:'zkbio_zlink',companyId:'c',terminalSn:sn,employeeCode:'103822',punchTimeLocal:new Date('2026-12-09T'+h+'Z'),punchTimeUtc:new Date(Date.parse('2026-12-09T'+h+'Z')+6*3600000),timezoneOffset:'-06:00',processingStatus:status,resolvedIsEntry:dir});
const E=event(1,'09:07:16'), X=event(2,'17:14:35'), P={...E,processingStatus:'PROCESSED',resolvedIsEntry:1,employeeAttendanceId:5};
const A={id:5,active:true,check_in:E.punchTimeUtc,check_out:null};const now=base+24*3600000;
const p=(events,attendance=null,extra={})=>plan({events,attendance,start,end,now,...extra});
test('entry is eligible in the morning, without exit',()=>{const r=p([E],null,{now:+E.punchTimeUtc});assert.equal(r.entry,E);assert.equal(r.exit,null);assert.equal(r.status,'READY');});
test('exit completes previously confirmed entry without waiting',()=>{const r=p([P,X],A,{now:+X.punchTimeUtc});assert.equal(r.entry,null);assert.equal(r.exit,X);});
test('historical complete pair can be processed without waiting',()=>{const r=p([E,X]);assert.equal(r.entry,E);assert.equal(r.exit,X);});
test('first received eligible exit is fixed',()=>{const x2=event(3,'17:14:40');const r=p([P,X,x2],A);assert.equal(r.exit,X);assert.equal(r.duplicates[0].event,x2);});
test('near entry duplicates are classified',()=>{const d=event(3,'09:07:20');const r=p([E,d]);assert.equal(r.entry,E);assert.equal(r.duplicates[0].event,d);});
test('repeated entry does not recreate attendance',()=>{const d=event(3,'09:07:20');const r=p([P,d],A);assert.equal(r.entry,null);assert.equal(r.duplicates.length,1);});
test('late earlier entry is reviewed, not discarded',()=>{const d=event(3,'09:07:12');const r=p([P,d],A);assert.equal(r.duplicates.length,0);assert.match(r.review[0].reason,/anterior/);});
test('separated entry candidates are ambiguous',()=>assert.equal(p([E,event(3,'09:11:00')]).entry,null));
test('ambiguous exits do not block an entry',()=>{const r=p([E,X,event(3,'17:20:00')]);assert.equal(r.entry,E);assert.equal(r.exit,null);});
test('retardo entry is eligible immediately',()=>{const e=event(3,'09:16:00');const r=p([e],null,{now:+e.punchTimeUtc});assert.equal(r.entry,e);assert.equal('lateness' in r,false);});
test('no exit without confirmed entry',()=>assert.equal(p([X]).exit,null));
test('manual entry is not silently adopted',()=>assert.equal(p([E,X],A).exit,null));
test('future event remains pending',()=>assert.equal(p([E],null,{now:+E.punchTimeUtc-1000}).entry,null));
test('terminal filter does not hide competing punches',()=>assert.equal(p([E,event(3,'09:07:17','PENDING',null,'B')],null,{terminalSn:'A'}).entry,null));
test('processed event without attendance is not resent',()=>assert.equal(p([P,X]).exit,null));
test('closed jornada duplicate reconciliation only',()=>{const x={...X,processingStatus:'PROCESSED',resolvedIsEntry:0,employeeAttendanceId:5},d=event(3,'17:14:36');const r=p([P,x,d],{...A,check_out:X.punchTimeUtc});assert.equal(r.exit,null);assert.equal(r.duplicates[0].event,d);});
test('apply requires explicit from',()=>assert.throws(()=>parseArgs(['--apply']),/--from/));
test('watch rejects to',()=>assert.throws(()=>parseArgs(['--watch','--to=2026-12-09']),/--watch/));
test('filters preserved',()=>assert.deepEqual(parseArgs(['--employee=001','--from=2026-12-09','--location-id=81','--interval=10','--apply']).employee,'001'));
test('invalid date rejected',()=>assert.throws(()=>parseArgs(['--from=2026-02-30']),/Fecha/));

const opts=parseArgs(['--from=2026-12-09','--to=2026-12-09','--port=3001']);
const ctx={port:3001,token:'fake',companyId:'c',database:'/rh_municipio_db',dbPort:'3307',opts};
test('HTTP sends only original IDs, no direction or attendance timestamp',async()=>{
 const r=await sendGroup(ctx,{eventIds:['9007199254740993']},async(url,req)=>{assert.match(url,/bulk-import$/);const b=JSON.parse(req.body);assert.deepEqual(b.eventIds,['9007199254740993']);assert.equal(b.apply,false);assert.equal('isEntry' in b,false);assert.equal('dateTime' in b,false);assert.equal(req.headers['x-attendance-import-key'],'fake');return {ok:true,json:async()=>({success:true,responseObject:{status:'READY'}})};});assert.equal(r.status,'READY');
});
test('HTTP rejects write in preview',async()=>assert.rejects(sendGroup(ctx,{eventIds:['1']},async()=>({ok:true,json:async()=>({success:true,responseObject:{status:'APPLIED'}})})),/simulación/));
test('HTTP rejects failed request',async()=>assert.rejects(sendGroup(ctx,{eventIds:['1']},async()=>({ok:false,status:503})),/503/));
test('apply rejects unconfirmed READY',async()=>assert.rejects(sendGroup({...ctx,opts:{...opts,apply:true}},{eventIds:['1']},async()=>({ok:true,json:async()=>({success:true,responseObject:{status:'READY'}})})),/confirmó/));
test('discovery reads only pending events and keeps bigint IDs as strings',async()=>{const r=await discoverGroups({zlinkEvent:{findMany:async q=>{assert.equal(q.where.processingStatus,'PENDING');assert.equal(q.where.companyId,'c');return [{...E,id:9007199254740993n},X];}}},'c',opts);assert.deepEqual(r.groups[0].eventIds,['9007199254740993','2']);assert.equal(r.pending,2);});
function fixture(events,attendance=null,type='digital_clock'){
 const employee={id:9,active:true,employee_ascriptions:[{id:10,direccion_id:55}],employee_location:[{id:11,location_id:81}],employee_attendance_type:[{id:12,attendance:{name:type}}],job_schedule_employee:[{id:13,start_day_id:1,end_day_id:5,start_day:{id:1},end_day:{id:5},start_hour:{display_name:'09:00'},end_hour:{display_name:'17:00'}}],job_schedule_calendar:[]};
 const tx={employee:{findUnique:async()=>employee},zlinkEvent:{findMany:async({where})=>where.id?events.filter(e=>where.id.in.includes(e.id)):events},employeeAttendance:{findMany:async()=>attendance?[attendance]:[]}};return {tx,employee};
}
const norm=(f,ids,extra={})=>normalizeZlinkEvents(f.tx,{companyId:'c',eventIds:ids,now,...extra});
const linked={...A,job_schedule_employee_id:13,job_schedule_calendar_id:null,employee_ascription_id:10,employee_location_id:11,employee_attendance_type_id:12};
test('server normalizes entry from original DB event without writes',async()=>{const r=await norm(fixture([E]),['1']);assert.equal(r.entry,E);assert.equal(r.scheduleId,13);});
test('server normalizes later exit with historical link',async()=>{const r=await norm(fixture([P,X],linked),['2']);assert.equal(r.exit,X);assert.equal(r.attendance.id,5);});
test('list attendance remains excluded',async()=>assert.rejects(norm(fixture([E],null,'attendance_list'),['1']),/Modalidad/));
test('incorrect timezone rejected',async()=>{const r=await norm(fixture([{...E,timezoneOffset:'-05:00'}]),['1']);assert.equal(r.status,'REVIEW');assert.match(r.review[0].reason,/UTC/)});
test('already committed events are NOOP',async()=>assert.equal((await norm(fixture([P],linked),['1'])).status,'NOOP'));
test('missing company event rejected',async()=>assert.rejects(norm(fixture([E]),['99']),/inexistente/));
test('newly arrived candidate not present in request waits for next cycle',async()=>{const r=await norm(fixture([E,X]),['1']);assert.equal(r.status,'REVIEW');assert.match(r.review[0].reason,/nuevos eventos/)});
test('pending prior link is not overwritten',async()=>{const r=await norm(fixture([{...E,employeeAttendanceId:5}]),['1']);assert.equal(r.status,'REVIEW');assert.match(r.review[0].reason,/vínculo previo/)});
test('anchor linked to another attendance cannot close',()=>assert.equal(p([{...P,employeeAttendanceId:99},X],A).exit,null));
test('overnight schedule permits entry on shift start date',async()=>{const f=fixture([E]);f.employee.job_schedule_employee[0].end_hour.display_name='06:00';const r=await norm(f,['1']);assert.equal(r.entry,E);});

// Real-case times, mocked database with date filtering equivalent to Prisma.
const wall = s => new Date(s.replace(' ','T')+'Z');
const punch = (id, stamp, code='104787', status='PENDING', dir=null, linkedId=null) => ({
 id:BigInt(id),source:'zkbio_zlink',companyId:'c',employeeCode:code,terminalSn:'A',
 punchTimeLocal:wall(stamp),punchTimeUtc:new Date(+wall(stamp)+21600000),timezoneOffset:'-06:00',
 processingStatus:status,resolvedIsEntry:dir,employeeAttendanceId:linkedId,
});
const record=(id,entry,exit=null)=>({...linked,id,employee_id:9,check_in:new Date(+wall(entry)+21600000),check_out:exit?new Date(+wall(exit)+21600000):null});
function matchesDate(v,cond){if(cond===null)return v===null;if(v==null)return false;return Object.entries(cond).every(([k,x])=>k==='gte'?+v>=+x:k==='gt'?+v>+x:k==='lte'?+v<=+x:k==='lt'?+v<+x:false);}
function realistic(events,records=[],startHour='21:00',endHour='05:00'){
 const f=fixture([]);Object.assign(f.employee.job_schedule_employee[0],{start_hour:{display_name:startHour},end_hour:{display_name:endHour}});
 f.tx.zlinkEvent.findMany=async({where})=>events.filter(e=>e.companyId===where.companyId&&e.source===where.source&&(where.id?where.id.in.includes(e.id):e.employeeCode===where.employeeCode&&matchesDate(e.punchTimeLocal,where.punchTimeLocal)));
 f.tx.employeeAttendance.findMany=async({where})=>records.filter(r=>r.employee_id===where.employee_id&&where.OR.some(or=>Object.entries(or).every(([k,v])=>matchesDate(r[k],v))));
 return f;
}
const realNorm=(f,ids)=>norm(f,ids.map(String),{now:Date.parse('2026-12-12T23:00:00Z')});
test('100642 09:34:38 becomes candidate, no lateness calculation here',async()=>{
 const e=punch(60716,'2026-12-11 09:34:38','100642');const f=realistic([e],[],'08:00','14:30');const r=await realNorm(f,[60716]);assert.equal(r.status,'READY');assert.equal(r.entry,e);assert.equal(r.exit,null);assert.equal('lateness' in r,false);
});
test('6093 prior omitted exit does not block independent new shift',async()=>{
 const a=punch(53982,'2026-12-11 07:40:49','6093'),d=punch(53981,'2026-12-11 07:40:51','6093');const old=record(170,'2026-12-09 07:41:32');const r=await realNorm(realistic([a,d],[old],'08:00','14:30'),[53982,53981]);assert.equal(r.status,'READY');assert.equal(r.attendance,null);assert.equal(r.entry,a);assert.deepEqual(r.duplicates.map(x=>x.event.id),[53981n]);assert.equal(old.check_out,null);
});
const nightEntry=punch(52767,'2026-12-10 20:39:14'),nightExit=punch(52888,'2026-12-11 05:08:46'),nightDup=punch(52887,'2026-12-11 05:08:47');
const nightRecord=record(180,'2026-12-10 20:39:14');
const nightAnchor={...nightEntry,processingStatus:'PROCESSED',resolvedIsEntry:1,employeeAttendanceId:180};
test('104787 previous-day entry is processed without writing unrequested next-day exits',async()=>{
 const r=await realNorm(realistic([nightEntry,nightExit,nightDup]),[52767]);assert.equal(r.status,'READY');assert.equal(r.journeyDate,'2026-12-10');assert.equal(r.entry,nightEntry);assert.equal(r.exit,null);assert.equal(r.duplicates.length,0);
});
test('104787 morning exit uses previous confirmed night entry and nearby duplicates',async()=>{
 const rest=[48,49,52,54].map((sec,i)=>punch(52886-i,`2026-12-11 05:08:${sec}`));const r=await realNorm(realistic([nightAnchor,nightExit,nightDup,...rest],[nightRecord]),[52888,52887,52886,52885,52884,52883]);assert.equal(r.status,'READY');assert.equal(r.journeyDate,'2026-12-10');assert.equal(r.exit,nightExit);assert.equal(r.entry,null);assert.equal(r.attendance.id,180);assert.equal(r.duplicates.length,5);
});
test('night exit cannot implicitly write unrequested pending previous-day entry',async()=>{
 const r=await realNorm(realistic([nightEntry,nightExit,nightDup]),[52888,52887]);assert.equal(r.status,'REVIEW');assert.equal(r.exit,null);assert.equal(r.duplicates.length,0);assert.match(r.review.map(x=>x.reason).join(';'),/anterior pendiente/);
});
test('night shift Friday closes on Saturday even if Saturday not scheduled',async()=>{
 const e=punch(80,'2026-12-11 20:59:00','104787','PROCESSED',1,180),x=punch(81,'2026-12-12 05:03:00');const r=await realNorm(realistic([e,x],[record(180,'2026-12-11 20:59:00')]),[81]);assert.equal(r.status,'READY');assert.equal(r.journeyDate,'2026-12-11');assert.equal(r.exit,x);
});
test('two shifts on same calendar day are processed separately',async()=>{
 const e=punch(90,'2026-12-11 20:45:00');const r=await realNorm(realistic([nightAnchor,nightExit,e],[nightRecord]),[52888,90]);assert.equal(r.exit,nightExit);assert.equal(r.entry,null);assert.match(r.review.map(x=>x.reason).join(';'),/Otra jornada/);
 const closed=record(180,'2026-12-10 20:39:14','2026-12-11 05:08:46');const x={...nightExit,processingStatus:'PROCESSED',resolvedIsEntry:0,employeeAttendanceId:180};const r2=await realNorm(realistic([nightAnchor,x,e],[closed]),[90]);assert.equal(r2.entry,e);assert.equal(r2.attendance,null);assert.equal(r2.journeyDate,'2026-12-11');
});
test('overnight missing entry leaves isolated exit in review',async()=>{const r=await realNorm(realistic([nightExit]),[52888]);assert.equal(r.status,'REVIEW');assert.equal(r.exit,null);});
test('post-midnight possible late night entry is not inferred',async()=>{const e=punch(90,'2026-12-11 01:00:00');const r=await realNorm(realistic([e]),[90]);assert.equal(r.status,'REVIEW');assert.equal(r.entry,null);});
test('6093 early exit outside exit window remains pending, no fabricated closure',async()=>{const e=punch(7095,'2026-12-09 07:41:32','6093','PROCESSED',1,170),x=punch(7054,'2026-12-09 12:33:24','6093');const r=await realNorm(realistic([e,x],[record(170,'2026-12-09 07:41:32')],'08:00','14:30'),[7054]);assert.equal(r.status,'REVIEW');assert.equal(r.exit,null);});
test('two separated entry clusters are not guessed even with wider window',async()=>{const a=punch(50,'2026-12-11 08:03:00'),b=punch(51,'2026-12-11 10:00:00');const r=await realNorm(realistic([a,b],[],'08:00','14:30'),[50,51]);assert.equal(r.status,'REVIEW');assert.equal(r.entry,null);});
test('exit window exact boundary is not considered entry',async()=>{const a=punch(50,'2026-12-11 14:00:00');const r=await realNorm(realistic([a],[],'08:00','14:30'),[50]);assert.equal(r.entry,null);assert.equal(r.status,'REVIEW');});
test('inactive attendance is not silently replaced',async()=>{
 const e=punch(60716,'2026-12-11 09:34:38','100642');const a={...record(170,'2026-12-11 08:05:00'),active:false};const r=await realNorm(realistic([e],[a],'08:00','14:30'),[60716]);assert.equal(r.status,'REVIEW');assert.equal(r.entry,null);
});
test('adjacent overlapping shifts require review',async()=>{
 const e=punch(60716,'2026-12-11 09:34:38','100642');const f=realistic([e],[],'08:00','14:30');f.employee.job_schedule_employee.push({...f.employee.job_schedule_employee[0],id:14,start_day_id:4,end_day_id:4,start_hour:{display_name:'22:00'},end_hour:{display_name:'08:00'}});const r=await realNorm(f,[60716]);assert.equal(r.status,'REVIEW');assert.equal(r.entry,null);
});
test('104787 four complete historical night shifts resolve in bounded passes without touching out-of-range IDs',async()=>{
 const clusters=[['2026-12-07 20:47',[40,41,42,51,53]],['2026-12-08 05:06',[8,9,10,17,20]],['2026-12-08 20:32',[10,12,13,14,37,39]],['2026-12-09 05:03',[20,21,22,25,28]],['2026-12-09 20:45',[26,27,28,37,40]],['2026-12-10 05:04',[55,56,57]],['2026-12-10 05:05',[2,5]],['2026-12-10 20:39',[14,15,16,23,26]],['2026-12-11 05:08',[46,47,48,49,52,54]]];
 let id=100;const events=clusters.flatMap(([stamp,seconds])=>seconds.map(s=>punch(++id,stamp+':'+String(s).padStart(2,'0'))));const extra=punch(++id,'2026-12-11 20:45:00');events.push(extra);const attendances=[];
 const f=realistic(events,attendances);
 // Emulate the worker's calendar-day groups; the server writes only requested IDs.
 const applyPlan=r=>{let a=r.attendance;if(r.entry){a={...record(180+attendances.length,'2026-12-07 00:00:00'),check_in:r.entry.punchTimeUtc};attendances.push(a);}if(r.exit)a.check_out=r.exit.punchTimeUtc;
 for(const [e,dir] of [[r.entry,1],[r.exit,0]])if(e)Object.assign(e,{processingStatus:'PROCESSED',resolvedIsEntry:dir,employeeAttendanceId:a.id});for(const d of r.duplicates)Object.assign(d.event,{processingStatus:'DUPLICATE',resolvedIsEntry:d.dir,employeeAttendanceId:a.id});};
 for(let pass=0;pass<3;pass++)for(const date of ['2026-12-07','2026-12-08','2026-12-09','2026-12-10','2026-12-11']){
  const ids=events.filter(e=>e!==extra&&e.processingStatus==='PENDING'&&e.punchTimeLocal.toISOString().startsWith(date)).map(e=>e.id);if(!ids.length)continue;const r=await realNorm(f,ids);if(r.status==='READY')applyPlan(r);
 }
 assert.equal(attendances.length,4);assert.ok(attendances.every(a=>a.check_in&&a.check_out&&+a.check_out>+a.check_in));assert.equal(events.filter(e=>e.processingStatus==='PROCESSED').length,8);assert.equal(events.filter(e=>e.processingStatus==='DUPLICATE').length,34);assert.equal(extra.processingStatus,'PENDING');
});
