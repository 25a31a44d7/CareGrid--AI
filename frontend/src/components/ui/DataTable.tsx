import { Fragment, useState, type ReactNode } from "react";
import {
  createPaginatedRowModel,
  createSortedRowModel,
  rowPaginationFeature,
  rowSortingFeature,
  sortFn_alphanumeric,
  sortFn_basic,
  sortFn_datetime,
  sortFn_text,
  tableFeatures,
  useTable,
  type ColumnDef,
  type PaginationState,
  type Row,
  type RowData,
  type SortingState,
} from "@tanstack/react-table";
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight } from "lucide-react";
import { StateNotice } from "./StateNotice";

const careGridTableFeatures = tableFeatures({
  rowSortingFeature,
  rowPaginationFeature,
  sortedRowModel: createSortedRowModel(),
  paginatedRowModel: createPaginatedRowModel(),
  sortFns: {
    alphanumeric: sortFn_alphanumeric,
    text: sortFn_text,
    basic: sortFn_basic,
    datetime: sortFn_datetime,
  },
});

export type CareGridColumnDef<TData extends RowData> = ColumnDef<typeof careGridTableFeatures, TData>;

interface DataTableProps<TData extends RowData> {
  data: TData[];
  columns: CareGridColumnDef<TData>[];
  getRowId: (row: TData, index: number) => string;
  initialSorting?: SortingState;
  pageSize?: number;
  emptyTitle?: string;
  emptyMessage?: string;
  emptyAction?: ReactNode;
  renderExpandedRow?: (row: TData) => ReactNode;
  isRowExpanded?: (row: TData) => boolean;
}

export function DataTable<TData extends RowData>({
  data,
  columns,
  getRowId,
  initialSorting = [],
  pageSize,
  emptyTitle = "No records found",
  emptyMessage = "No operational rows match the current filter criteria.",
  emptyAction,
  renderExpandedRow,
  isRowExpanded,
}: DataTableProps<TData>) {
  const [sorting, setSorting] = useState<SortingState>(initialSorting);
  const [pagination, setPagination] = useState<PaginationState>({
    pageIndex: 0,
    pageSize: pageSize ?? Math.max(1, data.length || 50),
  });

  const isPaginated = typeof pageSize === "number" && pageSize > 0;

  const table = useTable<typeof careGridTableFeatures, TData>({
    features: careGridTableFeatures,
    data,
    columns,
    getRowId: (row, idx) => getRowId(row, idx),
    initialState: {
      sorting: initialSorting,
      ...(isPaginated ? { pagination: { pageIndex: 0, pageSize } } : {}),
    },
    onSortingChange: setSorting,
    onPaginationChange: setPagination,
    state: {
      sorting,
      ...(isPaginated ? { pagination } : {}),
    },
  });

  if (data.length === 0) {
    return (
      <StateNotice
        kind="empty"
        title={emptyTitle}
        message={emptyMessage}
        action={emptyAction}
      />
    );
  }

  const rows: Row<typeof careGridTableFeatures, TData>[] = isPaginated
    ? table.getPaginatedRowModel().rows
    : table.getSortedRowModel().rows;
  const pageCount = isPaginated ? Math.max(1, table.getPageCount()) : 1;
  const currentPage = isPaginated ? pagination.pageIndex + 1 : 1;

  return (
    <div>
      <div className="table-wrap">
        <table className="table">
          <thead>
            {table.getHeaderGroups().map((headerGroup) => (
              <tr key={headerGroup.id}>
                {headerGroup.headers.map((header) => {
                  const canSort = header.column.getCanSort();
                  const sortDir = header.column.getIsSorted();
                  return (
                    <th
                      key={header.id}
                      aria-sort={
                        sortDir === "asc"
                          ? "ascending"
                          : sortDir === "desc"
                          ? "descending"
                          : canSort
                          ? "none"
                          : undefined
                      }
                    >
                      {header.isPlaceholder ? null : canSort ? (
                        <button
                          type="button"
                          onClick={header.column.getToggleSortingHandler()}
                          style={{
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 5,
                            background: "transparent",
                            border: "none",
                            padding: 0,
                            margin: 0,
                            font: "inherit",
                            fontWeight: 700,
                            letterSpacing: "inherit",
                            textTransform: "inherit",
                            color: sortDir ? "var(--primary)" : "inherit",
                            cursor: "pointer",
                          }}
                          title="Sort column"
                        >
                          <table.FlexRender header={header} />
                          {sortDir === "asc" ? (
                            <ArrowUp size={12} />
                          ) : sortDir === "desc" ? (
                            <ArrowDown size={12} />
                          ) : (
                            <ArrowUpDown size={12} style={{ opacity: 0.45 }} />
                          )}
                        </button>
                      ) : (
                        <table.FlexRender header={header} />
                      )}
                    </th>
                  );
                })}
              </tr>
            ))}
          </thead>
          <tbody>
            {rows.map((row) => {
              const expanded = Boolean(isRowExpanded && isRowExpanded(row.original));
              return (
                <Fragment key={row.id}>
                  <tr>
                    {row.getAllCells().map((cell) => (
                      <td key={cell.id}>
                        <table.FlexRender cell={cell} />
                      </td>
                    ))}
                  </tr>
                  {expanded && renderExpandedRow && (
                    <tr>
                      <td colSpan={row.getAllCells().length} style={{ background: "var(--bg-subtle)" }}>
                        {renderExpandedRow(row.original)}
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>

      {isPaginated && pageCount > 1 && (
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 10,
            marginTop: 12,
            paddingTop: 10,
            borderTop: "1px solid var(--border)",
            fontSize: "0.8rem",
            color: "var(--text-muted)",
          }}
        >
          <span>
            Showing page <strong>{currentPage}</strong> of <strong>{pageCount}</strong> ({data.length} records)
          </span>
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <button
              type="button"
              className="btn btn-sm"
              disabled={!table.getCanPreviousPage()}
              onClick={() => table.previousPage()}
            >
              <ChevronLeft size={14} /> Previous
            </button>
            <button
              type="button"
              className="btn btn-sm"
              disabled={!table.getCanNextPage()}
              onClick={() => table.nextPage()}
            >
              Next <ChevronRight size={14} />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
