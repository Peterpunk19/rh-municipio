const { PrismaClient } = require('@prisma/client');
const fs = require('node:fs');
const path = require('node:path');

const seedEmployeesOptimized = require('./seeds/employees.optimized');
const prisma = new PrismaClient();

// Catálogos originales: solo se insertan con --init-catalogs --apply.
// Sin argumentos, este seed solo simula la sincronización de empleados.
const catalogs = [
  ['attendance', 'attendance'],
  ['category', 'category'],
  ['day', 'day'],
  ['configYear', 'config-year'],
  ['employeeType', 'employee-type'],
  ['gender', 'gender'],
  ['hour', 'hour'],
  ['incident', 'incident'],
  ['incidentStatus', 'incident-status'],
  ['location', 'location'],
  ['request', 'request'],
  ['requestStatus', 'request-status'],
  ['role', 'roles'],
  ['statusEmployee', 'status-employee'],
  ['secretaria', 'secretaria'],
  ['direccion', 'direccion'],
  ['country', 'country'],
  ['state', 'state'],
  ['municipality', 'municipality'],
  ['identificationType', 'identification-type'],
  ['maritalStatus', 'marital-status'],
  ['occupation', 'occupation'],
  ['profession', 'profession'],
  ['schooling', 'schooling'],
  ['tradeUnion', 'trade-union'],
  ['incidentsRolesPermissions', 'incidents-roles-permissions'],
  ['requestsRolesPermissions', 'requests-roles-permissions', 'allPermissions'],
  ['categoryEmployeeType', 'category-employee-type'],
  ['incidentRules', 'incident-rules'],
  ['holiday', 'holiday'],
  ['incapacityRule', 'incapacity-rule'],
  ['module', 'modules'],
];

type SeedArgs = Record<string, string | boolean | undefined>;

function parseArgs(argv: string[]): SeedArgs {
  const options: SeedArgs = {};
  const booleans = new Set([
    'apply', 'init-catalogs', 'confirm-incidence-numbers', 'import-schedules',
    'allow-unresolved-municipalities',
  ]);
  const values = new Set(['mode', 'file', 'employees', 'admin-user-id', 'direccion', 'location', 'numbers']);
  for (const arg of argv) {
    if (!arg.startsWith('--')) throw new Error(`Argumento no reconocido: ${arg}`);
    const i = arg.indexOf('=');
    const key = arg.slice(2, i === -1 ? undefined : i);
    if (Object.hasOwn(options, key)) throw new Error(`Argumento repetido: ${key}`);
    if (booleans.has(key) && i === -1) options[key] = true;
    else if (values.has(key) && i !== -1 && arg.slice(i + 1)) options[key] = arg.slice(i + 1);
    else throw new Error(`Argumento inválido: ${arg}`);
  }
  for (const k of ['employees', 'admin-user-id']) {
    if (options[k] !== undefined && (!/^\d+$/.test(String(options[k])) || !Number.isSafeInteger(Number(options[k])))) {
      throw new Error(`Valor inválido para --${k}`);
    }
  }
  if (options['admin-user-id'] === '0') throw new Error('El ID del administrador debe ser positivo');
  return options;
}

