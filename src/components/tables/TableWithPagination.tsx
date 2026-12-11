"use client";
import * as React from "react";
import Avatar from "@mui/material/Avatar";
import Box from "@mui/material/Box";
import Paper from "@mui/material/Paper";
import Table from "@mui/material/Table";
import TableBody from "@mui/material/TableBody";
import TableCell from "@mui/material/TableCell";
import TableContainer from "@mui/material/TableContainer";
import TablePagination from "@mui/material/TablePagination";
import TableRow from "@mui/material/TableRow";
import Typography from "@mui/material/Typography";
import {useSelector, useDispatch} from "@/store/hooks";
import {HeadCell} from "@/interfaces/HeadCell";
import EnhancedTableHead from "./TableHeaders";
import EnhancedTableToolbar from "./TableFilters";
import {ColumnTypeConfig} from "@/interfaces/ColumnTypeConfig";
import {updatePage, updateLimit} from "@/store/tables/PaginationSlice";
import {RootState} from "@/store/store";
import {FiltersConfig} from "@/interfaces/FiltersConfig";
import {updateFilter} from "@/store/tables/FiltersSlice";
import {useDynamicFilters} from "../customHooks/useDinamycFilters";
import ParentCard from "@/components/shared/cards/ParentCard";
import RowMenu from "./RowMenu";
import TableRenderCell from "./TableRenderCell";
import {currencyFormatter, getNestedValue} from "@/common/utils";
import {IconCalendar, IconClock} from "@tabler/icons-react";
import {formatDate, getMonthName} from "@/utils/formatter";
import {formatAttendanceDate} from "@/utils/attendance-timezone";
import {RowDetail} from "@/components/tables/RowDetail";
import {RowSwitch} from "@/components/tables/RowSwitch";
import {Chip} from "@mui/material";
import ActiveFiltersChips from "@/components/tables/ActiveFiltersChips";

interface TableItemBase {
  id: number | string;
}

// Las relaciones dependen del tipo de fila. No son obligatorias para todas las tablas.
function readField(value: unknown, key: string): unknown {
  if (typeof value !== "object" || value === null) return undefined;
  if (!Object.prototype.hasOwnProperty.call(value, key)) return undefined;
  return (value as Record<string, unknown>)[key];
}

function readString(value: unknown, key: string): string | undefined {
  const field = readField(value, key);
  return typeof field === "string" ? field : undefined;
}


interface TableProps<T extends TableItemBase> {
  title: string,
  headCells: readonly HeadCell[],
  items: T[],
  columnTypeConfig: Record<string, ColumnTypeConfig>,
  filtersConfig: () => FiltersConfig[],
  entity: string,
  emptyMessage: string,
  createLink?: React.ReactElement | React.ReactElement[],
  onRowDetailClick?: (id: string) => void,
  children?: React.ReactNode,
  showSearchBar?: boolean,
  border?: boolean
}

