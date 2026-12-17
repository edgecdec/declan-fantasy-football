'use client';

import * as React from 'react';
import {
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TablePagination,
  TableSortLabel,
  Paper,
  Box,
  Typography,
  Collapse,
  IconButton,
  Tooltip,
  TextField,
  MenuItem,
  useMediaQuery,
  type SxProps,
  type Theme,
} from '@mui/material';
import KeyboardArrowDownIcon from '@mui/icons-material/KeyboardArrowDown';
import KeyboardArrowUpIcon from '@mui/icons-material/KeyboardArrowUp';
import { ALL_ROWS, Order, SortableColumn, getComparator, pageSlice } from './tableSort';

// --- Types ---

export type { Order };

export interface Column<T> extends SortableColumn<T> {
  label: string;
  numeric?: boolean;
  sortable?: boolean;
  width?: string | number;
  align?: 'left' | 'right' | 'center';
  render?: (row: T) => React.ReactNode;
  /** Optional header tooltip, so a derived column can explain what it means. */
  tooltip?: string;
}

interface DataTableProps<T> {
  data: T[];
  columns: Column<T>[];
  keyField: keyof T | ((row: T) => string); 
  defaultSortBy?: string;
  defaultSortOrder?: Order;
  /**
   * Page sizes offered. An "All" entry is appended automatically, so callers never have to
   * remember it and no table is stuck at a page size.
   */
  rowsPerPageOptions?: number[];
  /** Pass ALL_ROWS to open unpaginated. */
  defaultRowsPerPage?: number;
  onRowClick?: (row: T) => void;
  noDataMessage?: string;
  /**
   * Minimum table width in px. Defaults to 750, which suits a full-width table and is wrong for a
   * narrow one placed beside another: two DataTables side by side need 1500px before either has any
   * content, which no laptop viewport has. Lower it for a table of three or four slim columns.
   */
  minWidth?: number;
  renderDetailPanel?: (row: T) => React.ReactNode; // New prop for expansion
  /** Extra styling for one row, e.g. to highlight the reader's own. Sorting moves it with the row. */
  rowSx?: (row: T) => SxProps<Theme> | undefined;
  /**
   * Minimum width on a phone (below `sm`), for a table whose columns fit a phone at their natural
   * width. Defaults to `minWidth`, which keeps the table scrolling inside its own box.
   */
  compactMinWidth?: number;
  /**
   * On a phone (below `sm`), each row is this one stacked cell instead of a line of columns, and
   * the header becomes a sort picker over the same columns. The chevron and detail panel work as
   * on a wide screen, and a wide screen never sees it.
   */
  mobileRow?: (row: T) => React.ReactNode;
}


/** A row's React key, from a field of the row or a function of it. */
function rowKey<T>(row: T, keyField: keyof T | ((row: T) => string)): string {
  return typeof keyField === 'function' ? keyField(row) : String(row[keyField]);
}

// --- Inner Row Component ---
// (Needed to manage 'open' state per row)
function Row<T>({ 
  row, 
  columns, 
  renderDetailPanel,
  rowSx,
  mobileRow,
}: { 
  row: T, 
  columns: Column<T>[], 
  renderDetailPanel?: (row: T) => React.ReactNode,
  rowSx?: (row: T) => SxProps<Theme> | undefined,
  /** Set only on a phone, by the table: the row as one stacked cell. */
  mobileRow?: (row: T) => React.ReactNode,
}) {
  const [open, setOpen] = React.useState(false);

  return (
    <React.Fragment>
      <TableRow
        hover
        onClick={() => renderDetailPanel && setOpen(!open)}
        sx={{
          cursor: renderDetailPanel ? 'pointer' : 'default',
          // Only strip the separator when a detail panel follows, so the row and its panel read
          // as one block. Applied unconditionally it removed the separator from every table on
          // the site -- and INCONSISTENTLY: `unset` on the border-bottom shorthand has the same
          // specificity as MuiTableCell's own rule, so which one won depended on Emotion's
          // style-injection order, leaving a stray rule under one or two columns per row.
          ...(renderDetailPanel ? { '& > *': { borderBottom: 'none' } } : {}),
          ...((rowSx?.(row) ?? {}) as object),
        }}
      >
        {renderDetailPanel && (
          <TableCell width={mobileRow ? 40 : 50} sx={mobileRow ? { px: 0.5, verticalAlign: 'top', pt: 1 } : undefined}>
            <IconButton
              aria-label="expand row"
              size="small"
              onClick={(e) => {
                e.stopPropagation();
                setOpen(!open);
              }}
            >
              {open ? <KeyboardArrowUpIcon /> : <KeyboardArrowDownIcon />}
            </IconButton>
          </TableCell>
        )}
        
        {mobileRow && (
          <TableCell sx={{ pl: renderDetailPanel ? 0.5 : 1, pr: 1 }}>{mobileRow(row)}</TableCell>
        )}
        {!mobileRow && columns.map((column) => {
          // A plain field, or a dotted path into the row.
          let value: unknown = row;
          for (const k of column.id.split('.')) value = (value as Record<string, unknown> | null | undefined)?.[k];

          return (
            <TableCell 
              key={column.id} 
              align={column.align || (column.numeric ? 'right' : 'left')}
            >
              {column.render ? column.render(row) : (value as React.ReactNode)}
            </TableCell>
          );
        })}
      </TableRow>
      
      {renderDetailPanel && (
        <TableRow>
          <TableCell
            style={{ paddingBottom: 0, paddingTop: 0 }}
            sx={{ px: { xs: 0.5, sm: 2 } }}
            colSpan={mobileRow ? 2 : columns.length + 1}
          >
            <Collapse in={open} timeout="auto" unmountOnExit>
              <Box sx={{ margin: { xs: 0.5, sm: 2 } }}>
                {renderDetailPanel(row)}
              </Box>
            </Collapse>
          </TableCell>
        </TableRow>
      )}
    </React.Fragment>
  );
}

