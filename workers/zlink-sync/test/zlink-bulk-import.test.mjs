import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import * as normalizer from '../../../src/app/api/common/zlink-attendance-normalizer.mjs';
const require=createRequire(import.meta.url);
const ts=require('typescript');
const compiled=ts.transpileModule(readFileSync(new URL('../../../src/app/api/employee-attendance/bulk-import/route.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},reportDiagnostics:true});
assert.equal(compiled.diagnostics.filter(x=>x.category===ts.DiagnosticCategory.Error).length,0);
class NextResponse extends Response { static json(value,opts){return new NextResponse(JSON.stringify(value),opts);} }
class AttendanceReviewError extends Error {}
const event=(id,h)=>({id:BigInt(id),source:'zkbio_zlink',companyId:'c',employeeCode:'103513',terminalSn:'A',punchTimeLocal:new Date('2026-12-09T'+h+'Z'),punchTimeUtc:new Date(Date.parse('2026-12-09T'+h+'Z')+21600000),timezoneOffset:'-06:00',processingStatus:'PENDING',employeeAttendanceId:null,resolvedIsEntry:null});
const defaultEmployee={id:1,number_employee:'103513',active:true,employee_ascriptions:[{id:10}],employee_location:[{id:11,location_id:81}],employee_attendance_type:[{id:12,attendance:{name:'digital_clock'}}],job_schedule_employee:[{id:13,start_day_id:1,end_day_id:5,start_hour:{display_name:'09:00'},end_hour:{display_name:'17:00'}}],job_schedule_calendar:[]};
function fixture({failMark=false,initialEvents=null,initialAttendance=null,scheduleHours=null,forbidGenericExit=false}={}){
 const employee=structuredClone(defaultEmployee);
 if(scheduleHours){employee.job_schedule_employee[0].start_hour.display_name=scheduleHours[0];employee.job_schedule_employee[0].end_hour.display_name=scheduleHours[1];}
 let events=initialEvents??[event(1,'09:21:48'),event(2,'09:21:50'),event(3,'17:05:00')],attendance=initialAttendance;const calls=[];
 const tx={user:{findUnique:async()=>({active:true,must_change_password:false,role:{name:'admin',active:true}})},employee:{findUnique:async()=>employee},employeeAttendance:{findMany:async()=>attendance?[attendance]:[],findUnique:async({where})=>attendance?.id===where.id?attendance:null},zlinkEvent:{findMany:async({where})=>where.id?events.filter(e=>where.id.in.includes(e.id)):events,updateMany:async q=>{if(failMark)return {count:0};Object.assign(events.find(e=>e.id===q.where.id),q.data);return {count:1};}}};
 const prisma={$transaction:async(fn,options)=>{assert.equal(options.isolationLevel,'Serializable');const before=structuredClone({events,attendance});try{return await fn(tx);}catch(e){events=before.events;attendance=before.attendance;throw e;}}};
 const checkTx=c=>assert.equal(c,tx);
 const validator={shouldSaveAttendance:async(n,d,t,c)=>{checkTx(c);return true;},validateAttendance:async(r,e,c)=>{checkTx(c);calls.push(['validate',r.isEntry,r.dateTime]);return r.isEntry===1?71:null;},getScheduleForPersistence:()=>({jobScheduleEmployeeId:13,jobScheduleCalendarId:null})};
 const service={findMatchingRecordForCheckIn:async(n,t,c)=>{checkTx(c);return null;},findMatchingRecordForCheckOut:async(n,t,c)=>{checkTx(c);assert.equal(forbidGenericExit,false,"Zlink must use exact attendance id");return attendance;},createSingleAttendance:async(d,c)=>{checkTx(c);calls.push(['create',d.employee_incident_id]);attendance={id:5,...d};return attendance;},updateAttendanceCheckOut:async(id,date,c)=>{checkTx(c);calls.push(['exit',id]);attendance.check_out=date;return attendance;}};
 const modules={
 '@/common/response/handler':{handleHttpResponse:x=>NextResponse.json(x)},'@/common/response/model':{HttpResponse:{success:(m,o)=>({success:true,responseObject:o}),failure:()=>({success:false}),internalServerError:()=>({success:false})}},'@/app/api/services/employee.service':{EmployeeService:{getEmployeesForBulkAttendance:async()=>[employee]}},'@/common/response/messages':{HttpMessages:{employeeAttendance:{processed:'ok',invalidFormatDate:'date',invalidDates:'dates'},employee:{idNotFound:'employee'},employeeAttendanceType:{notValid:'type',notFound:'type'},employeeAscription:{notFound:'ascription'},employeeLocation:{notFound:'location'},error:{invalidRequest:'request',internalServerError:'error'}}},'@/lib/logger':{logger:{error:()=>{}}},'@/lib/prisma':{prisma},'next/server':{NextResponse},'@/app/api/services/employee-attendance.service':{EmployeeAttendanceService:service},'@/common/request/validateRequest':{validateRequest:async req=>({data:await req.json()})},'@/schemas/employee-attendance':{EmployeeAttendanceBulkInsertSchema:{}},'@/lib/production-guards':{requireAttendanceImporter:async()=>({userId:1})},'@/app/api/common/attendance-validator.service':{AttendanceValidator:validator,AttendanceReviewError},'@/utils/attendance-timezone':{attendanceBoundsForInstant:()=>({start:new Date(0),end:new Date()})},'@/app/api/common/zlink-attendance-normalizer.mjs':normalizer};
 const exports={};new Function('require','exports',compiled.outputText)(name=>{assert.ok(name in modules,name);return modules[name];},exports);
 const request=async body=>{const req=new Request('http://localhost/api/employee-attendance/bulk-import',{method:'POST',headers:{'content-type':'application/json','x-attendance-import-key':'fake'},body:JSON.stringify(body)});return (await exports.POST(req)).json();};
 return {request,calls,state:()=>({events,attendance})};
}
process.env.DATABASE_URL='mysql://localhost:3307/rh_municipio_db';process.env.ZLINK_COMPANY_ID='c';process.env.ZLINK_ATTENDANCE_API_ENABLED='true';
const body=(apply,eventIds=['1','2','3'])=>({source:'zlink',companyId:'c',database:'/rh_municipio_db',dbPort:'3307',apply,eventIds});
test('preview invokes no persistence or incidence validator',async()=>{const f=fixture();assert.equal((await f.request(body(false))).responseObject.status,'READY');assert.equal(f.calls.length,0);assert.equal(f.state().attendance,null);});
test('Zlink pair and duplicate share common validator, service and attendance',async()=>{const f=fixture();const r=await f.request(body(true));assert.equal(r.responseObject.status,'APPLIED');assert.deepEqual(f.calls.map(x=>x[0]),['validate','create','validate','exit']);assert.equal(f.calls[1][1],71);assert.deepEqual(f.state().events.map(e=>[e.processingStatus,e.employeeAttendanceId]),[['PROCESSED',5],['DUPLICATE',5],['PROCESSED',5]]);assert.equal((await f.request(body(true))).responseObject.status,'NOOP');assert.equal(f.calls.length,4);});
test('failed event acknowledgement triggers transaction rollback',async()=>{const f=fixture({failMark:true});assert.equal((await f.request(body(true))).responseObject.status,'REVIEW');assert.equal(f.state().attendance,null);assert.ok(f.state().events.every(e=>e.processingStatus==='PENDING'));});
test('traditional array uses same validator and service',async()=>{const f=fixture();const r=await f.request([{id:99,numberEmployee:'103513',dateTime:'2026-12-09T15:21:48.000Z',isEntry:1}]);assert.equal(r.responseObject[0].attendanceId,5);assert.deepEqual(f.calls.map(x=>x[0]),['validate','create']);assert.ok(f.state().events.every(e=>e.processingStatus==='PENDING'));});

test('late entry reaches shared validator, not a second lateness implementation',async()=>{
 const e=event(60716,'09:34:38');const f=fixture({initialEvents:[e],scheduleHours:['08:00','14:30']});const preview=await f.request(body(false,['60716']));assert.equal(preview.responseObject.status,'READY');assert.equal(f.calls.length,0);
 const r=await f.request(body(true,['60716']));assert.equal(r.responseObject.status,'APPLIED');assert.equal(r.responseObject.entryId,'60716');assert.deepEqual(f.calls,[['validate',1,e.punchTimeUtc.toISOString()],['create',71]]);assert.equal(+f.state().attendance.check_in,+e.punchTimeUtc);assert.equal(f.state().events[0].employeeAttendanceId,5);
});
test('night exit selects exact prior attendance id and calls shared import only',async()=>{
 const e=event(52767,'20:39:14');e.processingStatus='PROCESSED';e.resolvedIsEntry=1;e.employeeAttendanceId=180;
 const x=event(52888,'05:08:46');x.punchTimeLocal=new Date('2026-12-10T05:08:46Z');x.punchTimeUtc=new Date('2026-12-10T11:08:46Z');
 const f=fixture({initialEvents:[e,x],initialAttendance:{id:180,employee_id:1,active:true,check_in:e.punchTimeUtc,check_out:null,job_schedule_employee_id:13,job_schedule_calendar_id:null,employee_ascription_id:10,employee_location_id:11,employee_attendance_type_id:12},scheduleHours:['21:00','05:00'],forbidGenericExit:true});
 const r=await f.request(body(true,['52888']));assert.equal(r.responseObject.status,'APPLIED');assert.equal(r.responseObject.journeyDate,'2026-12-09');assert.equal(r.responseObject.attendanceId,180);assert.deepEqual(f.calls,[['validate',0,x.punchTimeUtc.toISOString()],['exit',180]]);assert.equal(+f.state().attendance.check_out,+x.punchTimeUtc);assert.equal(f.state().events[1].employeeAttendanceId,180);
});
