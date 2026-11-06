import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { clsx } from "clsx";

/**
 * A windowed data table for large lists (orders, invoices, customers).
 *
 * Only the rows inside the viewport are mounted — a list of ten thousand rows
 * renders a few dozen DOM nodes. The table is fully keyboard operable:
 *
 *   - the table is ONE tab stop (roving tabindex),
 *   - `ArrowUp` / `ArrowDown` move between the rows,
 *   - `PageUp` / `PageDown` move a page at a time,
 *   - `Home` / `End` jump to the first / the last row,
 *   - `Enter` / `Space` activate the focused row,
 *   - focus follows the active row and the row is scrolled into view.
 *
 * No virtualisation dependency — a small custom windower.
 *
 * ```jsx
 * <VirtualTable
 *   rows={orders}
 *   columns={[{ key: "id", header: "Order" }]}
 *   height={480}
 *   onRowActivate={(row) => openOrder(row)}
 *   ariaLabel="Orders"
 * />
 * ```
 */

/**
 * Rows rendered above and below the viewport.
 */
const OVERSCAN = 6;

/**
 * The index of the first visible row for a scroll offset.
 *
 * @param {number} scrollTop
 * @param {number} rowHeight
 * @returns {number}
 */
export function firstVisibleRow(scrollTop, rowHeight) {
  if (!rowHeight || rowHeight <= 0) return 0;
  return Math.max(0, Math.floor(scrollTop / rowHeight));
}

/**
 * The window [start, end) of rows to render.
 *
 * @param {number} scrollTop
 * @param {number} total
 * @param {number} rowHeight
 * @param {number} viewportHeight
 * @param {number} [overscan]
 * @returns {{start:number, end:number}}
 */
export function visibleWindow(scrollTop, total, rowHeight, viewportHeight, overscan = OVERSCAN) {
  const first = firstVisibleRow(scrollTop, rowHeight);
  const start = Math.max(0, first - overscan);
  const count = Math.ceil(viewportHeight / (rowHeight || 1)) + overscan * 2;
  const end = Math.min(total, start + count);
  return { start, end };
}

/**
 * The next active row index for a keyboard event, or null when the key is not
 * a navigation key.
 *
 * @param {string} key
 * @param {number} activeIndex
 * @param {number} total
 * @param {number} pageSize
 * @returns {number|null}
 */
export function nextRowIndex(key, activeIndex, total, pageSize) {
  const last = Math.max(0, total - 1);
  switch (key) {
    case "ArrowDown": return Math.min(activeIndex + 1, last);
    case "ArrowUp": return Math.max(activeIndex - 1, 0);
    case "PageDown": return Math.min(activeIndex + Math.max(1, pageSize), last);
    case "PageUp": return Math.max(activeIndex - Math.max(1, pageSize), 0);
    case "Home": return 0;
    case "End": return last;
    default: return null;
  }
}

/**
 * The virtual table.
 *
 * @param {object} props
 * @param {Array<object>} props.rows
 * @param {Array<{key:string, header:string, render?:Function, align?:string, width?:string, cellClassName?:string}>} props.columns
 * @param {string|Function} [props.rowKey]
 * @param {number} [props.height] the viewport height in pixels
 * @param {number} [props.rowHeight]
 * @param {(row:object, index:number)=>void} [props.onRowActivate]
 * @param {(row:object, index:number)=>void} [props.onRowClick]
 * @param {string} [props.ariaLabel]
 * @param {string} [props.emptyMessage]
 * @param {number} [props.initialActiveIndex]
 */
