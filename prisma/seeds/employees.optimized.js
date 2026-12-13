const { randomBytes } = require("node:crypto");

const normalizeName = (displayName) => {
  return String(displayName ?? "")
      .trim()
      .replace(/['".(),`´-]/g, "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/\s+/g, "_");
};

const timeToHourName = (time) => {
  return time.replace(":", "_");
};

const direccionAliases = {
  coordinacion_de_politica_fiscal:
      "coordinacion_general_de_politica_fiscal",

  direccion_de_mercados:
      "direccion_de_mercados_y_panteones",

  secretaria_de_seguridad_publica_de_tuxtla_gutierrez:
      "secretaria_de_seguridad_publica_y_transito_municipal",

  buro_municipal_de_turismo:
      "buro_de_turismo_municipal",

  direccion_de_seguridad_publica_municipal:
      "direccion_de_seguridad_publica",

  direccion_de_transito_municipal:
      "direccion_de_transito",

  direccion_de_mercados_panteones:
      "direccion_de_mercados_y_panteones",

  direccion_de_mercadospanteones:
      "direccion_de_mercados_y_panteones",
};

const professionAliases = {
  375: "162",
  178: "162",
  582: "162",
  580: "162",
  585: "162",
  577: "162",
  576: "162",
  575: "162",
  348: "162",
  581: "162",
  311: "162",
  584: "162",
  186: "162",
  339: "162",
  578: "162",
  586: "162",
  574: "162",
  371: "162",
};

const normalizeCategoryName = (displayName) => {
  return String(displayName ?? "")
      .trim()
      .replace(/\b(ALBAÑILPENS\.?)\b/gi, "ALBAÑIL")
      .replace(/\b(ELECTROMEC\.?)\b/gi, "ELECTROMECANICO ")
      .replace(/\b(OF\.?)\b/gi, "OFICIAL ")
      .replace(/\b(OPER\.?)\b/gi, "OPERADOR ")
      .replace(/\b(ADMVO\.?)\b/gi, "ADMINISTRATIVO ")
      .replace(/\b(ESP\.?)\b/gi, "ESPECIALIZADO ")
      .replace(/\b(ESPEC\.?)\b/gi, "ESPECIALIZADO ")
      .replace(/\b(AUX\.?)\b/gi, "AUXILIAR ")
      .replace(/\b(TEC\.?)\b/gi, "TECNICO ")
      .replace(/\b(EJEC\.?)\b/gi, "EJECUTIVA ")
      .replace(/\b(AYUD\.?)\b/gi, "AYUDANTE ")
      .replace(/\b(SEC\.?)\b/gi, "SECRETARIA ")
      .replace(/\b(pens(?:ion\w*|i\w*|\.?)?|pns\.?)\b/gi, "")
      .replace(/\b(pesionado?)\b/gi, "")
      .replace(/\b(pen)\b/gi, "")
      .replace(/['".(),`´]/g, " ")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/\s+/g, "_")
      .replace(/^_+|_+$/g, "");
};

// Equivalencias de categorías verificadas contra el catálogo existente.
// La condición de pensionado se conserva en EmployeeType, no en el alias.
const categoryAliases = new Map([
  [normalizeCategoryName("POLICA PENSIONADO"), "policia"],
  [normalizeCategoryName("POLICA TERCERO PENSIONADO"), "policia_tercero"],
  [normalizeCategoryName('JEFE DE DEPTO "E" PENSIONADO'), "jefe_de_departamento_e"],
  [normalizeCategoryName("MAESTRO OBRA A PENS."), "maestro_de_obra_a"],
]);

// employee.json: numberEmployee = NUM_EMP; newNumberEmployee = NUM_EMP_NUEVO.
// payrollNumberEmployee es un alias explícito para el segundo campo.
// Por defecto no escribe en la BD.
const clean = v => String(v ?? '').trim().replace(/\s+/g, ' ');
const ident = v => clean(v).toUpperCase();
const fullName = (e, db = false) => normalizeName([e.name, db ? e.paternal_last_name : e.paternalLastName, db ? e.maternal_last_name : e.maternalLastName].map(clean).join(' '));
const number = v => String(v ?? '').trim();
const group = (rows, key) => {
  const result = new Map();
  for (const row of rows) { const k = key(row); if (k) { if (!result.has(k)) result.set(k, []); result.get(k).push(row); } }
  return result;
};
const same = (a,b) => a instanceof Date || b instanceof Date ? new Date(a).getTime() === new Date(b).getTime() : (a ?? null) === (b ?? null);
function date(v) {
  if (!clean(v)) return null;
  const raw = v instanceof Date ? v.toISOString().slice(0,10) : clean(v).slice(0,10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) throw new Error('Fecha inválida');
  const d = new Date(`${raw}T00:00:00.000Z`);
  if (!Number.isFinite(d.getTime()) || d.toISOString().slice(0,10) !== raw) throw new Error('Fecha inválida');
  return d;
}
function int(v) { if (!clean(v)) return null; const n = Number(v); if (!Number.isSafeInteger(n) || n <= 0) throw new Error('ID inválido'); return n; }
function normalize(e) {
  const n = Object.fromEntries(
      Object.entries(e).map(([k, v]) => [
        k,
        typeof v === "string" ? clean(v) : v,
      ])
  );

  n.numberEmployee = number(e.numberEmployee);
  n.payrollNumberEmployee = number(e.payrollNumberEmployee ?? e.newNumberEmployee) || null;

  n.curp = ident(e.curp);
  n.rfc = ident(e.rfc);
  n.ESTATUS = ident(e.ESTATUS);

  if (normalizeName(n.direccionDisplayName) === "pensionados") {
    n.employeeTypeDisplayName = "PENSIONADO";
  }

  return n;
}
function verified(e, db) {
  return Boolean(e.curp && ident(db.curp) === e.curp && fullName(e) && fullName(e) === fullName(db,true) && (!e.rfc || !ident(db.rfc) || e.rfc === ident(db.rfc)));
}
function catalog(map, key) { return key ? map?.[key]?.id ?? null : null; }
// Municipio: coincidencia exacta primero; después nombre único en todo el catálogo.
const municipalityCode = v => {
  const raw = number(v);
  return /^\d+$/.test(raw) ? raw.replace(/^0+(?=\d)/, '') : '';
};
const municipalityName = v => clean(v).normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim();
const municipalityAliases = new Map();
for (const [canonical, variants] of Object.entries({
  'tuxtla gutierrez': ['tuxtla','tuxtla gutierrez chiapas','tuxtla guteirrez','tuxtla gutierez','tuxtl agutierrez','tuxtla guterrez','tuxlta gutierrez','tuxtla gurierrez','tuxtla guierrez','tuxtla gutirrez','tuxtla gutierrrez','tuxtla guiterrez','tuxtla gutieerez','tuxtla gtz','txtla gutierrez','tuxtla gutiereez','tuxtlagutierrez','tuxtla gujtierrez','tuxtka gutierrez','teran tuxtla gutierrez'],
  'chiapa de corzo': ['chipa de corzo','chiapas de corzo','chiapa de corzzo'],
  'berriozabal': ['barriozabal','berriozbal','berriozabal chiapas'],
  'san fernando': ['san fernand0','san fernando chis','san fernando chiapas'],
  'ocozocoautla de espinosa': ['ocozocoautla','ocozocuatla','ocozocuautla de espinosa','ocozcoautla e espinosa','ocozocoautla de espinoza'],
  'villaflores': ['villa flores'],
  'villa corzo': ['villacorzo'],
  'el parral': ['parral','el parrral'],
  'osumacinta': ['osumacinta chiapas'],
  'huehuetan': ['huehuetan chiapas'],
  'palenque': ['palenque chiapas'],
  'san cristobal de las casas': ['san cristobal'],
  'comitan de dominguez': ['comitan'],
})) for (const variant of variants) municipalityAliases.set(municipalityName(variant), canonical);
const canonicalMunicipality = v => {
  const n = municipalityName(v);
  return municipalityAliases.get(n) ?? n;
};
function municipalityKey(code, name) {
  const c = municipalityCode(code), n = municipalityName(name);
  return c && n ? `${c}:${n}` : '';
}
function buildMunicipalityMap(records) {
  const exact = new Map(), byName = new Map();
  const add = (index, key, r) => {
    if (!key) return;
    const matches = index.get(key) ?? new Map();
    matches.set(r.id, r);
    index.set(key, matches);
  };
  for (const r of records) {
    if (r.id == null || r.active === false) continue;
    const name = r.display_name || r.name;
    add(exact, municipalityKey(r.cve_code, name), r);
    add(byName, canonicalMunicipality(name), r);
  }
  return {exact, byName};
}
function municipalityResolution(e, map) {
  const key = municipalityKey(e.municipalityCode, e.municipalityDisplayName);
  const exact = key ? map?.exact?.get(key) : null;
  if (exact?.size === 1) return {record:[...exact.values()][0], method:'EXACTO'};
  if (exact?.size > 1) return {record:null, method:'AMBIGUO'};
  const name = canonicalMunicipality(e.municipalityDisplayName);
  const matches = name ? map?.byName?.get(name) : null;
  if (matches?.size === 1) return {record:[...matches.values()][0], method:'NOMBRE_UNICO'};
  return {record:null, method:matches?.size > 1 ? 'AMBIGUO' : 'SIN_COINCIDENCIA'};
}
function resolveMunicipality(e, map) {
  return municipalityResolution(e, map).record?.id ?? null;
}
function municipalityReview(e,map) {
  const result = municipalityResolution(e,map);
  if (result.method === 'EXACTO') return null;
  if (!clean(e.municipalityCode) && !clean(e.municipalityDisplayName) && !clean(e.addressLine1) && !clean(e.postalCode)) return null;
  const r = result.record;
  return {numberEmployee:number(e.numberEmployee), payrollNumberEmployee:number(e.payrollNumberEmployee ?? e.newNumberEmployee), sourceCode:clean(e.municipalityCode), sourceName:clean(e.municipalityDisplayName), method:result.method, municipalityId:r?.id ?? null, targetCode:r?.cve_code ?? null, targetName:r?.display_name || r?.name || null};
}
const withoutUnion = v => /^S\s*\/\s*S$/i.test(clean(v));
function mapped(e, maps) {
  const dir = normalizeName(e.direccionDisplayName);
  const prof = number(e.professionCode);
  const category = normalizeCategoryName(e.categoryDisplayName);
  return {
    direccionId: catalog(maps.direccionMap, direccionAliases[dir] ?? dir),
    professionId: catalog(maps.professionMap, professionAliases[prof] ?? prof),
    categoryId: catalog(maps.categoriesMap, categoryAliases.get(category) ?? category),
    employeeTypeId: catalog(maps.employeeTypesMap, normalizeName(e.employeeTypeDisplayName)),
    unionId: withoutUnion(e.tradeUnionDisplayName) ? null : catalog(maps.tradeUnionMap, normalizeName(e.tradeUnionDisplayName)),
    municipalityId: resolveMunicipality(e, maps.municipalityMap)
  };
}
function personal(e, m) {
  const fields = {
    payroll_number_employee: e.payrollNumberEmployee,
    name: clean(e.name),
    paternal_last_name: clean(e.paternalLastName),
    maternal_last_name: clean(e.maternalLastName),
    rfc: e.rfc,
    birthday: date(e.birthday),
    gender_id: int(e.genderId),
    marital_status_id: int(e.maritalStatusId),
    profession_id: m.professionId,
    identification_type_id: int(e.identificationTypeId),
    identification_folio: clean(e.identificationFolio),
  };

  return Object.fromEntries(
      Object.entries(fields).filter(
          ([, v]) => v !== null && v !== ""
      )
  );
}
function addressData(e,m) {
  return {address_line_1: clean(e.addressLine1), address_line_2: clean(e.addressLine2), address_line_3: clean(e.addressLine3), address_line_4: clean(e.addressLine4), postal_code: clean(e.postalCode), postal_code_sat: clean(e.postalCodeSat), municipality_id: m.municipalityId};
}
const SELECT = {
  id: true,
  number_employee: true,
  payroll_number_employee: true,
  curp: true,
  rfc: true,
  name: true,
  paternal_last_name: true,
  maternal_last_name: true,
  birthday: true,
  gender_id: true,
  marital_status_id: true,
  profession_id: true,
  identification_type_id: true,
  identification_folio: true,
  trade_union_id: true,
  antiguedad_start_date: true,
  user_id: true,
  active: true,
  status_employee_id: true,
};

module.exports = async function seedEmployeesOptimized({
                                                         prisma, employees, maps = {}, jobSchedulesEmployees = [], scheduleMappings = {},
                                                         mode = 'sync', apply = false, confirmIncidenceNumbers = false,
                                                         importSchedules = false, createdById = 1, allowUnresolvedMunicipalities = false, allowNullMunicipality = false,
                                                       }) {
  if (mode !== 'sync') throw new Error('Solo se admite sync; la renumeración está deshabilitada');
  if (apply && !confirmIncidenceNumbers) throw new Error('Confirma NUM_EMP como number_employee y NUM_EMP_NUEVO como payroll_number_employee');
  const now = new Date();
  if (!Array.isArray(employees) || !employees.length || employees.some(e => !e || !Object.hasOwn(e,'numberEmployee') || (!Object.hasOwn(e,'newNumberEmployee') && !Object.hasOwn(e,'payrollNumberEmployee')))) throw new Error('Plantilla requiere número de Incidencias y número de Nóminas');
  if (employees.some(e => Object.hasOwn(e,'newNumberEmployee') && Object.hasOwn(e,'payrollNumberEmployee') && number(e.newNumberEmployee) !== number(e.payrollNumberEmployee))) throw new Error('Campos de nómina contradictorios');
  const rows = employees.map(normalize);
  const municipalityReviews = rows.map(e=>municipalityReview(e,maps.municipalityMap)).filter(Boolean);
  const pendingMunicipalities = municipalityReviews.filter(r=>r.municipalityId == null);
  if (apply && pendingMunicipalities.length && !allowUnresolvedMunicipalities) throw new Error('Municipios pendientes: revisa la simulación y usa --allow-unresolved-municipalities para continuar.');
  const db = await prisma.employee.findMany({select:SELECT});
  const users = await prisma.user.findMany({select:{id:true,username:true,employee_id:true}});
  const byN = group(rows,e=>e.numberEmployee), byC = group(rows,e=>e.curp), byR = group(rows,e=>e.rfc);
  const dbN = group(db,e=>number(e.number_employee)), dbC = group(db,e=>ident(e.curp)), dbR = group(db,e=>ident(e.rfc));
  const byPayroll = group(
      rows,
      e => e.payrollNumberEmployee
  );

  const dbPayroll = group(
      db,
      e => number(e.payroll_number_employee)
  );
  const userC = group(users,u=>ident(u.username)), userE = group(users,u=>u.employee_id == null ? '' : String(u.employee_id));
  const report = {mode, dryRun:!apply, conflicts:[], create:[], update:[], unchanged:[], absent:[], laborReview:[], warnings:[], applied:[], errors:[], municipalityCorrections:municipalityReviews.filter(r=>r.municipalityId != null), municipalityPending:pendingMunicipalities, addressesDeferred:[]};
  const reject = (e,reason) => report.conflicts.push({numberEmployee:e.numberEmployee,payrollNumberEmployee:e.payrollNumberEmployee,reason});
  const warn = (e,reason) => report.warnings.push({numberEmployee:e.numberEmployee, reason});
  const plans = [], matched = new Set();
  const scheduleN = group(jobSchedulesEmployees, s => number(s.numberEmployee));
  const scheduleFields = ['locationsToCreate','attendanceTypesToCreate','schedulesToCreate','scheduleConflicts','schedulesNotRequired','scheduleUnchanged','schedulesApplied'];
  if (importSchedules) for (const k of scheduleFields) report[k] = [];
  async function planSchedule(e, old, currentHiring = null) {
    if (!importSchedules) return null;
    const conflict = reason => { report.scheduleConflicts.push({numberEmployee:e.numberEmployee,reason}); return null; };
    const source = e.numberEmployee;
    const ss = scheduleN.get(source) ?? [];
    try {
      if (ss.length === 0) {
        if (normalizeName(e.employeeTypeDisplayName) !== 'pensionado') {
          return conflict('HORARIO_AUSENTE');
        }
        // Clasificación de la ausencia de horario según el contrato de origen.
        // No crear ni desactivar relaciones de asistencia para este caso.
        if (old) {
          const pensionadoId = catalog(maps.employeeTypesMap, 'pensionado');
          if (pensionadoId == null || currentHiring?.employee_type_id !== pensionadoId) {
            return conflict('PENSIONADO_CON_CONTRATACION_DISTINTA_O_AMBIGUA');
          }
          const where = {employee_id:old.id, active:true};
          const [attendance, schedules] = await Promise.all([
            prisma.employeeAttendanceType.findMany({where}),
            prisma.jobScheduleEmployee.findMany({where}),
          ]);
          if (attendance.length || schedules.length) {
            return conflict('PENSIONADO_CON_ASISTENCIA_ACTIVA_REVISAR');
          }
        }
        report.schedulesNotRequired.push({
          numberEmployee:e.numberEmployee,
          payrollNumberEmployee:e.payrollNumberEmployee,
          employeeTypeDisplayName:e.employeeTypeDisplayName,
          reason:'NO_REQUIERE_HORARIO',
        });
        return null;
      }
      if (ss.length > 1) return conflict('HORARIO_DUPLICADO');
      const desired = scheduleTarget(ss[0],maps,scheduleMappings);
      const delta = await scheduleDelta(prisma,old?.id,desired);
      const entry = {numberEmployee:e.numberEmployee,sourceNumber:source,location:desired.locationDisplayName,jornada:desired.jornada,checkin:desired.checkin,checkout:desired.checkout,sourceDate:desired.sourceDate};
      if (delta.location) report.locationsToCreate.push({...entry,location_id:desired.location_id});
      if (delta.attendance) report.attendanceTypesToCreate.push({...entry,attendance_id:desired.attendance_id});
      for (const range of delta.ranges) report.schedulesToCreate.push({...entry,...range});
      if (!delta.location && !delta.attendance && !delta.ranges.length) report.scheduleUnchanged.push(e.numberEmployee);
      return {desired,delta,entry};
    } catch (err) { return conflict(err.message); }
  }
  for (const e of rows) {
    if (Number(e.roleId) !== 3) { reject(e,'ROL_NO_LABORAL'); continue; }
    if (!/^\d{1,20}$/.test(e.numberEmployee)) { reject(e,'NUMERO_INVALIDO'); continue; }
    if (byN.get(e.numberEmployee).length !== 1) { reject(e,'NUMERO_DUPLICADO_ORIGEN'); continue; }
    if (!e.curp) { reject(e,'SIN_CURP'); continue; }
    if (byC.get(e.curp).length !== 1 || (e.rfc && byR.get(e.rfc).length !== 1)) { reject(e,'CURP_O_RFC_DUPLICADO_ORIGEN'); continue; }
    if (e.ESTATUS && e.ESTATUS !== 'A') { reject(e,'ESTATUS_NO_ACTIVO_REVISAR'); continue; }
    const cn = dbC.get(e.curp) ?? [], nn = dbN.get(e.numberEmployee) ?? [], rn = e.rfc ? dbR.get(e.rfc) ?? [] : [];
    if (cn.length > 1 || nn.length > 1 || rn.length > 1) { reject(e,'IDENTIDAD_DUPLICADA_BD'); continue; }
    if (!e.payrollNumberEmployee) { warn(e, "SIN_NUMERO_NOMINA"); }
    if (e.payrollNumberEmployee) {
      if (!/^\d{1,20}$/.test(e.payrollNumberEmployee)) {
        reject(e, "NUMERO_NOMINA_INVALIDO");
        continue;
      }

      if (byPayroll.get(e.payrollNumberEmployee)?.length > 1) {
        reject(e, "NUMERO_NOMINA_DUPLICADO_ORIGEN");
        continue;
      }

      const existingPayroll =
          dbPayroll.get(e.payrollNumberEmployee) ?? [];

      if (
          existingPayroll.length > 1 || existingPayroll.some(
              r => r.id !== nn[0]?.id
          )
      ) {
        reject(e, "NUMERO_NOMINA_OCUPADO_POR_OTRO_EMPLEADO");
        continue;
      }
    }
    const old = nn[0];
    if (old && (!verified(e,old) || cn[0]?.id !== old.id || (rn.length && rn[0].id !== old.id))) { reject(e,'NUMERO_OCUPADO_POR_OTRA_IDENTIDAD'); continue; }
    if (!old && (cn.length || rn.length)) { reject(e,'IDENTIDAD_EXISTE_CON_OTRO_NUMERO'); continue; }
    if (old) matched.add(old.id);
    try {
      const m = mapped(e,maps), data = personal(e,m);
      const catalogIssues = [['professionCode','professionId'],['direccionDisplayName','direccionId'],['categoryDisplayName','categoryId'],['employeeTypeDisplayName','employeeTypeId'],['tradeUnionDisplayName','unionId'],['municipalityCode','municipalityId']].filter(([src,dst])=>{
        if (src === 'tradeUnionDisplayName' && withoutUnion(e[src])) return false;
        if (src === 'municipalityCode') return Boolean((clean(e.municipalityCode) || clean(e.municipalityDisplayName)) && m[dst] == null);
        return clean(e[src]) && m[dst] == null;
      }).map(([src])=>src);
      for (const field of catalogIssues) warn(e,`CATALOGO_NO_ENCONTRADO:${field}`);
      if (old) {
        const uc = userC.get(e.curp) ?? [], ue = userE.get(String(old.id)) ?? [];
        if (uc.length > 1 || ue.length > 1 || (uc.length && (uc[0].id !== old.user_id || uc[0].employee_id !== old.id)) || (ue.length && ue[0].id !== old.user_id)) { reject(e,'VINCULO_USUARIO_INCONSISTENTE'); continue; }
        if (!old.active || old.status_employee_id !== 1) { reject(e,'REINGRESO_REQUIERE_REVISION'); continue; }
        const changes = Object.fromEntries(Object.entries(data).filter(([k,v])=>!same(old[k],v)));
        const hirings = await prisma.employeeHiring.findMany({where:{employee_id:old.id,active:true}});
        const ascriptions = await prisma.employeeAscriptions.findMany({where:{employee_id:old.id,active:true}});
        const addresses = await prisma.employeeAddress.findMany({where:{employee_id:old.id}});
        const current = hirings.length === 1 ? hirings[0] : null;
        const ad = addressData(e,m);
        const issues = [];
        if (!current || current.category_id !== m.categoryId || current.employee_type_id !== m.employeeTypeId || (e.startJobDate && !same(current.start_job_date,date(e.startJobDate)))) issues.push('CONTRATACION');
        if (ascriptions.length !== 1 || ascriptions[0].direccion_id !== m.direccionId) issues.push('ADSCRIPCION');
        if (m.unionId != null && old.trade_union_id !== m.unionId) issues.push('SINDICATO');
        if (e.hiringDate && !same(old.antiguedad_start_date,date(e.hiringDate))) issues.push('ANTIGUEDAD');
        if ((e.addressLine1 || e.postalCode) && !addresses.some(a=>Object.entries(ad).every(([k,v])=>same(a[k],v)))) issues.push('DOMICILIO');
        if (issues.length) report.laborReview.push({numberEmployee:e.numberEmployee,fields:issues});
        const schedule = await planSchedule(e,old,current);
        const hasSchedule = schedule && (schedule.delta.location || schedule.delta.attendance || schedule.delta.ranges.length);
        if (Object.keys(changes).length) { report.update.push({numberEmployee:e.numberEmployee,fields:Object.keys(changes)}); plans.push({type:'update',old,e,changes,schedule}); }
        else if (hasSchedule) plans.push({type:'schedule',old,e,changes:{},schedule});
        else report.unchanged.push(e.numberEmployee);
      } else {
        if ((userC.get(e.curp) ?? []).length) { reject(e,'USUARIO_PREEXISTENTE_REVISAR'); continue; }
        const contract = date(e.startJobDate || e.hiringDate), seniority = date(e.hiringDate || e.startJobDate);
        if (!contract || !m.categoryId || !m.employeeTypeId || !m.direccionId) { reject(e,'ALTA_SIN_FECHA_O_CATALOGO_LABORAL'); continue; }
        if (e.endJobDate) { reject(e,'ALTA_CON_FECHA_FIN_REVISAR'); continue; }
        if (!e.name || !e.paternalLastName) { reject(e,'NOMBRE_INCOMPLETO'); continue; }
        const schedule = await planSchedule(e,null);
        const deferAddress = Boolean((e.addressLine1 || e.postalCode) && m.municipalityId == null && !allowNullMunicipality);
        if (deferAddress) report.addressesDeferred.push({numberEmployee:e.numberEmployee,payrollNumberEmployee:e.payrollNumberEmployee,reason:'MUNICIPIO_PENDIENTE_Y_CAMPO_NO_CONFIRMADO_COMO_NULLABLE'});
        report.create.push(e.numberEmployee); plans.push({type:'create',e,m,data,contract,seniority,schedule,deferAddress});
      }
    } catch (err) { reject(e,`VALIDACION:${err.message}`); }
  }
  // Los conflictos no deben aparecer como bajas. Solo candidatos sin ninguna coincidencia de identificadores.
  report.absent = db.filter(e=>!matched.has(e.id) && ident(e.curp)!=='ADMIN' && !byN.has(number(e.number_employee)) && !byC.has(ident(e.curp)) && !byR.has(ident(e.rfc))).map(e=>number(e.number_employee)); // never deactivate
  if (apply) {
    for (const p of plans) {
      try {
        const completedSchedule = await prisma.$transaction(async tx=>{
          const e = p.e;
          const current = await tx.employee.findMany({where:{OR:[{number_employee:e.numberEmployee},{curp:e.curp},...(e.rfc?[{rfc:e.rfc}]:[])]},select:SELECT});
          if (e.payrollNumberEmployee) {
            const holders = await tx.employee.findMany({where:{payroll_number_employee:e.payrollNumberEmployee},select:{id:true}});
            if (holders.length > 1 || holders.some(r => r.id !== p.old?.id)) throw new Error('Número de nómina ocupado desde la validación');
          }
          if (p.type === 'update' || p.type === 'schedule') {
            if (current.length !== 1 || current[0].id !== p.old.id || number(current[0].number_employee) !== e.numberEmployee || !verified(e,current[0]) || !current[0].active || current[0].status_employee_id !== 1 || Object.keys(p.changes).some(k=>!same(current[0][k],p.old[k]))) throw new Error('Identidad o datos cambiaron desde el plan');
            if (Object.keys(p.changes).length) await tx.employee.update({where:{id:p.old.id},data:p.changes});
            if (p.schedule) return await applySchedule(tx,p.old.id,e,p.schedule,createdById,now);
            return null;
          }
          if (current.length || await tx.user.findFirst({where:{username:e.curp}})) throw new Error('Alta ya existe o identidad ocupada');
          const user = await tx.user.create({data:{username:e.curp,password:await require('bcryptjs').hash(randomBytes(32).toString('hex'),10),active:true,role_id:3,created_at:now,updated_at:now}});
          const emp = await tx.employee.create({
            data: {
              ...p.data,
              number_employee: e.numberEmployee,
              payroll_number_employee: e.payrollNumberEmployee,
              curp: e.curp,
              rfc: e.rfc,
              name: e.name,
              paternal_last_name: e.paternalLastName,
              maternal_last_name: clean(e.maternalLastName),
              status_employee_id: 1,
              gender_id: int(e.genderId),
              marital_status_id: int(e.maritalStatusId),
              profession_id: p.m.professionId,
              occupation_id: e.occupationId ?? null,
              identification_type_id: int(e.identificationTypeId),
              identification_folio: clean(e.identificationFolio),
              antiguedad_start_date: p.seniority,
              trade_union_id: p.m.unionId,
              user_id: user.id,
              active: true
            }
          });
          await tx.user.update({where:{id:user.id},data:{employee_id:emp.id,updated_at:now}});
          if (!p.deferAddress && (e.addressLine1 || e.postalCode)) await tx.employeeAddress.create({data:{employee_id:emp.id,...addressData(e,p.m),created_at:now}});
          if (p.m.unionId != null) await tx.employeeTradeUnion.create({data:{employee_id:emp.id,trade_union_id:p.m.unionId,created_at:now}});
          const hiring = await tx.employeeHiring.create({data:{employee_id:emp.id,start_job_date:p.contract,end_job_date:null,category_id:p.m.categoryId,employee_type_id:p.m.employeeTypeId,active:true,created_at:now,updated_at:now}});
          await tx.employeeAscriptions.create({data:{employee_id:emp.id,employee_hiring_id:hiring.id,start_date:p.contract,end_date:null,direccion_id:p.m.direccionId,created_by_id:createdById,active:true,created_at:now,updated_at:now}});
          if (p.schedule) return await applySchedule(tx,emp.id,e,p.schedule,createdById,now);
          return null;
        },{timeout:20000,isolationLevel:'Serializable'});
        report.applied.push({numberEmployee:p.e.numberEmployee,type:p.type});
        if (completedSchedule && (completedSchedule.location || completedSchedule.attendance || completedSchedule.ranges)) report.schedulesApplied.push({numberEmployee:p.e.numberEmployee,...completedSchedule});
      } catch (err) { report.errors.push({numberEmployee:p.e.numberEmployee,reason:err.message}); break; }
    }
  }
  console.log('Resumen migración',Object.fromEntries(Object.entries(report).filter(([,v])=>Array.isArray(v)).map(([k,v])=>[k,v.length])));
  return report;
};

// No inferimos location_id del número antiguo; resolvemos por nombre del catálogo actual.
function scheduleTarget(s,maps,mappings) {
  const activeRecord = (map,key) => { const r=map?.[key]; return r && r.active !== false ? r : null; };
  const loc = activeRecord(maps.locationMap,normalizeName(s.locationDisplayName));
  if (!loc || (loc.display_name && normalizeName(loc.display_name) !== normalizeName(s.locationDisplayName))) throw new Error('UBICACION_NO_ENCONTRADA_O_INACTIVA');
  const jornada=clean(s.jornada), checkin=clean(s.checkin), checkout=clean(s.checkout);
  const intercalated=['Intercalados','Intercalado Nocturno'].includes(jornada);
  const type=intercalated ? 6 : Number(s.attendanceId);
  const expectedAttendance={1:'digital_clock',2:'attendance_list',3:'fatigue',4:'exoneration',5:'manual_assistance',6:'intercalated',7:'undefined'};
  const att=activeRecord(maps.attendanceMap,String(type));
  if (!att || att.name !== expectedAttendance[type]) throw new Error('TIPO_CHECADO_NO_VERIFICADO');
  const ranges=[];
  if (type !== 6) {
    // RH confirma jornadas de 24 horas cuando entrada y salida son iguales.
    // Medianoche es una hora válida; 00:00–00:00 sigue pendiente de confirmación.
    const validTime = /^([01]\d|2[0-3]):[0-5]\d$/;
    if (!validTime.test(checkin) || !validTime.test(checkout) || (checkin==='00:00' && checkout==='00:00')) throw new Error('HORARIO_VACIO_O_INDEFINIDO');
    // Otros no identifica días laborales ni rotación: no inventar una jornada.
    if (jornada==='Otros') throw new Error('JORNADA_OTROS_REQUIERE_DIAS');
    const mapped=mappings[jornada], start=activeRecord(maps.hourMap,timeToHourName(checkin)), end=activeRecord(maps.hourMap,timeToHourName(checkout));
    // Evitar que un despliegue parcial use el mapeo anterior (jueves a domingo).
    if (jornada==='Martes a Sabado y Dias Festivos' && (!Array.isArray(mapped) || mapped.length!==2 || !mapped.some(r=>r.start_day==='tuesday' && r.end_day==='saturday') || !mapped.some(r=>r.start_day==='holidays' && r.end_day==='holidays'))) throw new Error('MAPEO_JORNADA_MARTES_A_SABADO_REQUIERE_REVISION');
    if (!Array.isArray(mapped) || !mapped.length || !start || !end) throw new Error('JORNADA_O_HORA_NO_ENCONTRADA');
    for (const r of mapped) {
      const sd=activeRecord(maps.dayMap,String(r.start_day)), ed=activeRecord(maps.dayMap,String(r.end_day));
      if (!sd || !ed) throw new Error('DIA_NO_ENCONTRADO');
      ranges.push({start_day_id:sd.id,end_day_id:ed.id,start_hour_id:start.id,end_hour_id:end.id});
    }
  }
  if (new Set(ranges.map(rangeKey)).size !== ranges.length) throw new Error('JORNADA_DUPLICADA');
  return {location_id:loc.id,attendance_id:att.id,ranges,locationDisplayName:clean(s.locationDisplayName),jornada,checkin,checkout,sourceDate:clean(s.FechaCambioOficio)};
}
const rangeKey=r=>[r.start_day_id,r.end_day_id,r.start_hour_id,r.end_hour_id].join(':');
async function scheduleDelta(tx,id,target) {
  if (id == null) return {location:true,attendance:true,ranges:target.ranges};
  const where={employee_id:id};
  const [locations,attendance,schedules]=await Promise.all([
    tx.employeeLocation.findMany({where}),tx.employeeAttendanceType.findMany({where}),tx.jobScheduleEmployee.findMany({where})
  ]);
  const loc=locations.filter(r=>r.active), att=attendance.filter(r=>r.active), sched=schedules.filter(r=>r.active);
  if (loc.length>1 || loc.some(r=>r.location_id!==target.location_id || r.commission_id!=null)) throw new Error('UBICACION_ACTIVA_DISTINTA_O_AMBIGUA');
  if (att.length>1 || att.some(r=>r.attendance_id!==target.attendance_id)) throw new Error('TIPO_CHECADO_ACTIVO_DISTINTO_O_AMBIGUO');
  const wanted=new Set(target.ranges.map(rangeKey)), current=sched.map(rangeKey);
  if (new Set(current).size!==current.length || current.some(k=>!wanted.has(k))) throw new Error('HORARIO_ACTIVO_DISTINTO_O_DUPLICADO');
  if ((!loc.length && locations.length) || (!att.length && attendance.length) || (!sched.length && schedules.length && target.ranges.length)) throw new Error('RELACION_INACTIVA_HISTORICA_REQUIERE_REVISION');
  const missing=target.ranges.filter(r=>!current.includes(rangeKey(r)));
  if (missing.some(r=>schedules.some(x=>!x.active && rangeKey(x)===rangeKey(r)))) throw new Error('HORARIO_INACTIVO_REQUIERE_REVISION');
  return {location:!loc.length,attendance:!att.length,ranges:missing};
}
async function applySchedule(tx,id,e,plan,actor,now) {
  // Revalidar relaciones en la misma transacción serializable; nunca sobrescribir.
  const target=plan.desired, delta=await scheduleDelta(tx,id,target);
  if (delta.location) await tx.employeeLocation.create({data:{employee_id:id,location_id:target.location_id,active:true,created_by:actor,created_at:now,updated_at:now}});
  if (delta.attendance) await tx.employeeAttendanceType.create({data:{employee_id:id,attendance_id:target.attendance_id,active:true,created_by_id:actor,created_at:now,updated_at:now}});
  for (const r of delta.ranges) await tx.jobScheduleEmployee.create({data:{employee_id:id,name:`Jornada ${target.jornada} - ${e.numberEmployee}`,description:`Jornada laboral migrada - ${target.sourceDate}`,active:true,...r,created_at:now,updated_at:now}});
  return {location:Number(delta.location),attendance:Number(delta.attendance),ranges:delta.ranges.length};
}
module.exports.scheduleTarget=scheduleTarget;
module.exports.scheduleDelta=scheduleDelta;
module.exports.buildMunicipalityMap = buildMunicipalityMap;
module.exports.resolveMunicipality = resolveMunicipality;

module.exports.municipalityReview = municipalityReview;
