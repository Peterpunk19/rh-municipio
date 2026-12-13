-- RH-Municipio: complemento de catálogos, sin cambios de estructura.
-- Los IDs deben coincidir con los seeds adjuntos. No sobrescribe filas existentes.
-- Revisar previamente los IDs propuestos y ConfigYear.id=1.
START TRANSACTION;

INSERT INTO `Profession` (`id`, `name`, `display_name`, `active`)
SELECT src.id, src.name, src.display_name, src.active
FROM (
  SELECT 588 AS `id`, 'maestro_en_gestion_integral_de_riesgos_y_proteccio' AS `name`, 'MAESTRO EN GESTION INTEGRAL DE RIESGOS Y PROTECCIO' AS `display_name`, 1 AS `active`
  UNION ALL
  SELECT 589, 'ing_en_energia', 'ING EN ENERGIA', 1
  UNION ALL
  SELECT 591, 'lic._en_ginecologia_y_obstetricia', 'LIC. EN GINECOLOGIA Y OBSTETRICIA', 1
  UNION ALL
  SELECT 594, 'tecnico_en_atencion_medica_prehospitalaria', 'TECNICO EN ATENCION MEDICA PREHOSPITALARIA', 1
  UNION ALL
  SELECT 595, 'lic._en_cirujano_odontologo', 'LIC. EN CIRUJANO ODONTOLOGO', 1
  UNION ALL
  SELECT 596, 'lic._en_medicina_veterinaria_y_zootecnia', 'LIC. EN MEDICINA VETERINARIA Y ZOOTECNIA', 1
  UNION ALL
  SELECT 597, 'lic._en_urgencias_medicas_prehospitalaria', 'LIC. EN URGENCIAS MEDICAS PREHOSPITALARIA', 1
  UNION ALL
  SELECT 598, 'ing._en_animacion_y_efectos_visuales', 'ING. EN ANIMACION Y EFECTOS VISUALES', 1
  UNION ALL
  SELECT 599, 'ing._en_desarrollo_de_software_y_tecnologias_de_so', 'ING. EN DESARROLLO DE SOFTWARE Y TECNOLOGIAS DE SO', 1
  UNION ALL
  SELECT 608, 'maestria_en_gestion_gubernamental_y_politicas_publ', 'MAESTRIA EN GESTION GUBERNAMENTAL Y POLITICAS PUBL', 1
  UNION ALL
  SELECT 609, 'lic._ingenieria_en_sistemas_computacionales', 'LIC. INGENIERIA EN SISTEMAS COMPUTACIONALES', 1
  UNION ALL
  SELECT 610, 'lic._en_estrategia_y_transformacion_de_negocios', 'LIC. EN ESTRATEGIA Y TRANSFORMACION DE NEGOCIOS', 1
  UNION ALL
  SELECT 611, 'ing._en_tecnologias_de_manufactura', 'ING. EN TECNOLOGIAS DE MANUFACTURA', 1
  UNION ALL
  SELECT 612, 'lic._en_abogado_notario_y_actuario', 'LIC. EN ABOGADO NOTARIO Y ACTUARIO', 1
  UNION ALL
  SELECT 614, 'ing._petrolera', 'ING. PETROLERA', 1
  UNION ALL
  SELECT 615, 'lic._en_artes_escenicas_y_ciencias_contemporanea', 'LIC. EN ARTES ESCENICAS Y CIENCIAS CONTEMPORANEA', 1
  UNION ALL
  SELECT 616, 'lic._en_ingenieria_civil', 'LIC. EN INGENIERIA CIVIL', 1
  UNION ALL
  SELECT 617, 'tecnico_en_soporte_y_mantenimiento_de_equipo_de_co', 'TECNICO EN SOPORTE Y MANTENIMIENTO DE EQUIPO DE CO', 1
  UNION ALL
  SELECT 618, 'lic._en_derecho_burocratico', 'LIC. EN DERECHO BUROCRATICO', 1
  UNION ALL
  SELECT 619, 'construccion_urbana', 'CONSTRUCCION URBANA', 1
) AS src
WHERE NOT EXISTS (
  SELECT 1 FROM `Profession` AS current_row
  WHERE current_row.id = src.id
    AND BINARY current_row.name = BINARY src.name
    AND BINARY current_row.display_name = BINARY src.display_name
    AND current_row.active = src.active
);

INSERT INTO `Category` (`id`, `name`, `display_name`, `active`)
SELECT src.id, src.name, src.display_name, src.active
FROM (
  SELECT 292 AS `id`, 'honorarios' AS `name`, 'HONORARIOS' AS `display_name`, 1 AS `active`
  UNION ALL
  SELECT 293, 'tecnico_de_mantto_a', 'TECNICO DE MANTTO. A', 1
  UNION ALL
  SELECT 294, 'tecnico_de_mantto_b', 'TECNICO DE MANTTO. B', 1
  UNION ALL
  SELECT 295, 'oficial_especializado', 'OFICIAL ESPECIALIZADO', 1
  UNION ALL
  SELECT 296, 'oficial_especializado_a-1', 'OFICIAL ESPECIALIZADO A-1', 1
  UNION ALL
  SELECT 297, 'oficial_especializado_b-1', 'OFICIAL ESPECIALIZADO B-1', 1
  UNION ALL
  SELECT 298, 'oficial_especializado_e-1', 'OFICIAL ESPECIALIZADO E-1', 1
  UNION ALL
  SELECT 299, 'tecnico_administrativo_a-1', 'TECNICO ADMINISTRATIVO A-1', 1
  UNION ALL
  SELECT 300, 'tecnico_administrativo_d-1', 'TECNICO ADMINISTRATIVO D-1', 1
  UNION ALL
  SELECT 301, 'mando_operativo', 'MANDO OPERATIVO', 1
  UNION ALL
  SELECT 302, 'auxiliar_administrativo_c-1', 'AUXILIAR ADMINISTRATIVO C-1', 1
  UNION ALL
  SELECT 303, 'analista_b-l', 'ANALISTA B-L', 1
  UNION ALL
  SELECT 304, 'enfermera', 'ENFERMERA', 1
) AS src
WHERE NOT EXISTS (
  SELECT 1 FROM `Category` AS current_row
  WHERE current_row.id = src.id
    AND BINARY current_row.name = BINARY src.name
    AND BINARY current_row.display_name = BINARY src.display_name
    AND current_row.active = src.active
);

-- Reproduce la convención actual del seed category-employee-type.js:
-- todas las combinaciones de las NUEVAS categorías con los tipos de contrato,
-- salario inicial 0 (no es un salario real), config_year_id=1.
-- Si la instalación está vacía y todavía no hay catálogos base,
-- no se crean relaciones; el seed original las creará posteriormente.
INSERT INTO `CategoryEmployeeType`
  (`category_id`, `employee_type_id`, `salary`, `config_year_id`, `active`, `created_at`, `updated_at`)
SELECT c.id, et.id, 0, cy.id, 1, CURRENT_TIMESTAMP(3), CURRENT_TIMESTAMP(3)
FROM `Category` c
CROSS JOIN `EmployeeType` et
JOIN `ConfigYear` cy ON cy.id = 1
WHERE c.id IN (292, 293, 294, 295, 296, 297, 298, 299, 300, 301, 302, 303, 304)
AND NOT EXISTS (
  SELECT 1 FROM `CategoryEmployeeType` rel
  WHERE rel.category_id = c.id
    AND rel.employee_type_id = et.id
    AND rel.config_year_id = cy.id
);

COMMIT;
