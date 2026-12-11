# Procesamiento de asistencias Zlink — piloto

Ejecutar desde la raíz de RH-Municipio. Reemplazar `workers/zlink-sync/bin/zlink-attendance-pilot.mjs` por el script actualizado. No se requiere migración ni reset. El sincronizador `npm run zlink:daemon` es independiente.

## Opciones

| Argumento | Descripción |
|---|---|
| `NUM_EMPLEADO YYYY-MM-DD` | Sintaxis original para consultar un empleado y un día. |
| `--employee=NUM` | Número de Incidencias/Zlink (`Employee.number_employee`), no el número de Nóminas. |
| `--from=YYYY-MM-DD` | Fecha local inicial inclusiva. |
| `--to=YYYY-MM-DD` | Fecha local final inclusiva. |
| `--entry-id=ID` | ID local (`ZlinkEvent.id`) de entrada. |
| `--exit-id=ID` | ID local (`ZlinkEvent.id`) de salida. |
| `--location-id=ID` | Ubicación activa asignada al empleado (`Location.id`, no `EmployeeLocation.id`). |
| `--terminal-sn=SERIE` | Descubre grupos con pendientes del checador; los dos eventos seleccionados deben ser de ese checador. Evalúa todos los eventos del empleado/día para detectar conflictos. |
| `--port=3001` | Puerto de Next.js, por defecto 3001. |
| `--apply` | Escribe en BD. Sin esta opción solo simula y genera reportes. |
| `--watch` | Repite ciclos con una espera de 60 segundos entre ellos. |
| `--help`, `-h` | Muestra ayuda sin conectar a MySQL ni leer `.env`. |

Los filtros se intersectan. No mezclar sintaxis posicional con `--employee`, `--from` o `--to`. La selección manual requiere ambos IDs distintos y un solo empleado/día; no admite `--watch`. `--watch` no se combina con `--to`. Todos los modos de escritura comparten el lock del piloto.

## Ejemplos

### Ayuda y procesamiento masivo

```bash
node workers/zlink-sync/bin/zlink-attendance-pilot.mjs --help
node workers/zlink-sync/bin/zlink-attendance-pilot.mjs
node workers/zlink-sync/bin/zlink-attendance-pilot.mjs --port=3001 --apply
node workers/zlink-sync/bin/zlink-attendance-pilot.mjs --from=2026-12-02 --to=2026-12-08
node workers/zlink-sync/bin/zlink-attendance-pilot.mjs --from=2026-12-02 --to=2026-12-08 --apply
node workers/zlink-sync/bin/zlink-attendance-pilot.mjs --from=2026-12-09 --watch
node workers/zlink-sync/bin/zlink-attendance-pilot.mjs --from=2026-12-09 --apply --watch
```

### Empleado y fecha

```bash
node workers/zlink-sync/bin/zlink-attendance-pilot.mjs 107991 2026-12-03 --port=3001
node workers/zlink-sync/bin/zlink-attendance-pilot.mjs 107991 2026-12-03 --port=3001 --apply
node workers/zlink-sync/bin/zlink-attendance-pilot.mjs --employee=57810 --from=2026-12-02 --to=2026-12-08
node workers/zlink-sync/bin/zlink-attendance-pilot.mjs --employee=57810 --from=2026-12-09 --apply --watch
```

### Selección manual (IDs ilustrativos)

Consultar los IDs actuales antes de ejecutar. Los resets pueden haberlos cambiado.

```sql
SELECT id, event_id, employee_code, terminal_sn, terminal_alias,
       punch_time_local, punch_time_utc, processing_status, resolved_is_entry
FROM ZlinkEvent
WHERE employee_code = '57810'
  AND punch_time_local >= '2026-12-07 00:00:00'
  AND punch_time_local < '2026-12-08 00:00:00'
ORDER BY punch_time_local, id;
```

```bash
node workers/zlink-sync/bin/zlink-attendance-pilot.mjs 57810 2026-12-07 \
  --entry-id=1351 --exit-id=1294 --port=3001
```

