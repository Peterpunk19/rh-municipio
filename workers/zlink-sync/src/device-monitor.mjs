import { setTimeout as sleep } from 'node:timers/promises';

const path = '/zlink-api/v1.0/zlink/customer/dcc/device/list';
const schedules = new WeakMap();
function int(env, key, fallback, min, max) {
  const value = env[key] == null || env[key] === '' ? fallback : Number(env[key]);
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new Error(`Valor invalido: ${key}`);
  return value;
}
export function monitorConfig(env = process.env) {
  const offlineCodes = (env.ZLINK_DEVICE_OFFLINE_CODES || '').split(',').map(s => s.trim()).filter(Boolean).map(s => {
    const n = Number(s);
    if (!/^-?\d+$/.test(s) || !Number.isSafeInteger(n) || Math.abs(n) > 2147483647 || n === 1) throw new Error('ZLINK_DEVICE_OFFLINE_CODES invalido');
    return n;
  });
  const warning = int(env, 'ZLINK_DEVICE_OFFLINE_WARNING_SECONDS', 300, 1, 86400);
  const critical = int(env, 'ZLINK_DEVICE_OFFLINE_CRITICAL_SECONDS', 1800, 1, 604800);
  if (critical < warning) throw new Error('Umbral critico menor al de advertencia');
  return {enabled: env.ZLINK_DEVICE_MONITOR_ENABLED === 'true', interval: int(env, 'ZLINK_DEVICE_MONITOR_INTERVAL_SECONDS', 60, 30, 86400), pageSize: int(env, 'ZLINK_DEVICE_PAGE_SIZE', 10, 1, 100), offlineCodes, warning, critical};
}
export function classify(status, cfg) {
  return status === 1 ? 'ONLINE' : cfg.offlineCodes.includes(status) ? 'OFFLINE' : 'UNKNOWN';
}
export async function fetchDevices(api, auth, companyId, cfg, sleeper = sleep) {
  const devices = [], ids = new Set();
  let expectedTotal, expectedPages;
  for (let page = 1; page <= 1000; page++) {
    const options = session => ({method: 'POST', session, csrf: true, retries: 0, body: {hideLoading: true, pageNumber: page, pageSize: cfg.pageSize, deviceType: null, current: page}});
    let session = await auth.ensureActive(), json;
    try { json = await api.request(path, options(session)); }
    catch (err) {
      if (err?.http !== 401) throw err;
      session = await auth.recover401();
      json = await api.request(path, options(session));
    }
    const d = json?.data;
    if (json?.code !== 'DMSI0000' || !Array.isArray(d?.devices) || !Number.isSafeInteger(d.totalCount) || d.totalCount < 0 || !Number.isSafeInteger(d.totalPages) || d.totalPages < 0 || d.totalPages > 1000 || d.currentPage !== page) throw new Error('Respuesta de dispositivos invalida');
    if (page === 1) { expectedTotal = d.totalCount; expectedPages = Math.max(1, d.totalPages); }
    if (d.totalCount !== expectedTotal || Math.max(1, d.totalPages) !== expectedPages) throw new Error('Inventario cambio durante paginacion');
    for (const item of d.devices) {
      if (!item || typeof item.id !== 'string' || !item.id || typeof item.sn !== 'string' || !item.sn || item.companyId !== companyId || !Number.isSafeInteger(item.status) || Math.abs(item.status) > 2147483647 || ids.has(item.id)) throw new Error('Dispositivo invalido, repetido o de otra empresa');
      ids.add(item.id); devices.push(item);
    }
    if (page === expectedPages) {
      if (devices.length !== expectedTotal) throw new Error('Inventario incompleto');
      return devices;
    }
    if (!d.devices.length) throw new Error('Pagina de dispositivos vacia');
    await sleeper(100);
  }
  throw new Error('Limite de paginacion de dispositivos');
}
export function transition(old, status, now) {
  const changed = !old || !old.present || old.connectionStatus !== status;
  const wasOffline = old?.present && old.connectionStatus === 'OFFLINE' && old.offlineSince;
  const offlineSince = status === 'OFFLINE' ? (wasOffline ? old.offlineSince : now) : null;
  const duration = wasOffline && status === 'ONLINE' ? BigInt(Math.max(0, Math.floor((+now - +new Date(old.offlineSince)) / 1000))) : null;
  return {changed, offlineSince, duration, lastOnline: status === 'ONLINE' ? now : old?.lastOnlineAt ?? null, changedAt: changed ? now : old.statusChangedAt};
}
const nullableText = v => v == null ? null : String(v);
const stateConfig = cfg => ({intervalSeconds: cfg.interval, warningSeconds: cfg.warning, criticalSeconds: cfg.critical});
export async function saveSnapshot(prisma, companyId, devices, cfg, now = new Date(), attemptAt = now) {
  const counts = {ONLINE: 0, OFFLINE: 0, UNKNOWN: 0};
  // Una sola instancia del worker; escritura atomica del inventario y su historial.
  await prisma.$transaction(async tx => {
    const previous = await tx.zlinkDevice.findMany({where: {companyId}});
    const byId = new Map(previous.map(d => [d.zlinkDeviceId, d]));
    const seen = new Set();
    for (const d of devices) {
      seen.add(d.id);
      const old = byId.get(d.id), status = classify(d.status, cfg), t = transition(old, status, now);
      counts[status]++;
      const data = {
        serialNumber: d.sn, deviceName: nullableText(d.deviceAlias), deviceModel: nullableText(d.deviceModel),
        firmwareVersion: nullableText(d.fwVersion), ipAddress: nullableText(d.ip), macAddress: nullableText(d.mac),
        timezoneOffset: nullableText(d.timeZone), protocolType: nullableText(d.protocolType), siteId: nullableText(d.siteId), siteName: nullableText(d.siteName),
        rawStatus: d.status, connectionStatus: status, present: true, lastCheckedAt: now,
        lastOnlineAt: t.lastOnline, offlineSince: t.offlineSince, statusChangedAt: t.changedAt, rawPayload: d,
      };
      const row = await tx.zlinkDevice.upsert({where: {companyId_zlinkDeviceId: {companyId, zlinkDeviceId: d.id}}, create: {companyId, zlinkDeviceId: d.id, ...data}, update: data, select: {id: true}});
      if (t.changed) await tx.zlinkDeviceStatusHistory.create({data: {deviceId: row.id, previousStatus: old ? (old.present ? old.connectionStatus : 'UNKNOWN') : null, newStatus: status, rawStatus: d.status, detectedAt: now, offlineDurationSeconds: t.duration}});
    }
    // Ausencia del inventario no prueba una desconexion. No se elimina el dispositivo.
    for (const old of previous) {
      if (!old.present || seen.has(old.zlinkDeviceId)) continue;
      await tx.zlinkDevice.update({where: {id: old.id}, data: {present: false, connectionStatus: 'UNKNOWN', offlineSince: null, statusChangedAt: now}});
      if (old.connectionStatus !== 'UNKNOWN') await tx.zlinkDeviceStatusHistory.create({data: {deviceId: old.id, previousStatus: old.connectionStatus, newStatus: 'UNKNOWN', rawStatus: old.rawStatus, detectedAt: now, offlineDurationSeconds: null}});
    }
    const data = {lastAttemptAt: attemptAt, lastSuccessAt: now, lastError: null, deviceCount: devices.length, ...stateConfig(cfg)};
    await tx.zlinkDeviceMonitorState.upsert({where: {companyId}, create: {companyId, ...data}, update: data});
  }, {maxWait: 10000, timeout: 60000});
  return counts;
}
async function recordFailure(prisma, companyId, cfg, code, attemptAt) {
  const data = {lastAttemptAt: attemptAt, lastError: code, ...stateConfig(cfg)};
  await prisma.zlinkDeviceMonitorState.upsert({where: {companyId}, create: {companyId, ...data}, update: data});
}
// Adaptador provisional: reutiliza el PrismaClient si el store lo expone como prisma;
// en otro caso usa un cliente temporal con la misma DATABASE_URL del worker.
async function getClient(service) {
  const url = service.config.databaseUrl || process.env.DATABASE_URL;
  if (!url || new URL(url).protocol !== 'mysql:') throw new Error('El monitor requiere DATABASE_URL MySQL');
  if (service.db?.companyId != null && service.db.companyId !== service.config.companyId) throw new Error('Empresa del store no coincide');
  const existing = service.db?.prisma;
  if (existing?.zlinkDevice && existing?.zlinkDeviceMonitorState && typeof existing.$transaction === 'function') return {prisma: existing, owned: false};
  const {PrismaClient} = await import('@prisma/client');
  return {prisma: new PrismaClient({datasourceUrl: url}), owned: true};
}
export async function maybeMonitorDevices(service) {
  if (process.env.ZLINK_DEVICE_MONITOR_ENABLED !== 'true') return;
  const log = service.log ?? console;
  let cfg;
  try { cfg = monitorConfig(); } catch { log.warn('[ZlinkDevice] configuracion invalida; monitor omitido'); return; }
  const now = Date.now();
  if (now < (schedules.get(service) ?? 0)) return;
  schedules.set(service, now + cfg.interval * 1000);
  const companyId = service.config.companyId, attemptAt = new Date(now);
  let client;
  try {
    if (!companyId) throw new Error('Falta empresa');
    client = await getClient(service);
    const devices = await fetchDevices(service.api, service.auth, companyId, cfg);
    const counts = await saveSnapshot(client.prisma, companyId, devices, cfg, new Date(), attemptAt);
    log.log(`[ZlinkDevice] total=${devices.length} online=${counts.ONLINE} offline=${counts.OFFLINE} unknown=${counts.UNKNOWN}`);
  } catch (err) {
    const code = Number.isInteger(err?.http) ? `API_${err.http}` : 'MONITOR_ERROR';
    log.warn(`[ZlinkDevice] ${code}; se conserva el ultimo estado observado`);
    try { if (client) await recordFailure(client.prisma, companyId, cfg, code, attemptAt); }
    catch { log.warn('[ZlinkDevice] no se pudo guardar estado del monitor'); }
  } finally {
    if (client?.owned) {
      try { await client.prisma.$disconnect(); } catch { log.warn('[ZlinkDevice] error al cerrar cliente temporal'); }
    }
  }
}
