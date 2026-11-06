import React, { useEffect, useMemo, useState } from "react";
import { clsx } from "clsx";
import {
  IconArrowDown,
  IconArrowUp,
  IconChevronLeft,
  IconChevronRight,
  IconColumns3,
  IconLoader2,
  IconSearch,
  IconSettings,
  IconX,
} from "@tabler/icons-react";
import { iconStroke } from "../../config/config";
import { EmptyState, ErrorState, LoadingState } from "./States";

/**
 * Sort the rows of a table.
 *
 * Numbers are compared numerically, everything else as a lowercase string.
 *
 * @param {Array<object>} rows
 * @param {string} key
 * @param {"asc"|"desc"} direction
 */
export function sortRows(rows, key, direction) {
  if (!key) return rows;

  const factor = direction === "desc" ? -1 : 1;

  return [...rows].sort((a, b) => {
    const left = a?.[key];
    const right = b?.[key];

    if (left === right) return 0;
    if (left === null || left === undefined) return 1;
    if (right === null || right === undefined) return -1;

    const leftNumber = Number(left);
    const rightNumber = Number(right);

    if (Number.isFinite(leftNumber) && Number.isFinite(rightNumber)) {
      return (leftNumber - rightNumber) * factor;
    }

    return String(left).localeCompare(String(right), undefined, { numeric: true }) * factor;
  });
}

/**
 * The value of a cell as a string, used by the search.
 *
 * @param {object} row
 * @param {string} key
 */
