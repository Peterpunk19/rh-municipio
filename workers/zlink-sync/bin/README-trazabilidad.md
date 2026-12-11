# RH-Municipio — trazabilidad de eventos Zlink

## Instalación

Detener el piloto y el procesador en modo escritura. El sincronizador puede seguir activo una vez que la migración esté aplicada. Confirmar `npx prisma migrate status`, `npx prisma validate` y `npx prisma generate` en el proyecto. Copiar los tres `.mjs` (sin `.test`) a `workers/zlink-sync/bin/`. Las pruebas adjuntas importan los scripts desde su mismo directorio; ejecutar allí `node --test *.test.mjs` antes de instalarlos, o conservar esa estructura en un directorio de pruebas aparte. No se requiere reset. Usar solo en la base local de pruebas.

## Reconciliar eventos anteriores

```bash
node workers/zlink-sync/bin/zlink-attendance-reconcile.mjs --from=2026-12-09 --to=2026-12-09 --employee=103513
```

Revisar el reporte JSON. Si coincide con lo esperado, repetir con `--apply`. Luego ampliar el rango, primero sin escritura:

```bash
node workers/zlink-sync/bin/zlink-attendance-reconcile.mjs --from=2026-12-01 --to=2026-12-09
```

La reconciliación exige fechas explícitas, admite `--employee=NUM`, `--apply` y `--help`. El resumen `linked` indica vínculos propuestos en simulación y guardados en escritura. Solo considera eventos PROCESSED o DUPLICATE sin vínculo ni metadatos previos, de la compañía configurada y fuente Zlink. Comprueba empleado y coincidencia UTC exacta y única para PROCESSED; para DUPLICATE exige ancla PROCESSED confirmada, mismo checador y dirección, y separación de hasta dos minutos. Un duplicado de entrada anterior al ancla queda en revisión. Los casos dudosos permanecen intactos. No reclasifica PENDING, no crea ni altera asistencias, no crea incidencias. `processedAt` histórico permanece NULL porque no se conoce la fecha de procesamiento original. El motivo registra que el vínculo es reconstruido. Una coincidencia histórica es evidencia de correspondencia, no prueba absoluta de procedencia; revisar antes de aplicar. No cruza días para buscar anclas de duplicados.

Los tres scripts comparten `workers/zlink-sync/.data/attendance-batch.lock`. No ejecutar varios escritores a la vez. El procesador incremental y el reconciliador utilizan transacciones Serializable; el piloto conserva el endpoint y verificación posterior. Los tres son para ambiente local, no despliegue productivo. Las pruebas Node usan mocks, no MySQL real.

## Verificar

```sql
SELECT id, employee_code, punch_time_local, processing_status,
       employee_attendance_id, processed_at, processing_reason
FROM ZlinkEvent
WHERE employee_code = '103513'
  AND punch_time_local >= '2026-12-09'
  AND punch_time_local < '2026-12-10'
ORDER BY punch_time_local;
```
