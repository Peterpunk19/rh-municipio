# Procesador incremental Zlink — fase 3 local: retardos y trazabilidad

`zlink-attendance-processor.mjs` es independiente del sincronizador y del piloto por lotes. Registra una entrada válida sin esperar a la salida; al llegar una salida inequívoca completa la misma asistencia. Guarda UTC y trabaja con horarios de Tuxtla UTC-06:00. La latencia depende de Zlink, el sincronizador y el intervalo del procesador (30 segundos entre ciclos por defecto).

## Instalación y prueba

Copiar `workers/zlink-sync/bin/zlink-attendance-processor.mjs` al proyecto y el archivo de pruebas a `workers/zlink-sync/test/`. Desde la raíz:

```bash
node --test workers/zlink-sync/test/zlink-attendance-processor.test.mjs
node workers/zlink-sync/bin/zlink-attendance-processor.mjs --help
node workers/zlink-sync/bin/zlink-attendance-processor.mjs --from=2026-12-09 --to=2026-12-09
```

Probar un empleado antes de habilitar toda la ubicación:

```bash
node workers/zlink-sync/bin/zlink-attendance-processor.mjs --employee=103513 --from=2026-12-09 --to=2026-12-09
node workers/zlink-sync/bin/zlink-attendance-processor.mjs --employee=103513 --from=2026-12-09 --to=2026-12-09 --apply
```

Procesamiento continuo (tras validar las pruebas):

```bash
npm run zlink:daemon
# En otra terminal:
node workers/zlink-sync/bin/zlink-attendance-processor.mjs --from=2026-12-09 --apply --watch
```

No ejecutar simultáneamente el piloto u otro importador de asistencias. El piloto y el procesador comparten `workers/zlink-sync/.data/attendance-batch.lock`. No eliminar el lock sin comprobar que ambos procesos están detenidos. Ctrl+C detiene el proceso entre grupos/ciclos. No es necesario resetear ni modificar Prisma.

## Opciones

| Opción | Descripción |
|---|---|
| `--from=YYYY-MM-DD` | Inicio inclusivo en hora local, obligatorio al escribir. |
| `--to=YYYY-MM-DD` | Fin inclusivo. Incompatible con `--watch`. |
| `--employee=NUM` | Número de Incidencias / Zlink. |
| `--location-id=ID` | Ubicación activa asignada al empleado, no terminal física. |
| `--terminal-sn=SERIE` | Filtra terminal; la evaluación conserva otros marcajes del día para detectar conflictos. |
| `--interval=30` | Segundos de espera entre ciclos (5–3600). |
| `--apply` | Guarda cambios. Sin él, solo simulación. |
| `--watch` | Repite el ciclo. |
| `--help`, `-h` | Ayuda sin conectarse. |

Sin fechas, la simulación comienza el día local del inicio de la ejecución. El procesador nuevo usa Prisma directamente y no acepta `--port`, `--entry-id` ni `--exit-id`. Para selección manual conservar el piloto.

## Reglas y alcance

- Reloj digital, jornada fija diurna sin ventanas cruzadas o superpuestas, asignaciones activas únicas. No cambia empleados de lista de asistencia.
- Ventana entrada −60/+90 minutos; admite entradas inequívocas en esa ventana, con retardos calculados en minutos completos. Salida −30/+60 minutos. No espera a cerrar las ventanas.
- Selecciona el primer candidato inequívoco disponible. Si ya hay varios candidatos separados más de dos minutos o de distintos checadores en una ventana, requiere revisión. Los siguientes marcajes cercanos (mismo checador, hasta dos minutos) pueden marcarse DUPLICATE tras verificar el evento ancla. Un marcaje de entrada anterior recibido tarde se deja para revisión. Una salida ya registrada nunca se mueve al último marcaje.
- No crea salidas aisladas. Solo completa una entrada confirmada por un evento PROCESSED de la misma compañía con hora exacta. Asistencias manuales o con relaciones diferentes no se adoptan automáticamente.
- Escritura directa de asistencia y estados de eventos dentro de una transacción Serializable por empleado/día, con actualizaciones condicionales. No invoca el endpoint ni el servicio de incidencias. Replica únicamente las reglas actuales de retardo normal y mayor y los registros que crea el servicio de incidencias. Las reglas de festivos, permisos, horarios históricos, turnos nocturnos e intercalados requieren validación e implementación adicional. No usar para nómina o producción todavía.
- Los casos fuera del alcance permanecen PENDING y aparecen en el reporte. No se generan faltas, no se modifican asistencias cerradas y no se eliminan eventos. Los eventos nuevos procesados y duplicados confirmados guardan su relación con la asistencia, motivo y fecha de procesamiento.
- Utiliza las asignaciones activas actuales, no reconstruye historial. Elegir `--from` con cuidado.
- Las variables DATABASE_URL de `.env` y `workers/zlink-sync/.env` deben apuntar a la misma BD MySQL local, nunca al túnel 3309. Configurar ZLINK_COMPANY_ID en worker y ATTENDANCE_IMPORT_USER_ID en raíz con usuario admin activo que no requiera cambio de contraseña. No necesita token HTTP para este acceso directo a BD.
- Reportes `workers/zlink-sync/.data/attendance-processor-{dry-run,apply}-*.json`. READY significa acciones propuestas; APPLIED, acciones realizadas; REVIEW, caso pendiente; ERROR, ejecución detenida por error inesperado de transacción. Consultar los detalles de `review`, incluso en grupos APPLIED con eventos adicionales.