// --- Sort picker ---
// A stacked table has no column headers to click, so the same sort is offered as one control.
function SortPicker<T>({ columns, orderBy, order, onChange }: {
  columns: Column<T>[];
  orderBy: string;
  order: Order;
  onChange: (id: string, order: Order) => void;
}) {
  const sortable = columns.filter(c => c.sortable !== false);
  if (sortable.length === 0) return null;
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
      <TextField
        select
        size="small"
        label="Sort by"
        value={sortable.some(c => c.id === orderBy) ? orderBy : ''}
        onChange={e => onChange(e.target.value, order)}
        sx={{ minWidth: 160 }}
      >
        {sortable.map(c => <MenuItem key={c.id} value={c.id}>{c.label}</MenuItem>)}
      </TextField>
      <IconButton
        size="small"
        aria-label={order === 'asc' ? 'sorted ascending, switch to descending' : 'sorted descending, switch to ascending'}
        onClick={() => onChange(orderBy, order === 'asc' ? 'desc' : 'asc')}
      >
        {order === 'asc' ? <KeyboardArrowUpIcon /> : <KeyboardArrowDownIcon />}
      </IconButton>
    </Box>
  );
}

// --- Main Component ---

export default function DataTable<T>({
  data,
  columns,
  keyField,
  defaultSortBy,
  defaultSortOrder = 'asc',
  rowsPerPageOptions = [25, 50, 100, 250],
  defaultRowsPerPage = 25,
  noDataMessage = "No data found.",
  minWidth = 750,
  renderDetailPanel,
  rowSx,
  compactMinWidth,
  mobileRow,
}: DataTableProps<T>) {
  // Read on the client only: these tables render after a fetch, so there is no server markup for
  // a phone layout to disagree with, and noSsr avoids drawing the wide layout first and swapping.
  const phone = useMediaQuery((theme: Theme) => theme.breakpoints.down('sm'), { noSsr: true });
  const stacked = phone && mobileRow ? mobileRow : undefined;
  const [order, setOrder] = React.useState<Order>(defaultSortOrder);
  const [orderBy, setOrderBy] = React.useState<string>(defaultSortBy || columns[0]?.id || '');
  const [page, setPage] = React.useState(0);
  const [rowsPerPage, setRowsPerPage] = React.useState(defaultRowsPerPage);

  const handleRequestSort = (property: string) => {
    const isAsc = orderBy === property && order === 'asc';
    setOrder(isAsc ? 'desc' : 'asc');
    setOrderBy(property);
  };

  const handleChangePage = (event: unknown, newPage: number) => {
    setPage(newPage);
  };

  const handleChangeRowsPerPage = (event: React.ChangeEvent<HTMLInputElement>) => {
    setRowsPerPage(parseInt(event.target.value, 10));
    setPage(0);
  };

  const visibleRows = React.useMemo(() => {
    const sorted = [...data].sort(getComparator(order, orderBy, columns));
    return pageSlice(sorted, page, rowsPerPage);
  }, [data, order, orderBy, page, rowsPerPage, columns]);

  // Every table can be shown unpaginated. Appended here rather than at each call site so it
  // is always available and never duplicated if a caller already asked for it.
  const pageSizeOptions = React.useMemo(
    () => [
      ...rowsPerPageOptions.filter(n => n !== ALL_ROWS),
      { label: 'All', value: ALL_ROWS },
    ],
    [rowsPerPageOptions],
  );

  React.useEffect(() => {
    if (page > 0 && data.length < page * rowsPerPage) {
      setPage(0);
    }
  }, [data.length, page, rowsPerPage]);

  return (
    <Paper sx={{ width: '100%', mb: 2 }}>
      <TableContainer>
        <Table
          sx={stacked
            // Fixed layout, so a wide table inside an open panel scrolls in its own box rather than
            // stretching this one past the screen.
            ? { tableLayout: 'fixed', width: '100%' }
            : (theme: Theme) => ({
              minWidth: { xs: compactMinWidth ?? minWidth, sm: minWidth },
              // Half the side padding on a phone, where 32px a column is most of a number's width.
              // Phone only, so a wide screen keeps MUI's own padding untouched.
              [theme.breakpoints.down('sm')]: { '& .MuiTableCell-sizeSmall': { px: 1 } },
            })}
          size="small"
        >
          {/* A fixed layout takes its widths from the first row, which here is the one sort cell
              spanning both columns: without these the chevron would get half the row. */}
          {stacked && renderDetailPanel && (
            <colgroup>
              <col style={{ width: 40 }} />
              <col />
            </colgroup>
          )}
          <TableHead>
            {stacked ? (
              <TableRow sx={{ bgcolor: 'background.default' }}>
                <TableCell colSpan={renderDetailPanel ? 2 : 1} sx={{ py: 1 }}>
                  <SortPicker
                    columns={columns}
                    orderBy={orderBy}
                    order={order}
                    onChange={(id, dir) => { setOrderBy(id); setOrder(dir); }}
                  />
                </TableCell>
              </TableRow>
            ) : (
            <TableRow sx={{ bgcolor: 'background.default' }}>
              {renderDetailPanel && <TableCell width={50} />}
              {columns.map((column) => (
                <TableCell
                  key={column.id}
                  align={column.align || (column.numeric ? 'right' : 'left')}
                  sortDirection={orderBy === column.id ? order : false}
                  sx={{ fontWeight: 'bold', width: column.width, whiteSpace: 'nowrap' }}
                >
                  {(() => {
                    const heading = column.sortable !== false ? (
                      <TableSortLabel
                        active={orderBy === column.id}
                        direction={orderBy === column.id ? order : 'asc'}
                        onClick={() => handleRequestSort(column.id)}
                      >
                        {column.label}
                      </TableSortLabel>
                    ) : (
                      <span>{column.label}</span>
                    );
                    // Wrapped rather than replaced, so a column can be both sortable and
                    // explained — a derived column usually needs to be both.
                    return column.tooltip
                      ? <Tooltip title={column.tooltip} arrow>{heading}</Tooltip>
                      : heading;
                  })()}
                </TableCell>
              ))}
            </TableRow>
            )}
          </TableHead>
          <TableBody>
            {visibleRows.map((row) => (
              <Row 
                key={rowKey(row, keyField)}
                row={row} 
                columns={columns}
                renderDetailPanel={renderDetailPanel}
                rowSx={rowSx}
                mobileRow={stacked}
              />
            ))}
            {data.length === 0 && (
              <TableRow>
                <TableCell colSpan={(stacked ? 1 : columns.length) + (renderDetailPanel ? 1 : 0)} align="center" sx={{ py: 3 }}>
                  <Typography variant="body1" color="text.secondary">
                    {noDataMessage}
                  </Typography>
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </TableContainer>
      
      {/* No pagination control when there is nothing to paginate. A "1-10 of 10" footer
          under a ten-row table is pure noise, and it is especially wrong on a small table
          nested inside an expanded row. */}
      {/* Keep the control whenever it can do something: either there is more data than fits,
          or the reader has switched to All and needs a way back. */}
      {(rowsPerPage === ALL_ROWS || data.length > rowsPerPage) && (
        <TablePagination
          rowsPerPageOptions={pageSizeOptions}
          component="div"
          count={data.length}
          rowsPerPage={rowsPerPage}
          page={page}
          onPageChange={handleChangePage}
          onRowsPerPageChange={handleChangeRowsPerPage}
        />
      )}
    </Paper>
  );
}