const TableWithPagination = <T extends TableItemBase>({
                                                        headCells,
                                                        items,
                                                        columnTypeConfig,
                                                        filtersConfig,
                                                        entity,
                                                        emptyMessage,
                                                        createLink,
                                                        children,
                                                        onRowDetailClick,
                                                        showSearchBar,
                                                        border = false
                                                      }: TableProps<T>) => {
  const dispatch = useDispatch();
  const {page, limit, total} = useSelector((state: RootState) => state.pagination);

  React.useEffect(() => {
    const maxPage = Math.max(1, Math.ceil(total / Math.max(1, limit)));
    if (page > maxPage) {
      dispatch(updatePage(1));
    }
  }, [total, limit, page, dispatch]);

  const labelDisplayedRows = ({count}: { count: number }) => {
    if (count === 0) return "0-0 de 0";

    const adjustedFrom = (page - 1) * limit + 1;
    const adjustedTo = Math.min(page * limit, count);

    return `${adjustedFrom}–${adjustedTo} de ${count}`;
  };
  const {values: initialValuesFromRedux, filterOpen} = useSelector((state: RootState) => state.filters[entity]);

  const {filters, selectedValues, handleFilterChange} = useDynamicFilters(filtersConfig(), initialValuesFromRedux);

  const handleChangeRowsPerPage = (event: React.ChangeEvent<HTMLInputElement>) => {
    const selected = parseInt(event.target.value, 10);
    const newLimit = selected === -1 ? Math.max(1, total) : selected;
    dispatch(updateLimit(newLimit));
    dispatch(updatePage(1));
  };

  const DynamicCell = ({row, headCell}: { row: T; headCell: HeadCell }) => {
    const value = getNestedValue(row, headCell.id);
    const config = columnTypeConfig[headCell.id] || {};
    const empty_text = headCell.empty_text;
    const redirectPath = config.redirectPath;

    if (value === null) {
      return <></>;
    }

    if (config.format) {
      return <>{config.format(value, row)}</>;
    }

    if (config.renderType === "switch" && config.switchConfig) {
      // RowSwitch recibía un ID numérico. No enviar IDs inválidos a una mutación.
      const switchId = typeof row.id === "number" ? row.id : Number(row.id);
      if (!Number.isSafeInteger(switchId) || switchId <= 0) return null;

      return (
        <RowSwitch
          id={switchId}
          url={config.switchConfig.url}
          checked={value}
          entity={config.switchConfig.entity}
          field={config.switchConfig.field}
          fetchAction={config.switchConfig.fetchAction}
        />
      );
    }

    const employeeIncident = readField(row, "employee_incident");
    const attendanceIncident = readField(employeeIncident, "incident");
    const showAttendanceTime = employeeIncident == null ||
      Boolean(readField(attendanceIncident, "display_time_on_calendar"));
    const statusName = readString(readField(row, "status_employee"), "name");
    const incident = readField(row, "incident");

    switch (config.renderType) {
      case "date":
        return <Typography>{formatDate(new Date(value as string), "dd/MM/yyyy")}</Typography>;

      case "dateTime":
        return (
          <Box display="flex" flexDirection="column" gap={0.5}>
            <Box display="flex" alignItems="center" gap={1}>
              <IconCalendar size="14"/>
              <Typography fontWeight={500} variant="body2">
                {entity === "employeesAttendances" ? formatAttendanceDate(new Date(value as string), "DD/MM/YYYY") : formatDate(new Date(value as string), "dd/MM/yyyy")}
              </Typography>
            </Box>
            <Box display="flex" alignItems="center" gap={1}>
              <IconClock size="14"/>
              <Typography fontWeight={500} variant="body2">
                {entity === "employeesAttendances" ? formatAttendanceDate(new Date(value as string), "HH:mm") : formatDate(new Date(value as string), "HH:mm")}
              </Typography>
            </Box>
          </Box>
        );

      case "checkIn":
        return (
          <Box display="flex" flexDirection="column" gap={0.5}>
            <Box display="flex" alignItems="center" gap={1}>
              <IconCalendar size="14"/>
              <Typography fontWeight={500} variant="body2">
                {entity === "employeesAttendances" ? formatAttendanceDate(new Date(value as string), "DD/MM/YYYY") : formatDate(new Date(value as string), "dd/MM/yyyy")}
              </Typography>
            </Box>
            {showAttendanceTime ? (
              <Box display="flex" alignItems="center" gap={1}>
                <IconClock size="14"/>
                <Typography fontWeight={500} variant="body2">
                  {entity === "employeesAttendances" ? formatAttendanceDate(new Date(value as string), "HH:mm") : formatDate(new Date(value as string), "HH:mm")}
                </Typography>
              </Box>
            ) : null}
          </Box>
        );

      case "checkOut":
        return (
          <Box display="flex" flexDirection="column" gap={0.5}>
            <Box display="flex" alignItems="center" gap={1}>
              <IconCalendar size="14"/>
              <Typography fontWeight={500} variant="body2">
                {entity === "employeesAttendances" ? formatAttendanceDate(new Date(value as string), "DD/MM/YYYY") : formatDate(new Date(value as string), "dd/MM/yyyy")}
              </Typography>
            </Box>
            {showAttendanceTime ? (
              <Box display="flex" alignItems="center" gap={1}>
                <IconClock size="14"/>
                <Typography fontWeight={500} variant="body2">
                  {entity === "employeesAttendances" ? formatAttendanceDate(new Date(value as string), "HH:mm") : formatDate(new Date(value as string), "HH:mm")}
                </Typography>
              </Box>
            ) : null}
          </Box>
        );

      case "boolean":
        return (
          <Box display="flex" alignItems="center">
            <Box
              sx={{
                backgroundColor: value ? "green" : "red",
                borderRadius: "100%",
                height: "10px",
                width: "10px",
              }}
            />
            <Typography color="textSecondary" variant="subtitle2" sx={{ml: 1}}>
              {value ? "Activo" : "Inactivo"}
            </Typography>
          </Box>
        );

      case "currency":
        return (
          <Typography fontWeight={600} variant="h6">
            {currencyFormatter.format(value as number)}
          </Typography>
        );

      case "statusEmployee":
        if (statusName === undefined) return null;
        return (
          <Box display="flex" justifyContent="center" alignItems="center" sx={{width: "100%"}}>
            <Box
              sx={{
                backgroundColor:
                  statusName === "activo"
                    ? (theme) => theme.palette.success.main
                    : (theme) => theme.palette.error.main,
                borderRadius: "100%",
                height: "10px",
                width: "10px",
              }}
            />
          </Box>
        );

      case "incidentType":
        return (
          <Chip
            sx={{
              bgcolor: readString(incident, "bgColorOnCalendar") || "#fff",
              color: readString(incident, "colorOnCalendar") || "#FFF",
              borderRadius: "10px",
              width: 100,
              fontSize: "13px",
            }}
            label={value}
            size="small"
          />
        );

      case "monthName":
        return (
          <Typography fontWeight={600} variant="h6">
            {getMonthName(value as string)}
          </Typography>
        );

      case "avatar":
        return (
          <Box display="flex" alignItems="center">
            <Avatar src={(row as any).photo} alt="avatar" sx={{width: 56, height: 56}}/>
            <Box sx={{ml: 2}}>
              <Typography variant="h6" fontWeight="600">
                {(row as any).title}
              </Typography>
              <Typography color="textSecondary" variant="subtitle2">
                {(row as any).category}
              </Typography>
            </Box>
          </Box>
        );

      case "action":
        return <RowMenu row={row} redirectPath={redirectPath}/>;

      case "detail":
        return <RowDetail onClick={() => onRowDetailClick?.(String(row.id))}/>;

      default:
        return headCell.numeric ? (
          <Typography align="right">{value as number}</Typography>
        ) : (
          <TableRenderCell row={row} headCell={headCell} emptyText={empty_text}/>
        );
    }
  };

  const hasFilters = filters.length > 0;

  return (
    <Box>
      <ParentCard codeModel={createLink} entity={entity} showSearchBar={showSearchBar} hasFilters={hasFilters}>
        <>
          <EnhancedTableToolbar
            filters={filters.map((filter) => ({
              key: filter.key,
              label: filter.label,
              type: filter.type,
              gridSize: filter.gridSize,
              options: filter.options || [],
              value: selectedValues[filter.key],
              onChange: (value: any) => {
                dispatch(
                  updateFilter({
                    entity: entity,
                    key: filter.key,
                    value: value,
                  }),
                );
                handleFilterChange(filter.key, value);
              },
            }))}
            entity={entity}
          />

          {!filterOpen && <ActiveFiltersChips entity={entity} filters={filters}/>}

          {children}
          <Paper sx={{mt: 1}}>
            <TableContainer>
              <Table
                sx={{
                  minWidth: 750,
                  borderRadius: 4,
                  "& td, & th": {
                    border: border ? "1px solid rgba(224, 224, 224, 1)" : "", // color del divider MUI
                  }
                }}
                aria-labelledby="tableTitle"
                size={"medium"}
              >
                <EnhancedTableHead headCells={headCells}/>
                <TableBody>
                  {items &&
                    items.map((row) => {
                      return (
                        <TableRow hover tabIndex={-1} key={String(row.id)}>
                          {headCells.map((headCell) => (
                            <TableCell
                              key={headCell.id}
                              align={headCell.numeric ? "right" : "left"}
                              padding={headCell.disablePadding ? "none" : "normal"}
                            >
                              <DynamicCell row={row} headCell={headCell}/>
                            </TableCell>
                          ))}
                        </TableRow>
                      );
                    })}

                  {emptyMessage && items && items.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={headCells.length} style={{width: "100%"}}>
                        <div className="w-full min-h-[200px] flex justify-center items-center">
                          <h3>{emptyMessage}</h3>
                        </div>
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </TableContainer>
            <Box display="flex" alignItems="center" justifyContent="center">
              <Box p={2} sx={{width: "50%"}}>
                Total: {total}
              </Box>
              <Box p={2} sx={{width: "50%"}}>
                <TablePagination
                  rowsPerPageOptions={[10, 20, 50, 100, 200, {label: "Ver todo", value: -1}]}
                  component="div"
                  count={total}
                  rowsPerPage={limit}
                  page={total === 0 ? 0 : Math.min(page - 1, Math.ceil(total / limit) - 1)}
                  onPageChange={(event, newPage) => {
                    dispatch(updatePage(newPage + 1));
                  }}
                  onRowsPerPageChange={handleChangeRowsPerPage}
                  labelRowsPerPage="Registros por página"
                  labelDisplayedRows={labelDisplayedRows}
                />
              </Box>
            </Box>
          </Paper>
        </>
      </ParentCard>
    </Box>
  );
};

export default TableWithPagination;
