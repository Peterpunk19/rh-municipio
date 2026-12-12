import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {plan} from './zlink-attendance-normalizer.mjs';
const dt=s=>new Date('2026-12-'+s+'Z');
const evt=(id,s,terminalSn='ITAC')=>({id:BigInt(id),punchTimeLocal:dt(s),punchTimeUtc:new Date(+dt(s)+21600000),processingStatus:'PENDING',terminalSn});
const run=(events,start='11T08:30:00',end='11T15:00:00',attendance=null)=>plan({events,start:+dt(start),end:+dt(end),attendance,now:+dt('12T23:00:00')});
for(const [code,start,end,events,entry,dups,extra] of [
 ['103513','11T09:00:00','11T15:30:00',[[802,'11T09:14:27'],[801,'11T09:14:29'],[800,'11T09:14:31'],[779,'11T13:33:17'],[778,'11T13:33:20']],802,2,2],
 ['58017','11T08:30:00','11T15:00:00',[[810,'11T08:38:47'],[788,'11T13:03:47']],810,0,1],
 ['58202','11T08:00:00','11T14:30:00',[[837,'11T07:39:53'],[836,'11T07:39:56'],[792,'11T12:35:48'],[791,'11T12:35:53']],837,1,2]
]) test(code,()=>{const p=run(events.map(x=>evt(...x)),start,end);assert.equal(p.status,'READY');assert.equal(p.entry.id,BigInt(entry));assert.equal(p.exit,null);assert.equal(p.duplicates.length,dups);assert.equal(p.review.find(r=>r.reason==='Marcajes adicionales de entrada').ids.length,extra);});
test('multiple preferred clusters still review',()=>assert.equal(run([evt(1,'11T08:30:00'),evt(2,'11T09:00:00')]).status,'REVIEW'));
test('single late arrival remains eligible',()=>assert.equal(run([evt(1,'11T11:00:00')]).entry.id,1n));
test('multiple late clusters still review',()=>assert.equal(run([evt(1,'11T11:00:00'),evt(2,'11T13:00:00')]).status,'REVIEW'));
test('different terminals still review',()=>assert.equal(run([evt(1,'11T08:30:00'),evt(2,'11T13:00:00','OTHER')]).status,'REVIEW'));
test('overnight entry and exit',()=>{const p=run([evt(1,'10T20:39:14'),evt(2,'11T05:08:46')],'10T21:00:00','11T05:00:00');assert.equal(p.entry.id,1n);assert.equal(p.exit.id,2n);});
test('existing entry outside priority window remains valid',()=>{const e={...evt(1,'11T11:00:00'),processingStatus:'PROCESSED',resolvedIsEntry:1,employeeAttendanceId:8};const p=run([e,evt(2,'11T15:00:00')],undefined,undefined,{id:8,active:true,check_in:e.punchTimeUtc,check_out:null});assert.equal(p.entry,null);assert.equal(p.exit.id,2n);});
test('no duplicate on rerun of applied entry with additional punch',()=>{const e={...evt(1,'11T08:38:47'),processingStatus:'PROCESSED',resolvedIsEntry:1,employeeAttendanceId:8};const p=run([e,evt(2,'11T13:03:47')],undefined,undefined,{id:8,active:true,check_in:e.punchTimeUtc,check_out:null});assert.equal(p.status,'REVIEW');assert.equal(p.entry,null);assert.equal(p.duplicates.length,0);});
test('invalid environment rejected',()=>{const child=spawnSync(process.execPath,['--input-type=module','-e',`await import(${JSON.stringify(new URL('./zlink-attendance-normalizer.mjs',import.meta.url).href)})`],{env:{...process.env,ZLINK_ENTRY_BEFORE:'-1'},encoding:'utf8'});assert.notEqual(child.status,0);assert.match(child.stderr,/ZLINK_ENTRY_BEFORE/);});
test('environment override changes priority',()=>{const child=spawnSync(process.execPath,['--input-type=module','-e',`import {plan} from ${JSON.stringify(new URL('./zlink-attendance-normalizer.mjs',import.meta.url).href)}; const d=s=>new Date('2026-12-11T'+s+'Z');const e=(id,s)=>({id:BigInt(id),punchTimeLocal:d(s),punchTimeUtc:new Date(+d(s)+21600000),processingStatus:'PENDING',terminalSn:'ITAC'});const p=plan({events:[e(1,'08:38:47'),e(2,'13:03:47')],start:+d('08:30:00'),end:+d('15:00:00'),now:+d('23:59:00')});console.log(p.status)`],{env:{...process.env,ZLINK_ENTRY_PREFERRED_AFTER:'300'},encoding:'utf8'});assert.equal(child.status,0,child.stderr);assert.equal(child.stdout.trim(),'REVIEW');});