async function initCatalogs() {
  // Intended for an initial installation, not a live catalog reconciliation.
  if (await prisma.employee.count()) throw new Error('Ya existen empleados. No reinicialices los catálogos con este comando.');
  await prisma.$transaction(async (tx: any) => {
    for (const [model, file, property] of catalogs) {
      const source = require(`./seeds/${file}`);
      const data = property ? source[property] : source;
      if (!Array.isArray(data)) throw new Error(`Catálogo inválido: ${file}`);
      if (data.length) await tx[model].createMany({ data, skipDuplicates: true });
    }
    const roleModules = require('./seeds/roleModules');
    const existing = await tx.roleModule.findMany({ select: { role_id: true, module_id: true } });
    const seen = new Set(existing.map((r: { role_id: number; module_id: number }) => `${r.role_id}:${r.module_id}`));
    const data = [];
    for (const rm of roleModules) {
      const key = `${rm.role_id}:${rm.module_id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      data.push({
        role_id: rm.role_id, module_id: rm.module_id,
        can_view: rm.can_view ?? false, can_create: rm.can_create ?? false,
        can_edit: rm.can_edit ?? false, can_delete: rm.can_delete ?? false,
      });
    }
    if (data.length) await tx.roleModule.createMany({ data, skipDuplicates: true });
  }, { timeout: 120000, maxWait: 10000 });
  console.log('Catálogos inicializados. Verifica el administrador antes de importar empleados.');
}

async function buildMap(
  model: { findMany: () => Promise<Record<string, any>[]> },
  mapKey = 'name',
) {
  const records = await model.findMany();
  const result: Record<string, any> = Object.create(null);
  for (const r of records) {
    if (r[mapKey] == null) continue;
    const key = String(r[mapKey]).trim();
    if (!key) continue;
    if (Object.hasOwn(result, key)) throw new Error(`Clave de catálogo ambigua (${mapKey}): ${key}`);
    result[key] = r;
  }
  return result;
}

async function loadMaps() {
  const specs: Record<string, any> = {
    direccionMap: prisma.direccion,
    professionMap: prisma.profession,
    categoriesMap: prisma.category,
    employeeTypesMap: prisma.employeeType,
    tradeUnionMap: prisma.tradeUnion,
    hourMap: prisma.hour,
    dayMap: prisma.day,
    locationMap: prisma.location,
  };
  const maps = Object.fromEntries(await Promise.all(
    Object.entries(specs).map(async ([key, model]) => [
      key,
      await buildMap(
        model,
        key === 'professionMap' ? 'id' : 'name'
      )
    ])
  ));
  return {
    ...maps,
    municipalityMap: seedEmployeesOptimized.buildMunicipalityMap(
      await prisma.municipality.findMany()
    ),
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const apply = args.apply === true;
  if (args['init-catalogs']) {
    if (!apply || Object.keys(args).some(k => !['apply', 'init-catalogs'].includes(k))) {
      throw new Error('Usa --init-catalogs --apply como operación independiente.');
    }
    await initCatalogs();
    return;
  }

  const mode = args.mode || 'sync';
  if (mode !== 'sync') throw new Error('Solo se admite sync; renumeración deshabilitada');
  if (apply && !args['confirm-incidence-numbers']) throw new Error('Falta --confirm-incidence-numbers (NUM_EMP = Incidencias)');

  const file = args.file ? path.resolve(String(args.file)) : path.join(__dirname, 'seeds', 'employee.json');
  const employees: Record<string, any>[] = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!Array.isArray(employees) || !employees.length || employees.some(e => !e || typeof e !== 'object' || Array.isArray(e))) throw new Error('Plantilla inválida o vacía');
  if (employees.some(e => !Object.hasOwn(e, 'numberEmployee') || (!Object.hasOwn(e, 'newNumberEmployee') && !Object.hasOwn(e, 'payrollNumberEmployee')))) {
    throw new Error('Plantilla requiere numberEmployee (NUM_EMP) y newNumberEmployee o payrollNumberEmployee (NUM_EMP_NUEVO)');
  }
  if (employees.some(e => Object.hasOwn(e,'newNumberEmployee') && Object.hasOwn(e,'payrollNumberEmployee') && String(e.newNumberEmployee ?? '').trim() !== String(e.payrollNumberEmployee ?? '').trim())) {
    throw new Error('Campos de nómina contradictorios');
  }
  for (const e of employees) e.payrollNumberEmployee = String(e.payrollNumberEmployee ?? e.newNumberEmployee ?? '').trim() || null;
  const count = Number(args.employees || 0);
  const normalizeLabel = (value: unknown) => String(value ?? '')
    .trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ').toUpperCase();
  const direccionFilter = args.direccion === undefined ? undefined : normalizeLabel(args.direccion);
  if (direccionFilter !== undefined && !direccionFilter) throw new Error('Dirección vacía');
  const importSchedules = args['import-schedules'] === true;
  const locationFilter = args.location === undefined ? undefined : normalizeLabel(args.location);
  if (locationFilter !== undefined && !locationFilter) throw new Error('Ubicación vacía');
  const jobSchedulesEmployees: Record<string, any>[] =
    importSchedules || locationFilter !== undefined
      ? require('./seeds/job-schedules-employees')
      : [];
  if (!Array.isArray(jobSchedulesEmployees)) throw new Error('Archivo de horarios inválido');

  // La ubicación proviene de Incidencias, no de la adscripción de Nóminas.
  const locationNumbers = new Set<string>();
  if (locationFilter !== undefined) {
    for (const schedule of jobSchedulesEmployees) {
      if (normalizeLabel(schedule.locationDisplayName) !== locationFilter) continue;
      const n = String(schedule.numberEmployee ?? '').trim();
      if (!/^\d{1,20}$/.test(n)) throw new Error('Número de Incidencias inválido en la ubicación solicitada');
      locationNumbers.add(n);
    }
    if (!locationNumbers.size) throw new Error(`No se encontraron horarios para la ubicación: ${args.location}`);
    const employeeNumbers = new Set(employees.map(e => String(e.numberEmployee ?? '').trim()));
    const missingNumbers = Array.from(locationNumbers).filter(n => !employeeNumbers.has(n));
    if (missingNumbers.length) console.warn(`Números de la ubicación ausentes en employee.json (${missingNumbers.length}): ${missingNumbers.join(', ')}`);
  }
  const numberFilter = args.numbers === undefined ? undefined : String(args.numbers).split(',').map(n => n.trim());
  if (numberFilter !== undefined) {
    if (direccionFilter !== undefined || locationFilter !== undefined || count) throw new Error('--numbers no se combina con --direccion, --location ni --employees');
    if (numberFilter.some(n => !/^\d+$/.test(n)) || new Set(numberFilter).size !== numberFilter.length) throw new Error('Lista de números oficiales inválida o duplicada');
    for (const n of numberFilter) {
      if (employees.filter(e => String(e.numberEmployee ?? '').trim() === n).length !== 1) throw new Error(`Número oficial ausente o duplicado en plantilla: ${n}`);
    }
  }
  const numberSet = numberFilter === undefined ? undefined : new Set(numberFilter);
  const selectedEmployees = employees.filter(e =>
    (direccionFilter === undefined || normalizeLabel(e.direccionDisplayName) === direccionFilter) &&
    (locationFilter === undefined || locationNumbers.has(String(e.numberEmployee ?? '').trim())) &&
    (numberSet === undefined || numberSet.has(String(e.numberEmployee ?? '').trim()))
  );
  if (!selectedEmployees.length) throw new Error('No se encontraron empleados para el filtro solicitado');
  if (numberFilter !== undefined) console.log(`Números oficiales seleccionados: ${selectedEmployees.length}`);
  const limitedEmployees = count ? selectedEmployees.slice(0, count) : selectedEmployees;
  const partial = numberFilter !== undefined || direccionFilter !== undefined || locationFilter !== undefined || limitedEmployees.length !== employees.length;
  if (direccionFilter !== undefined) console.log(`Dirección: ${args.direccion} (${selectedEmployees.length} empleados)`);
  if (locationFilter !== undefined) console.log(`Ubicación: ${args.location} (${selectedEmployees.length} empleados en plantilla, ${locationNumbers.size} números distintos en horarios)`);
  // For a pilot, still check identity duplicates across the complete input.
  // The migration function itself only sees the selected slice.
  if (partial) {
    const counts = new Map<string, number>();
    for (const e of employees) for (const key of ['numberEmployee', 'payrollNumberEmployee', 'curp', 'rfc']) {
      const v = String(e[key] ?? '').trim().replace(/\s+/g, ' ').toUpperCase();
      if (v) counts.set(`${key}:${v}`, (counts.get(`${key}:${v}`) || 0) + 1);
    }
    if (limitedEmployees.some(e => ['numberEmployee', 'payrollNumberEmployee', 'curp', 'rfc'].some(key => (counts.get(`${key}:${String(e[key] ?? '').trim().replace(/\s+/g, ' ').toUpperCase()}`) || 0) > 1))) throw new Error('El lote piloto contiene identidades duplicadas en la plantilla completa. Ejecuta la simulación completa.');
  }
  const inputEmployees = limitedEmployees;
  const maps: Record<string, any> = await loadMaps();

  // Diagnóstico de solo lectura: permite comparar el entorno con la prueba directa.
  const databaseInfo = await prisma.$queryRaw`
    SELECT DATABASE() AS databaseName,
           @@hostname AS serverHost,
           @@port AS serverPort
  ` as Array<{ databaseName: string; serverHost: string; serverPort: number | bigint }>;
  console.log('Base de datos:', databaseInfo.map(row => ({
    ...row, serverPort: String(row.serverPort),
  })));
  console.log('Importador:', require.resolve('./seeds/employees.optimized'));
  if (mode === 'sync') {
    const unresolved = inputEmployees.filter(e =>
      seedEmployeesOptimized.resolveMunicipality(e, maps.municipalityMap) == null
    );
    const missing = unresolved.filter(e =>
      String(e.municipalityCode ?? '').trim() ||
      String(e.municipalityDisplayName ?? '').trim()
    );
    console.log('Diagnóstico de municipios:', {
      total: inputEmployees.length,
      resolved: inputEmployees.length - unresolved.length,
      unresolved: unresolved.length,
      unresolvedWithSource: missing.length,
      unresolvedWithoutSource: unresolved.length - missing.length,
    });
    if (missing.length) {
      console.warn(`Municipios informados sin coincidencia inequívoca: ${missing.length}`);
      if (apply && args['allow-unresolved-municipalities'] !== true) throw new Error('Revisa los municipios del lote en el reporte de simulación antes de aplicar.');
    }
  }

  const createdById = Number(args['admin-user-id'] || 1);
  if (apply && mode === 'sync') {
    const admin = await prisma.user.findUnique({ where: { id: createdById }, select: { id: true, role_id: true, active: true } });
    if (!admin || !admin.active || Number(admin.role_id) !== 1) throw new Error('No existe un usuario administrador activo con el ID indicado. Inicialízalo antes.');
  }
  const scheduleMappings = importSchedules ? require('./seeds/schedule-mappings').scheduleMappings : {};
  if (importSchedules) {
    maps.attendanceMap = await buildMap(prisma.attendance, 'id');
    console.log('Horarios: coincidencia directa por NUM_EMP de Incidencias');
    console.log('Verifica la vigencia del archivo de horarios y ubicaciones.');
  }

  // Consultar el esquema real antes de autorizar domicilios con municipio NULL.
  // PrismaClient se carga con require(), por lo que usamos una aserción de tipo.
  const municipalityColumns = await prisma.$queryRaw`
    SELECT IS_NULLABLE AS isNullable
    FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'EmployeeAddress'
      AND COLUMN_NAME = 'municipality_id'
  ` as Array<{ isNullable: string }>;

  const allowNullMunicipality =
    municipalityColumns.length === 1 &&
    municipalityColumns[0].isNullable === 'YES';

  console.log('Municipio admite NULL:', allowNullMunicipality);

  console.log(`${apply ? 'APLICAR' : 'SIMULAR'} ${mode}: ${limitedEmployees.length} de ${employees.length} empleados`);
  const report = await seedEmployeesOptimized({
    prisma,
    employees: inputEmployees,
    maps,
    jobSchedulesEmployees,
    scheduleMappings,
    mode,
    apply,
    confirmIncidenceNumbers:
      args['confirm-incidence-numbers'] === true,
    importSchedules,
    allowUnresolvedMunicipalities:
      args['allow-unresolved-municipalities'] === true,
    allowNullMunicipality,
    createdById,
  });
  if (partial) {
    // An absence in a partial input is not evidence of a missing employee.
    report.absent = [];
    report.partialInput = true;
    if (direccionFilter !== undefined) report.direccionFilter = String(args.direccion);
    if (numberFilter !== undefined) report.numberFilter = numberFilter;
    if (locationFilter !== undefined) {
      report.locationFilter = String(args.location);
      const employeeNumbers = new Set(employees.map(e => String(e.numberEmployee ?? '').trim()));
      report.locationNumbersMissingFromEmployees = Array.from(locationNumbers).filter(n => !employeeNumbers.has(n));
    }
  }
  const reportPath = path.join(__dirname, `report-employees-${mode}-${apply ? 'apply' : 'dry-run'}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  fs.writeFileSync(reportPath, JSON.stringify(report, (_key: string, v: any) => typeof v === 'bigint' ? String(v) : v, 2), { mode: 0o600, flag: 'wx' });
  console.log(`Reporte: ${reportPath}`);
  console.log('Resumen final:', Object.fromEntries(Object.entries(report).filter(([, v]) => Array.isArray(v)).map(([k, v]) => [k, (v as unknown[]).length])));
  if (report.errors?.length) process.exitCode = 1;
}

main().catch(e => {
  console.error('Error during seeding:', e);
  process.exitCode = 1;
}).finally(async () => {
  await prisma.$disconnect();
});

export {};