Después de verificar el reporte y sustituir los IDs ilustrativos por los reales, añadir `--apply` al mismo comando. También se admite `--employee=57810 --from=2026-12-07 --to=2026-12-07` en lugar de los argumentos posicionales.

### Ubicación y checador

```bash
node workers/zlink-sync/bin/zlink-attendance-pilot.mjs --location-id=81
node workers/zlink-sync/bin/zlink-attendance-pilot.mjs --terminal-sn=VDE2252001401
node workers/zlink-sync/bin/zlink-attendance-pilot.mjs \
  --location-id=81 --terminal-sn=VDE2252001401 \
  --from=2026-12-02 --to=2026-12-08
```

Agregar `--apply` para aplicar después de revisar el resultado. El filtro por ubicación representa la ubicación asignada actualmente, no la ubicación histórica o física del checador.

## Restricciones conservadas

Empleado activo, una adscripción, ubicación y modalidad activas y únicas; solo `digital_clock`; un horario fijo diurno con ventanas que no crucen medianoche ni se superpongan. Entrada desde 60 min antes hasta 90 min después, salida desde 30 min antes hasta 60 min después. En escritura, la entrada no puede superar los 15 min de retardo. Se espera el cierre de la ventana de salida más 5 min. Los candidatos deben estar `PENDING`, tener zona UTC-06 consistente y orden cronológico correcto. La selección manual resuelve ambigüedad pero no desactiva estas reglas. No se sobrescriben asistencias existentes ni se reenvían jornadas con eventos ya procesados. Los eventos no elegidos no se modifican. Mercado San Juan conserva LISTA DE ASISTENCIA y queda excluido de escritura automática.

La selección automática conserva la primera entrada y la última salida si los candidatos de cada ventana están separados por no más de dos minutos. Los demás quedan pendientes, incluidos los posibles duplicados. No se generan todavía entradas independientes, turnos nocturnos ni retardos superiores a 15 minutos.

## Reportes

`workers/zlink-sync/.data/attendance-batch-dry-run-*.json` o `attendance-batch-apply-*.json`. El reporte incluye filtros, resumen y resultados por empleado/día. Cuando se llega a la clasificación, incluye IDs locales, IDs Zlink, checador, hora y estado de cada evento, aun cuando el grupo requiera revisión. Para un empleado/día explícito muestra también una tabla en la terminal y devuelve código 1 si requiere revisión. En consultas filtradas, `pending` cuenta solo los pendientes que coinciden con los filtros iniciales, pero la clasificación analiza la jornada completa.

## Configuración y seguridad

El `.env` principal requiere `DATABASE_URL`, `ATTENDANCE_IMPORT_TOKEN` (64 caracteres hexadecimales) y `ATTENDANCE_IMPORT_USER_ID` válido para aplicar; el `.env` del worker requiere `DATABASE_URL` y `ZLINK_COMPANY_ID`. Ambos deben apuntar a la misma BD MySQL local; no se admite puerto 3309. Next.js debe estar disponible para aplicar. Se verifica el resultado de la API y la asistencia persistida antes de cambiar el estado de los eventos seleccionados. No ejecutar otros importadores simultáneamente. El lock local no protege contra todos los escritores externos; la API y el cambio de estado no son una única transacción. Si hay una escritura no confirmada, revisar BD antes de reintentar.

## Pruebas

Colocar `zlink-attendance-pilot.test.mjs` junto a `zlink-attendance-pilot.mjs` o extraer ambos archivos a un directorio temporal. Ejecutar:

```bash
node --check workers/zlink-sync/bin/zlink-attendance-pilot.mjs
node --test workers/zlink-sync/bin/zlink-attendance-pilot.test.mjs
```

Las pruebas utilizan datos simulados y dobles de Prisma y de la API; no modifican MySQL ni prueban el proyecto Next.js real.

## Trazabilidad

Requiere la migración aplicada y Prisma Client regenerado. Tras verificar la respuesta HTTP y la asistencia, los eventos seleccionados guardan su vínculo, fecha de procesamiento y motivo. El endpoint y la actualización posterior de eventos siguen siendo operaciones separadas; una escritura incierta requiere revisión. Los duplicados propuestos continúan PENDING.