## Scripts opcionales

```json
"zlink:process:dry-run": "node workers/zlink-sync/bin/zlink-attendance-processor.mjs",
"zlink:process:once": "node workers/zlink-sync/bin/zlink-attendance-processor.mjs --apply",
"zlink:process:daemon": "node workers/zlink-sync/bin/zlink-attendance-processor.mjs --apply --watch"
```

Ejemplo: `npm run zlink:process:daemon -- --from=2026-12-09`.

## Validación

46 pruebas locales del planificador y de operaciones Prisma simuladas. No se ha ejecutado contra MySQL real ni probado concurrencia real; la transacción se debe validar en la BD de pruebas antes de ampliar el alcance.

## Fase 2: retardos

- Tolerancia de 0 a 15 minutos completos (15:59 inclusive); RETARDO de 16 a 30; RETARDO MAYOR desde 31. Sigue vigente la ventana de entrada hasta +90 minutos exactos. La entrada se guarda con su hora real UTC, sin esperar la salida.
- Catálogos verificados por nombre e ID: retardo=12, retardo_mayor=15, creada=1. Si difieren o están inactivos, se deja el caso en REVIEW.
- Se crea la incidencia con fecha de encabezado a medianoche UTC del día local, fecha de detalle igual al marcaje UTC, valor 1 y porcentaje 100, siguiendo el servicio existente. No se aprueba la incidencia ni se aplica directamente un descuento. Se crea el historial de estado y el vínculo con la asistencia.
- La asistencia usa el usuario importador como creador; la incidencia y su historial usan el ID interno del empleado afectado, siguiendo AttendanceValidator. Esto no implica que el empleado haya creado la incidencia manualmente. Revisar esta convención de auditoría antes de producción.
- Se utiliza el folio numérico de seis dígitos existente; una colisión o error de escritura revierte la transacción. No se cambian folios anteriores. Un folio inválido o agotado requiere revisión.
- Se vincula una incidencia previa solo si es del mismo tipo, está activa en estado creada/validada/aprobada, coincide exactamente con la fecha y checada, y no está vinculada a otra asistencia. Otros casos, incluso retardos cancelados/rechazados o permisos activos, requieren revisión manual. No resuelve excepciones de permisos todavía; puede dejar en espera la entrada tardía. Las entradas sin retardo mantienen las reglas de fase 1, sin una nueva evaluación de permisos o festivos.
- No se modifican incidencias de asistencias previamente guardadas. La salida posterior completa la asistencia existente sin crear otro retardo.

### Pruebas de los casos reales del 9 de diciembre

```bash
node workers/zlink-sync/bin/zlink-attendance-processor.mjs --employee=59756 --from=2026-12-09 --to=2026-12-09
node workers/zlink-sync/bin/zlink-attendance-processor.mjs --employee=103513 --from=2026-12-09 --to=2026-12-09
node workers/zlink-sync/bin/zlink-attendance-processor.mjs --employee=62215 --from=2026-12-09 --to=2026-12-09
```

Se esperan 15 minutos sin incidencia, 21 minutos RETARDO y 23 minutos RETARDO, respectivamente, si no hay conflictos ni nuevos marcajes ambiguos. El reporte incluye `lateness` e `incident` (CREATE o LINK_EXISTING). Agregar `--apply` solo después de comprobar la simulación. No ejecutar en paralelo con otra instancia en escritura. No se requiere migración. No probado con MySQL real, ni con folios concurrentes; probar antes de producción.

## Fase 3: trazabilidad

Requiere la migración aplicada y `npx prisma generate`. Las escrituras nuevas guardan `employeeAttendanceId`, `processedAt` y `processingReason` en la misma transacción. Para registros antiguos, ejecutar el reconciliador descrito en README-trazabilidad.md.