export default function VirtualTable({
  rows = [],
  columns = [],
  rowKey = "id",
  height = 480,
  rowHeight = 56,
  onRowActivate = null,
  onRowClick = null,
  ariaLabel = "Data table",
  emptyMessage = "Nothing to show",
  initialActiveIndex = 0,
  className,
}) {
  const listRef = useRef(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [activeIndex, setActiveIndex] = useState(initialActiveIndex);

  const total = rows.length;
  const { start, end } = useMemo(
    () => visibleWindow(scrollTop, total, rowHeight, height),
    [scrollTop, total, rowHeight, height]
  );
  const window = useMemo(() => rows.slice(start, end), [rows, start, end]);

  const resolveKey = useCallback(
    (row, index) => (typeof rowKey === "function" ? rowKey(row, index) : row?.[rowKey] ?? index),
    [rowKey]
  );

  /** Move the active row and scroll it into view. */
  const goTo = useCallback(
    (index, { scroll = true } = {}) => {
      if (!total) return;
      const bounded = Math.min(Math.max(0, index), total - 1);
      setActiveIndex(bounded);

      if (scroll && listRef.current) {
        const top = bounded * rowHeight;
        const bottom = top + rowHeight;
        const viewTop = listRef.current.scrollTop;
        const viewBottom = viewTop + listRef.current.clientHeight;

        if (top < viewTop) listRef.current.scrollTop = top;
        else if (bottom > viewBottom) {
          listRef.current.scrollTop = bottom - listRef.current.clientHeight;
        }
      }
    },
    [rowHeight, total]
  );

  // Focus follows the active row when it was moved with the keyboard.
  useEffect(() => {
    const element = listRef.current?.querySelector(`[data-row-index="${activeIndex}"]`);
    if (element && document.activeElement && listRef.current?.contains(document.activeElement)) {
      element.focus();
    }
  }, [activeIndex, scrollTop]);

  // Keep the active row inside the list when the rows shrink.
  useEffect(() => {
    if (activeIndex > total - 1) setActiveIndex(Math.max(0, total - 1));
  }, [activeIndex, total]);

  const onKeyDown = useCallback(
    (event) => {
      if (!total) return;

      const next = nextRowIndex(event.key, activeIndex, total, Math.floor(height / rowHeight));
      if (next !== null) {
        event.preventDefault();
        goTo(next);
        return;
      }
      if ((event.key === "Enter" || event.key === " ") && onRowActivate) {
        event.preventDefault();
        onRowActivate(rows[activeIndex], activeIndex);
      }
    },
    [activeIndex, goTo, height, onRowActivate, rowHeight, rows, total]
  );

  if (total === 0) {
    return (
      <div
        role="table"
        aria-label={ariaLabel}
        aria-rowcount={0}
        className={clsx(
          "flex items-center justify-center rounded-2xl border border-dashed border-restro-border-green p-10 text-sm text-restro-text",
          className
        )}
      >
        {emptyMessage}
      </div>
    );
  }

  return (
    <div
      className={clsx(
        "overflow-hidden rounded-2xl border border-restro-border-green bg-background",
        className
      )}
    >
      <div
        role="grid"
        aria-label={ariaLabel}
        aria-rowcount={total}
        className="w-full"
        onKeyDown={onKeyDown}
      >
        <div
          role="row"
          className="flex border-b border-restro-border-green bg-background text-xs font-semibold text-restro-text"
        >
          {columns.map((column, columnIndex) => (
            <div
              key={column.key}
              role="columnheader"
              aria-colindex={columnIndex + 1}
              style={column.width ? { width: column.width, flex: `0 0 ${column.width}` } : undefined}
              className={clsx(
                "px-4 py-3",
                column.align === "right" ? "text-right" : "text-left"
              )}
            >
              {column.header}
            </div>
          ))}
        </div>

        <div
          ref={listRef}
          onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
          style={{ height: `${height}px`, overflowY: "auto" }}
          className="relative"
        >
          <div style={{ height: `${total * rowHeight}px`, position: "relative" }}>
            {window.map((row, offset) => {
              const index = start + offset;
              const isActive = index === activeIndex;

              return (
                <div
                  key={String(resolveKey(row, index))}
                  data-row-index={index}
                  role="row"
                  aria-rowindex={index + 1}
                  aria-selected={isActive}
                  tabIndex={isActive ? 0 : -1}
                  onFocus={() => setActiveIndex(index)}
                  onClick={() => {
                    setActiveIndex(index);
                    if (onRowClick) onRowClick(row, index);
                  }}
                  onDoubleClick={() => onRowActivate && onRowActivate(row, index)}
                  style={{
                    position: "absolute",
                    top: `${index * rowHeight}px`,
                    left: 0,
                    right: 0,
                    height: `${rowHeight}px`,
                  }}
                  className={clsx(
                    "flex items-center border-b border-restro-border-green text-sm transition-colors",
                    isActive ? "bg-restro-green-10" : "hover:bg-restro-bg-gray/40",
                    onRowClick || onRowActivate ? "cursor-pointer" : "",
                    "focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-restro-green",
                    "motion-reduce:transition-none"
                  )}
                >
                  {columns.map((column, columnIndex) => (
                    <div
                      key={column.key}
                      role="gridcell"
                      aria-colindex={columnIndex + 1}
                      className={clsx(
                        "min-w-0 flex-1 truncate px-4",
                        column.align === "right" ? "text-right tabular-nums" : "text-left",
                        column.cellClassName
                      )}
                    >
                      {column.render
                        ? column.render(row, index)
                        : row?.[column.key] === null || row?.[column.key] === undefined
                          ? "—"
                          : String(row[column.key])}
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