export function cellText(row, key) {
  const value = row?.[key];
  if (value === null || value === undefined) return "";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

const ALIGN_CLASSES = {
  left: "text-left",
  center: "text-center",
  right: "text-right",
};

const NUMERIC_TYPES = new Set(["money", "number", "quantity", "integer", "decimal", "currency"]);

/**
 * The data table of the application.
 *
 * It is sortable, searchable, paginated and the visible columns can be
 * configured. It also knows the three states every screen needs — loading,
 * empty and error — and it can talk to a paginated API (`serverSide`).
 *
 * ```jsx
 * <DataTable
 *   columns={[
 *     { key: "name", header: "Name", sortable: true },
 *     { key: "total", header: "Total", type: "money", align: "right" },
 *   ]}
 *   rows={suppliers}
 *   rowKey="id"
 *   emptyTitle="No suppliers yet"
 * />
 * ```
 */
export default function DataTable({
  columns = [],
  rows = [],
  rowKey = "id",
  loading = false,
  error = null,
  onRetry = null,
  emptyTitle = "Nothing to show",
  emptyDescription = null,
  emptyAction = null,
  searchable = true,
  searchPlaceholder = "Search…",
  searchKeys = null,
  globalFilter = null,
  onSearch = null,
  pageSize = 10,
  pageSizeOptions = [10, 25, 50, 100],
  showPageSize = true,
  serverSide = false,
  total = null,
  page = 1,
  onPageChange = null,
  sortBy = null,
  sortDirection = "asc",
  onSortChange = null,
  onRowClick = null,
  selectable = false,
  selectedKeys = [],
  onSelectionChange = null,
  columnConfig = false,
  stickyHeader = true,
  caption = null,
  toolbar = null,
  footer = null,
  emptyState = null,
  className,
  tableClassName,
  rowClassName,
}) {
  const [query, setQuery] = useState("");
  const [internalPage, setInternalPage] = useState(1);
  const [internalSize, setInternalSize] = useState(pageSize);
  const [internalSort, setInternalSort] = useState({ key: sortBy, direction: sortDirection });
  const [hiddenColumns, setHiddenColumns] = useState([]);
  const [showColumnPicker, setShowColumnPicker] = useState(false);

  const isControlledSort = typeof onSortChange === "function";
  const activeSort = isControlledSort ? { key: sortBy, direction: sortDirection } : internalSort;
  const activePage = typeof onPageChange === "function" ? page : internalPage;
  const activeSize = internalSize;

  useEffect(() => {
    setInternalSize(pageSize);
  }, [pageSize]);

  const visibleColumns = useMemo(
    () => columns.filter((column) => column && !column.hidden && !hiddenColumns.includes(column.key)),
    [columns, hiddenColumns]
  );

  const searchableColumns = useMemo(() => {
    if (searchKeys && searchKeys.length) {
      return columns.filter((column) => searchKeys.includes(column.key));
    }
    return columns;
  }, [columns, searchKeys]);

  const filteredRows = useMemo(() => {
    const list = Array.isArray(rows) ? rows : [];

    if (serverSide) return list;

    const needle = query.trim().toLowerCase();
    let result = list;

    if (needle) {
      result = list.filter((row) => {
        if (globalFilter) return globalFilter(row, needle);
        return searchableColumns.some((column) =>
          cellText(row, column.key).toLowerCase().includes(needle)
        );
      });
    }

    if (activeSort.key) {
      result = sortRows(result, activeSort.key, activeSort.direction);
    }

    return result;
  }, [rows, serverSide, query, searchableColumns, globalFilter, activeSort.key, activeSort.direction]);

  const totalRows = serverSide ? (total ?? filteredRows.length) : filteredRows.length;
  const pageCount = Math.max(1, Math.ceil(totalRows / activeSize));
  const currentPage = Math.min(Math.max(1, activePage), pageCount);

  const pageRows = useMemo(() => {
    if (serverSide) return filteredRows;
    const start = (currentPage - 1) * activeSize;
    return filteredRows.slice(start, start + activeSize);
  }, [serverSide, filteredRows, currentPage, activeSize]);

  const changePage = (nextPage) => {
    const bounded = Math.min(Math.max(1, nextPage), pageCount);
    if (typeof onPageChange === "function") onPageChange(bounded);
    else setInternalPage(bounded);
  };

  const changeSort = (key) => {
    const direction =
      activeSort.key === key && activeSort.direction === "asc" ? "desc" : "asc";

    if (isControlledSort) onSortChange(key, direction);
    else setInternalSort({ key, direction });
  };

  const handleSearch = (value) => {
    setQuery(value);
    if (typeof onSearch === "function") onSearch(value);
    if (!serverSide) {
      if (typeof onPageChange === "function") onPageChange(1);
      else setInternalPage(1);
    }
  };

  const resolveRowKey = (row, index) => {
    if (typeof rowKey === "function") return rowKey(row, index);
    return row?.[rowKey] ?? index;
  };

  const isSelected = (key) => selectedKeys.some((entry) => String(entry) === String(key));

  const toggleRow = (key) => {
    if (!onSelectionChange) return;
    const next = isSelected(key)
      ? selectedKeys.filter((entry) => String(entry) !== String(key))
      : [...selectedKeys, key];
    onSelectionChange(next);
  };

  const allVisibleSelected =
    pageRows.length > 0 && pageRows.every((row, index) => isSelected(resolveRowKey(row, index)));

  const toggleAll = () => {
    if (!onSelectionChange) return;
    const keys = pageRows.map((row, index) => resolveRowKey(row, index));
    if (allVisibleSelected) {
      onSelectionChange(selectedKeys.filter((key) => !keys.some((k) => String(k) === String(key))));
    } else {
      const merged = [...selectedKeys];
      keys.forEach((key) => {
        if (!merged.some((entry) => String(entry) === String(key))) merged.push(key);
      });
      onSelectionChange(merged);
    }
  };

  const renderCell = (row, column) => {
    if (column.render) return column.render(row, currentPage - 1);
    const value = row?.[column.key];
    if (value === null || value === undefined) return <span className="text-restro-text">—</span>;
    if (typeof value === "boolean") return value ? "Yes" : "No";
    if (typeof value === "object") return JSON.stringify(value);
    return String(value);
  };

  return (
    <div className={clsx("w-full", className)}>
      {(searchable || toolbar || columnConfig) && (
        <div className="mb-3 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          {searchable ? (
            <div className="relative flex-1 md:max-w-xs">
              <IconSearch
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-restro-text"
                size={18}
                stroke={iconStroke}
                aria-hidden="true"
              />
              <input
                type="search"
                role="searchbox"
                aria-label={searchPlaceholder || "Search"}
                placeholder={searchPlaceholder}
                value={query}
                onChange={(event) => handleSearch(event.target.value)}
                className="w-full rounded-xl border border-restro-border-green bg-background py-2 pl-10 pr-3 text-sm text-foreground outline-none transition placeholder:text-restro-text focus:border-restro-green focus:ring-2 focus:ring-restro-green/30"
              />
            </div>
          ) : (
            <div />
          )}

          <div className="flex flex-wrap items-center gap-2">
            {toolbar}
            {columnConfig && columns.length > 1 ? (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setShowColumnPicker((open) => !open)}
                  aria-expanded={showColumnPicker}
                  aria-label="Configure columns"
                  className="inline-flex items-center gap-2 rounded-lg border border-restro-border-green bg-background px-3 py-2 text-sm font-semibold text-restro-text transition hover:bg-restro-button-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
                >
                  <IconColumns3 size={16} stroke={iconStroke} />
                  <span className="hidden sm:inline">Columns</span>
                </button>
                {showColumnPicker ? (
                  <>
                    <button
                      type="button"
                      aria-label="Close column settings"
                      className="fixed inset-0 z-10 cursor-default"
                      onClick={() => setShowColumnPicker(false)}
                    />
                    <div className="absolute right-0 z-20 mt-2 w-56 rounded-xl border border-restro-border-green bg-background p-3 shadow-xl">
                      <p className="mb-2 text-xs font-bold uppercase tracking-wider text-restro-text">
                        Visible columns
                      </p>
                      <ul className="flex max-h-64 flex-col gap-1 overflow-y-auto">
                        {columns
                          .filter((column) => column.configurable !== false)
                          .map((column) => {
                            const checked = !hiddenColumns.includes(column.key);
                            return (
                              <li key={column.key}>
                                <label className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-sm text-foreground hover:bg-restro-bg-gray">
                                  <input
                                    type="checkbox"
                                    className="checkbox checkbox-sm checkbox-success"
                                    checked={checked}
                                    onChange={() =>
                                      setHiddenColumns((current) =>
                                        checked
                                          ? current.concat(column.key)
                                          : current.filter((key) => key !== column.key)
                                      )
                                    }
                                  />
                                  {column.header || column.key}
                                </label>
                              </li>
                            );
                          })}
                      </ul>
                    </div>
                  </>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
      )}

      <div className="overflow-hidden rounded-2xl border border-restro-border-green bg-background">
        <div className="overflow-x-auto">
          <table className={clsx("w-full text-left text-sm", tableClassName)}>
            {caption ? <caption className="sr-only">{caption}</caption> : null}
            <thead className={clsx("bg-background", stickyHeader && "sticky top-0 z-10")}>
              <tr className="border-b border-restro-border-green text-restro-text">
                {selectable ? (
                  <th scope="col" className="w-10 px-4 py-3">
                    <input
                      type="checkbox"
                      className="checkbox checkbox-sm checkbox-success"
                      aria-label="Select all rows"
                      checked={allVisibleSelected}
                      onChange={toggleAll}
                    />
                  </th>
                ) : null}

                {visibleColumns.map((column) => {
                  const sortable = column.sortable !== false;
                  const isSorted = activeSort.key === column.key;
                  const numeric = NUMERIC_TYPES.has(column.type);

                  return (
                    <th
                      key={column.key}
                      scope="col"
                      style={column.width ? { width: column.width } : undefined}
                      aria-sort={isSorted ? (activeSort.direction === "asc" ? "ascending" : "descending") : "none"}
                      className={clsx(
                        "whitespace-nowrap px-4 py-3 font-semibold",
                        ALIGN_CLASSES[column.align || (numeric ? "right" : "left")],
                        column.headerClassName
                      )}
                    >
                      {sortable ? (
                        <button
                          type="button"
                          onClick={() => changeSort(column.key)}
                          className="inline-flex items-center gap-1 rounded transition hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
                        >
                          {column.header || column.key}
                          {isSorted ? (
                            activeSort.direction === "asc" ? (
                              <IconArrowUp size={14} stroke={iconStroke} aria-hidden="true" />
                            ) : (
                              <IconArrowDown size={14} stroke={iconStroke} aria-hidden="true" />
                            )
                          ) : null}
                        </button>
                      ) : (
                        column.header || column.key
                      )}
                    </th>
                  );
                })}
              </tr>
            </thead>

            <tbody className="divide-y divide-restro-border-green">
              {loading ? (
                <tr>
                  <td colSpan={visibleColumns.length + (selectable ? 1 : 0)} className="p-0">
                    <LoadingState label="Loading…" compact />
                  </td>
                </tr>
              ) : error ? (
                <tr>
                  <td colSpan={visibleColumns.length + (selectable ? 1 : 0)} className="p-0">
                    <ErrorState
                      title="Could not load the data"
                      description={typeof error === "string" ? error : null}
                      onRetry={onRetry}
                      className="border-0 bg-transparent"
                    />
                  </td>
                </tr>
              ) : pageRows.length === 0 ? (
                <tr>
                  <td colSpan={visibleColumns.length + (selectable ? 1 : 0)} className="p-0">
                    {emptyState || (
                      <EmptyState
                        title={emptyTitle}
                        description={emptyDescription}
                        action={emptyAction}
                        className="border-0 bg-transparent"
                      />
                    )}
                  </td>
                </tr>
              ) : (
                pageRows.map((row, index) => {
                  const key = resolveRowKey(row, index);
                  const selected = isSelected(key);

                  return (
                    <tr
                      key={String(key)}
                      onClick={onRowClick ? () => onRowClick(row) : undefined}
                      className={clsx(
                        "transition-colors hover:bg-restro-bg-gray/30",
                        onRowClick && "cursor-pointer",
                        selected && "bg-restro-green-10",
                        typeof rowClassName === "function" ? rowClassName(row) : rowClassName
                      )}
                    >
                      {selectable ? (
                        <td className="px-4 py-3" onClick={(event) => event.stopPropagation()}>
                          <input
                            type="checkbox"
                            className="checkbox checkbox-sm checkbox-success"
                            aria-label={`Select row ${index + 1}`}
                            checked={selected}
                            onChange={() => toggleRow(key)}
                          />
                        </td>
                      ) : null}

                      {visibleColumns.map((column) => {
                        const numeric = NUMERIC_TYPES.has(column.type);
                        return (
                          <td
                            key={column.key}
                            className={clsx(
                              "px-4 py-3 align-middle",
                              ALIGN_CLASSES[column.align || (numeric ? "right" : "left")],
                              numeric && "tabular-nums",
                              column.cellClassName
                            )}
                          >
                            {renderCell(row, column)}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {footer ? <div className="border-t border-restro-border-green px-4 py-3">{footer}</div> : null}
      </div>

      {!loading && !error && (totalRows > 0 || pageCount > 1) ? (
        <div className="mt-3 flex flex-col items-center justify-between gap-3 md:flex-row">
          <p className="text-xs text-restro-text">
            Showing{" "}
            <span className="font-semibold text-foreground">
              {totalRows === 0 ? 0 : (currentPage - 1) * activeSize + 1}
            </span>
            {" – "}
            <span className="font-semibold text-foreground">
              {Math.min(currentPage * activeSize, totalRows)}
            </span>{" "}
            of <span className="font-semibold text-foreground">{totalRows}</span>
          </p>

          <div className="flex flex-wrap items-center gap-2">
            {showPageSize ? (
              <label className="flex items-center gap-2 text-xs text-restro-text">
                Rows
                <select
                  aria-label="Rows per page"
                  value={activeSize}
                  onChange={(event) => {
                    const nextSize = Number(event.target.value);
                    setInternalSize(nextSize);
                    if (typeof onPageChange === "function") onPageChange(1);
                    else setInternalPage(1);
                  }}
                  className="rounded-lg border border-restro-border-green bg-background px-2 py-1 text-xs text-foreground outline-none focus:border-restro-green"
                >
                  {pageSizeOptions.map((option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}

            <div className="join">
              <button
                type="button"
                aria-label="Previous page"
                disabled={currentPage <= 1}
                onClick={() => changePage(currentPage - 1)}
                className="join-item inline-flex h-9 w-9 items-center justify-center rounded-l-lg border border-restro-border-green bg-background text-restro-text transition hover:bg-restro-button-hover disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
              >
                <IconChevronLeft size={16} stroke={iconStroke} />
              </button>
              <span className="join-item inline-flex h-9 items-center border-y border-restro-border-green bg-background px-3 text-xs font-semibold text-foreground">
                {currentPage} / {pageCount}
              </span>
              <button
                type="button"
                aria-label="Next page"
                disabled={currentPage >= pageCount}
                onClick={() => changePage(currentPage + 1)}
                className="join-item inline-flex h-9 w-9 items-center justify-center rounded-r-lg border border-restro-border-green bg-background text-restro-text transition hover:bg-restro-button-hover disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-restro-green"
              >
                <IconChevronRight size={16} stroke={iconStroke} />
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export { IconLoader2, IconSettings, IconX };
