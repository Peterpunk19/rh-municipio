'use client';

import React, { useEffect, useMemo, useState } from 'react';
import dynamic from "next/dynamic";
const Chart = dynamic(() => import("react-apexcharts"), { ssr: false });

import { useTheme } from '@mui/material/styles';
import type { Theme } from '@mui/material/styles';
import { Grid2 as Grid, Stack, Typography, Avatar } from '@mui/material';

import DashboardCard from '../../shared/DashboardCard';
import SkeletonYearlyBreakupCard from "../skeleton/YearlyBreakupCard";

function getPaletteColor(theme: Theme, color?: string | null): string {
  const key = color?.split(".")[0];
  if (key && Object.prototype.hasOwnProperty.call(theme.palette, key)) {
    const entry: unknown = theme.palette[key as keyof Theme["palette"]];
    if (entry !== null && typeof entry === "object" &&
      "main" in entry && typeof entry.main === "string") {
      return entry.main;
    }
  }
  return theme.palette.primary.main;
}

interface IncidentStatusItem {
  id: number;
  name: string;
  label: string;
  value: number;
  color?: string | null;
}

interface Props {
  date: string;           // 👈 YYYY-MM-DD
  isLoading?: boolean;
  title?: string;
}

const IncidentsStatusChart = ({ date, isLoading, title }: Props) => {
  const theme = useTheme();
  const [data, setData] = useState<IncidentStatusItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!date) {
      setData([]);
      setError(null);
      setLoading(false);
      return;
    }

    const controller = new AbortController();

    const loadData = async () => {
      setLoading(true);
      setError(null);
      setData([]);

      try {
        const response = await fetch(
          `/api/dashboard/incidents/status?createdAt=${encodeURIComponent(date)}`,
          { signal: controller.signal }
        );

        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }

        const result = await response.json();
        if (controller.signal.aborted) return;

        if (result?.success === false || !Array.isArray(result?.responseObject)) {
          throw new Error('La API no devolvió un arreglo de incidencias válido');
        }

        const items: unknown[] = result.responseObject;
        const validItems = items.every((item): item is IncidentStatusItem => {
          if (typeof item !== 'object' || item === null) return false;
          const row = item as Partial<IncidentStatusItem>;
          return typeof row.id === 'number' &&
            typeof row.name === 'string' &&
            typeof row.label === 'string' &&
            typeof row.value === 'number' && Number.isFinite(row.value) &&
            (row.color == null || typeof row.color === 'string');
        });

        if (!validItems) {
          throw new Error('La API devolvió incidencias con un formato inválido');
        }

        setData(items as IncidentStatusItem[]);
      } catch (err) {
        if (controller.signal.aborted) return;
        console.error('[IncidentsStatusChart]', err);
        setData([]);
        setError('No se pudieron cargar las incidencias.');
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    };

    void loadData();
    return () => controller.abort();
  }, [date]);

  const total = useMemo(
    () => data.reduce((acc, cur) => acc + cur.value, 0),
    [data]
  );

  const series = data.map(d => d.value);
  const labels = data.map(d => d.label);

  const colors = data.map(d => getPaletteColor(theme, d.color));

  const options: any = {
    chart: {
      type: 'donut',
      height: 155,
      fontFamily: "'Plus Jakarta Sans', sans-serif;",
      toolbar: { show: false },
    },
    labels,
    colors,
    plotOptions: {
      pie: {
        donut: {
          size: '75%',
        },
      },
    },
    dataLabels: { enabled: false },
    legend: { show: false },
    tooltip: {
      y: {
        formatter: (val: number) => `${val} incidencias`,
      },
    },
  };

  if (isLoading || loading) {
    return <SkeletonYearlyBreakupCard />;
  }

  if (error) {
    return (
      <DashboardCard title={title ?? 'Estatus de Incidencias'}>
        <Typography variant="body2" color="error">
          {error}
        </Typography>
      </DashboardCard>
    );
  }

  return (
    <DashboardCard title={title ?? 'Estatus de Incidencias'}>
      <Grid container spacing={3}>
        {/* Texto */}
        <Grid size={{ xs: 7 }}>
          <Stack spacing={1}>
            <Typography variant="h3" fontWeight={700}>
              {total}
            </Typography>
            <Typography variant="subtitle2" color="text.secondary">
              Total de incidencias
            </Typography>
          </Stack>

          <Stack spacing={2} mt={4}>
            {data.map(item => (
              <Stack
                key={item.id}
                direction="row"
                spacing={1}
                alignItems="center"
              >
                <Avatar
                  sx={{
                    width: 9,
                    height: 9,
                    bgcolor: getPaletteColor(theme, item.color),
                  }}
                />
                <Typography variant="subtitle2">
                  {item.label}: <strong>{item.value}</strong>
                </Typography>
              </Stack>
            ))}
          </Stack>
        </Grid>

        {/* Donut */}
        <Grid size={{ xs: 5 }}>
          <Chart
            options={options}
            series={series}
            type="donut"
            height={150}
          />
        </Grid>
      </Grid>
    </DashboardCard>
  );
};

export default IncidentsStatusChart;
