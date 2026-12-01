"use client";

import React from "react";
import { Typography, Divider, Paper, Stack } from "@mui/material";
import Box from "@mui/material/Box";
import type { IEmployeeIncidentDetails } from "@/components/types/IEmployeeIncident";
import { formatDate } from "@/utils/formatter";
import type { Theme } from "@mui/material/styles";

function getStatusColor(theme: Theme, color: unknown): string {
  if (typeof color === "string") {
    const key = color.split(".")[0];
    if (Object.prototype.hasOwnProperty.call(theme.palette, key)) {
      const entry: unknown = theme.palette[key as keyof Theme["palette"]];
      if (entry !== null && typeof entry === "object" &&
        "main" in entry && typeof entry.main === "string") {
        return entry.main;
      }
    }
  }
  return theme.palette.grey[500];
}

type Props = {
  data: IEmployeeIncidentDetails;
};

const IncidentStatusHistory: React.FC<Props> = ({ data }) => {
  const { employee_incidents_status } = data;

  return (
    <Paper variant="outlined">
      <Box p={3}>
        {/* Header */}
        <Typography variant="subtitle1" fontWeight={600} mb={0.5}>
          HISTORIAL DE ESTATUS
        </Typography>
        <Divider sx={{ mb: 2 }} />

        {/* Timeline */}
        <Box sx={{ position: "relative"}}>
          <Stack spacing={2}>
            {employee_incidents_status.map((row: any) => {
              const fullName = `${row.created_by.name} ${row.created_by.paternal_last_name} ${row.created_by.maternal_last_name}`;

              return (
                <Box key={row.id} display="flex" alignItems="flex-start" gap={1}>
                  {/* Punto */}
                  <Box
                    sx={{
                      mt: "6px",
                      minWidth: 12,
                      height: 12,
                      borderRadius: "50%",
                      backgroundColor: (theme) =>
                        getStatusColor(theme, row.incident_status.btn_color),
                      zIndex: 1,
                    }}
                  />

                  {/* Contenido */}
                  <Box>
                    <Typography variant="subtitle2" fontWeight={600}>
                      {row.incident_status.display_name}
                    </Typography>

                    <Typography variant="body2" color="text.secondary">
                      {`Incidencia ${row.incident_status.display_name} por ${fullName}`}
                    </Typography>

                    <Typography variant="caption" color="text.secondary">
                      {formatDate(row.created_at, "dd/MM/yyyy HH:mm")}
                    </Typography>
                  </Box>
                </Box>
              );
            })}
          </Stack>
        </Box>
      </Box>
    </Paper>
  );
};

export default IncidentStatusHistory;
