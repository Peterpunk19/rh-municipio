'use client';

import { useEffect, useMemo, useState } from 'react';
import dynamic from "next/dynamic";
const Chart = dynamic(() => import("react-apexcharts"), { ssr: false });

import { useTheme } from '@mui/material/styles';
import type { Theme } from '@mui/material/styles';
import {
  Grid,
  Stack,
  Typography,
  Avatar,
  Box,
  Alert
} from '@mui/material';

import { IconAlertTriangle } from '@tabler/icons-react';
import DashboardCard from '../../shared/DashboardCard';
import SkeletonRevenueUpdatesTwoCard from '../skeleton/RevenueUpdatesTwoCard';

interface IncidentByType {
  id: number;
  name: string;
  label: string;
  value: number;
  color?: string | null;
}

function isChartItem(item: unknown): item is IncidentByType {
  if (typeof item !== 'object' || item === null) return false;

  const row = item as Record<string, unknown>;
  return (
    typeof row.id === 'number' && Number.isFinite(row.id) &&
    typeof row.name === 'string' &&
    typeof row.label === 'string' &&
    typeof row.value === 'number' && Number.isFinite(row.value) &&
    (row.color == null || typeof row.color === 'string')
  );
}

interface Props {
  date: string;
  isLoading?: boolean;
  title?: string;
}

// Conserva el color principal de la familia de la paleta, incluso si es personalizada.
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

const IncidentsByTypeChart = ({ date, isLoading, title }: Props) => {
  const theme = useTheme();
  const [data, setData] = useState<IncidentByType[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setError(null);
    setData([]);

    if (!date) {
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    const endpoint = `/api/dashboard/incidents?createdAt=${encodeURIComponent(date)}`;

    const loadData = async () => {
      setLoading(true);

      try {
        const response = await fetch(endpoint, {
          signal: controller.signal,
          headers: { Accept: 'application/json' },
        });

        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }

        const contentType = response.headers.get('content-type') ?? '';
        if (!contentType.toLowerCase().includes('application/json') &&
            !contentType.toLowerCase().includes('+json')) {
          throw new Error(`Respuesta no JSON: ${contentType || 'sin Content-Type'}`);
        }

        const result = await response.json();
        const items: unknown = result?.responseObject;

        if (result?.success === false || !Array.isArray(items) || !items.every(isChartItem)) {
          const receivedType = Array.isArray(items) ? 'array con elementos inválidos o respuesta de error' :
            items === null ? 'null' : typeof items;
          throw new Error(`Respuesta inválida: responseObject (${receivedType})`);
        }

        if (!controller.signal.aborted) {
          setData(items);
        }
      } catch (cause) {
        if (controller.signal.aborted) return;

        console.error('[IncidentsByTypeChart]', endpoint, cause);
        setData([]);
        setError('No se pudieron cargar las incidencias. Intenta nuevamente.');
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    };

    void loadData();
    return () => controller.abort();
  }, [date]);

  const total = useMemo(
    () => data.reduce((acc, cur) => acc + cur.value, 0),
    [data]
  );

  const chartOptions: any = {
    chart: {
      type: 'bar',
      height: 360,
      toolbar: { show: false },
      fontFamily: "'Plus Jakarta Sans', sans-serif;",
    },
    plotOptions: {
      bar: {
        columnWidth: '40%',
        borderRadius: 6,
      },
    },
    dataLabels: { enabled: false },
    xaxis: {
      categories: data.map(d => d.label),
      labels: {
        style: { fontSize: '12px' },
      },
    },
    yaxis: {
      title: {
        text: 'Total de incidencias',
      },
    },
    colors: data.map(d => getPaletteColor(theme, d.color)),
    tooltip: {
      y: {
        formatter: (val: number) => `${val} incidencias`,
      },
    },
  };

  const series = [
    {
      name: 'Incidencias',
      data: data.map(d => d.value),
    },
  ];

  if (isLoading || loading) {
    return <SkeletonRevenueUpdatesTwoCard />;
  }

  if (error) {
    return (
      <DashboardCard title={title ?? 'Incidencias por tipo'}>
        <Alert severity="error">{error}</Alert>
      </DashboardCard>
    );
  }

  return (
    <DashboardCard
      title={title ?? 'Incidencias por tipo'}
    >
      <Grid container spacing={3}>
        {/* 📊 Gráfica */}
        <Grid item xs={12} md={8}>
          <Chart
            options={chartOptions}
            series={series}
            type="bar"
            height={360}
          />
        </Grid>

        {/* 📌 Panel derecho */}
        <Grid item xs={12} md={4}>
          <Stack spacing={3} mt={3}>
            <Stack direction="row" spacing={2} alignItems="center">
              <Box
                width={40}
                height={40}
                bgcolor="primary.light"
                display="flex"
                alignItems="center"
                justifyContent="center"
              >
                <IconAlertTriangle />
              </Box>
              <Box>
                <Typography variant="h3" fontWeight={700}>
                  {total}
                </Typography>
                <Typography variant="subtitle2" color="text.secondary">
                  Total de incidencias
                </Typography>
              </Box>
            </Stack>

            <Stack spacing={2}>
              {data.map(item => (
                <Stack key={item.id} direction="row" spacing={2} alignItems="center">
                  <Avatar
                    sx={{
                      width: 9,
                      height: 9,
                      bgcolor: getPaletteColor(theme, item.color),
                    }}
                  />
                  <Typography variant="body2">
                    {item.label}: <strong>{item.value}</strong>
                  </Typography>
                </Stack>
              ))}
            </Stack>
          </Stack>
        </Grid>
      </Grid>
    </DashboardCard>
  );
};

export default IncidentsByTypeChart;
