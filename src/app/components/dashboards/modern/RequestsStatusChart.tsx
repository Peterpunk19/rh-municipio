'use client';

import React, { useEffect, useMemo, useState } from 'react';
import dynamic from "next/dynamic";
const Chart = dynamic(() => import("react-apexcharts"), { ssr: false });

import { useTheme, type Theme } from '@mui/material/styles';
import { Grid2 as Grid, Stack, Typography, Avatar, Box } from '@mui/material';
import { IconChecklist } from '@tabler/icons-react';

import DashboardCard from '../../shared/DashboardCard';
import SkeletonYearlyBreakupCard from "../skeleton/YearlyBreakupCard";

interface RequestStatusItem {
  id: number;
  name: string;
  label: string;
  value: number;
  color: string;
}

interface Props {
  date: string;           // 👈 YYYY-MM-DD
  isLoading?: boolean;
  title?: string;
}

function getPaletteColor(theme: Theme, color?: string | null): string {
  const key = color?.split(".")[0];
  if (key && Object.prototype.hasOwnProperty.call(theme.palette, key)) {
    const entry: unknown = theme.palette[key as keyof Theme["palette"]];
    if (entry !== null && typeof entry === "object" && "main" in entry && typeof entry.main === "string") {
      return entry.main;
    }
  }
  return theme.palette.primary.main;
}

const RequestsStatusChart = ({ date, isLoading, title }: Props) => {
  const theme = useTheme();
  const [data, setData] = useState<RequestStatusItem[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!date) {
      setData([]);
      setLoading(false);
      return;
    }

    const controller = new AbortController();

    const loadData = async () => {
      setLoading(true);

      try {
        const response = await fetch(
          `/api/dashboard/requests/status?createdAt=${encodeURIComponent(date)}`,
          { signal: controller.signal }
        );

        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }

        const result = await response.json();

        if (!Array.isArray(result?.responseObject)) {
          console.error('Respuesta inesperada:', result);
          setData([]);
          return;
        }

        setData(result.responseObject);
      } catch (error) {
        if (controller.signal.aborted) return;

        console.error('[RequestsStatusChart]', error);
        setData([]);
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

  const series = data.map(d => d.value);
  const labels = data.map(d => d.label);

  const colors = data.map(d =>
    getPaletteColor(theme, d.color)
  );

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
        formatter: (val: number) => `${val} solicitudes`,
      },
    },
  };

  if (isLoading || loading) {
    return <SkeletonYearlyBreakupCard />;
  }

  return (
    <DashboardCard title={title ?? 'Estatus de Solicitudes'}>
      <Grid container spacing={3}>
        {/* Texto */}
        <Grid size={{ xs: 7 }}>
          <Stack spacing={1}>
            <Typography variant="h3" fontWeight={700}>
              {total}
            </Typography>
            <Typography variant="subtitle2" color="text.secondary">
              Total de solicitudes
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

export default RequestsStatusChart;
