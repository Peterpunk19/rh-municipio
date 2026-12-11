import test from 'node:test';
import assert from 'node:assert/strict';
import {monitorConfig, classify, transition, fetchDevices, saveSnapshot, maybeMonitorDevices} from '../src/device-monitor.mjs';
const cfg=monitorConfig({ZLINK_DEVICE_OFFLINE_CODES:'0'});
const auth={ensureActive:async()=>({}),recover401:async()=>({})};
const device=(id,status=1)=>({id,sn:id,companyId:'c',status});
const page=(p,devices,total=2,pages=2)=>({code:'DMSI0000',data:{currentPage:p,totalCount:total,totalPages:pages,devices}});
const noWait=async()=>{};
test('status sin confirmar y configuracion',()=>{assert.equal(classify(0,monitorConfig({})),'UNKNOWN');assert.equal(classify(1,cfg),'ONLINE');assert.equal(classify(0,cfg),'OFFLINE');assert.throws(()=>monitorConfig({ZLINK_DEVICE_OFFLINE_CODES:'1'}));});
test('transicion conserva inicio y calcula duracion BigInt',()=>{const a=new Date('2026-12-03T18:00:00Z'),b=new Date(+a+600000);const old={present:true,connectionStatus:'OFFLINE',offlineSince:a,statusChangedAt:a};assert.equal(transition(old,'OFFLINE',b).changed,false);assert.equal(transition(old,'OFFLINE',b).offlineSince,a);assert.equal(transition(old,'ONLINE',b).duration,600n);});
test('inventario paginado',async()=>{const api={request:async(p,o)=>page(o.body.pageNumber,[device(String(o.body.pageNumber))])};assert.equal((await fetchDevices(api,auth,'c',cfg,noWait)).length,2);});
test('inventario duplicado se rechaza',async()=>{const api={request:async(p,o)=>page(o.body.pageNumber,[device('same')])};await assert.rejects(fetchDevices(api,auth,'c',cfg,noWait),/repetido/);});
test('inventario incompleto se rechaza',async()=>{await assert.rejects(fetchDevices({request:async()=>page(1,[device('1')],2,1)},auth,'c',cfg,noWait),/incompleto/);});
test('empresa incorrecta se rechaza',async()=>{await assert.rejects(fetchDevices({request:async()=>page(1,[{...device('1'),companyId:'other'}],1,1)},auth,'c',cfg,noWait),/otra empresa/);});
function fakePrisma(){
    const rows=new Map(), history=[], state=new Map();let id=0n;
    const db={
        zlinkDevice:{findMany:async({where})=>[...rows.values()].filter(x=>x.companyId===where.companyId),upsert:async({where,create,update})=>{const k=where.companyId_zlinkDeviceId.zlinkDeviceId;const old=rows.get(k);const next=old?{...old,...update}:{id:++id,...create};rows.set(k,next);return {id:next.id};},update:async({where,data})=>{const entry=[...rows.entries()].find(([,x])=>x.id===where.id);rows.set(entry[0],{...entry[1],...data});}},
        zlinkDeviceStatusHistory:{create:async({data})=>history.push(data)},
        zlinkDeviceMonitorState:{upsert:async({where,create,update})=>state.set(where.companyId,state.has(where.companyId)?{...state.get(where.companyId),...update}:create)},
    };db.$transaction=async fn=>fn(db);return {db,rows,history,state};
}
test('snapshot, historial sin duplicados, reconexion y ausencia',async()=>{const {db,rows,history,state}=fakePrisma();const a=new Date('2026-12-03T18:00:00Z');const at=s=>new Date(+a+s*1000);await saveSnapshot(db,'c',[device('1')],cfg,a);await saveSnapshot(db,'c',[device('1',0)],cfg,at(60));await saveSnapshot(db,'c',[device('1',0)],cfg,at(120));assert.equal(history.length,2);assert.deepEqual(rows.get('1').offlineSince,at(60));await saveSnapshot(db,'c',[device('1')],cfg,at(180));assert.equal(history[2].offlineDurationSeconds,120n);await saveSnapshot(db,'c',[],cfg,at(240));assert.equal(rows.get('1').present,false);assert.equal(rows.get('1').connectionStatus,'UNKNOWN');assert.equal(state.get('c').deviceCount,0);});
test('fallo de API conserva dispositivos y registra error',async()=>{const {db,rows,history,state}=fakePrisma();await saveSnapshot(db,'c',[device('1')],cfg);const old=process.env.ZLINK_DEVICE_MONITOR_ENABLED;process.env.ZLINK_DEVICE_MONITOR_ENABLED='true';try{await maybeMonitorDevices({config:{companyId:'c',databaseUrl:'mysql://localhost/rh_municipio_db'},db:{prisma:db},api:{request:async()=>{throw new Error('fallo')}},auth,log:{warn(){},log(){}}});assert.equal(rows.get('1').connectionStatus,'ONLINE');assert.equal(history.length,1);assert.equal(state.get('c').lastError,'MONITOR_ERROR');}finally{if(old===undefined)delete process.env.ZLINK_DEVICE_MONITOR_ENABLED;else process.env.ZLINK_DEVICE_MONITOR_ENABLED=old;}});
