import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { matchesTransaction, type TransactionFilters } from '../shared/filters.ts';
import { usdCents, type Transaction } from '../shared/money.ts';
import { bindContextSource } from './context-drag.ts';
import { conversionDetail } from './transaction-metadata.ts';
import { describeFilters, getStored, icon, localDateTime, money, putStored } from './ui.ts';

const pageSizes = [7, 25, 50, 100];
const defaultPageSize = 25;
const rowBatch = 20;
const integer = new Intl.NumberFormat('en-US');
const textOrder = new Intl.Collator('en-US', { numeric: true, sensitivity: 'base' });
const sortStorageKey = 'salesroom.transactionSort';
const pageSizeKey = 'salesroom.transactionPageSize.v2';
const legacyPageSizeKey = 'salesroom.transactionPageSize';
const columns = {
  date: { label: 'Date & time', ascending: 'Oldest first', descending: 'Newest first' },
  customer: { label: 'Client Name', ascending: 'Client name A–Z', descending: 'Client name Z–A' },
  amount: { label: 'Amount', ascending: 'Lowest amount first', descending: 'Highest amount first' },
  region: { label: 'Region', ascending: 'Region A–Z', descending: 'Region Z–A' },
  rep: { label: 'Sales Rep', ascending: 'Sales rep A–Z', descending: 'Sales rep Z–A' },
} as const;

type Column = keyof typeof columns;
type Sort = { column: Column; direction: 'ascending' | 'descending' };
type View = { rows: readonly Transaction[] | null; filters: TransactionFilters; filteredByJulie: boolean; chatReturn: 'new' | 'used' | null };
type SaleContext = { question: string; scope: string; label: string; icon: 'briefcase'; transactionId: string };
type Actions = {
  onFilter: (filters: TransactionFilters) => void;
  onAsk: (context: SaleContext) => void;
  onReady: () => void;
  onReturnToChat: () => void;
};

const defaultSort: Sort = { column: 'date', direction: 'descending' };
const columnOrder = Object.keys(columns) as Column[];
const reverse = (direction: Sort['direction']) => direction === 'ascending' ? 'descending' : 'ascending';

function storedSort(): Sort {
  const saved = getStored(localStorage, sortStorageKey, defaultSort);
  return Object.hasOwn(columns, saved?.column) && ['ascending', 'descending'].includes(saved.direction)
    ? saved : defaultSort;
}

function orderedRows(rows: View['rows'], filters: TransactionFilters, { column, direction }: Sort) {
  const sign = direction === 'ascending' ? 1 : -1;
  return (rows ?? []).filter(row => matchesTransaction(row, filters)).sort((a, b) => {
    const comparison = column === 'amount' ? usdCents(a) - usdCents(b)
      : column === 'date' ? a.date.localeCompare(b.date) : textOrder.compare(a[column], b[column]);
    return sign * comparison || b.date.localeCompare(a.date);
  });
}

export function transactionTablePreview(rows: View['rows'], filters: TransactionFilters) {
  return rows ? orderedRows(rows, filters, storedSort()).slice(0, 3) : null;
}

function Icon({ name, className }: { name: string; className?: string }) {
  return <span data-icon={name} className={className} aria-hidden="true" dangerouslySetInnerHTML={{ __html: icon(name) }} />;
}

function saleContext(row: Transaction, label: string, includeDate: boolean): SaleContext {
  const date = includeDate ? ` on ${row.date.slice(0, 10)}` : '';
  return {
    question: 'Show transactions', scope: ` for ${row.customer} in ${row.region}${date}`,
    label, icon: 'briefcase', transactionId: row.id,
  };
}

function TransactionRow({ row, index, onAsk }: { row: Transaction; index: number; onAsk: Actions['onAsk'] }) {
  return (
    <tr data-sale-index={index}>
      <td className="table-date"><time dateTime={row.date} title={row.date}>{localDateTime(row.date)}</time></td>
      <td className="customer-cell">
        <button type="button" className="customer-context ds-focus" title={`Ask chat about ${row.customer}`}
          onClick={() => onAsk(saleContext(row, row.customer, false))}>{row.customer}</button>
      </td>
      <td className="numeric amount-cell" title={conversionDetail(row)}>{money(row.amountCents, row.currency, 2)} <small>{row.currency}</small></td>
      <td><span className="region-tag" data-region={row.region}>{row.region}</span> <small>{row.country}</small></td>
      <td className="rep-cell">{row.rep}</td>
    </tr>
  );
}

function TransactionTable({ rows, filters, filteredByJulie, chatReturn, onFilter, onAsk, onReady, onReturnToChat }: View & Actions) {
  const [sort, setSort] = useState(storedSort);
  const [pageSize, setPageSize] = useState(() => {
    const legacy = getStored<number>(localStorage, legacyPageSizeKey, defaultPageSize);
    const size = getStored<number>(localStorage, pageSizeKey, legacy === 7 ? defaultPageSize : legacy);
    return pageSizes.includes(size) ? size : defaultPageSize;
  });
  const [page, setPage] = useState(0);
  const [visibleRows, setVisibleRows] = useState(rowBatch);
  const viewport = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLTableSectionElement>(null);
  const chips = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const restoreFilterFocus = useRef(false);
  const ordered = useMemo(() => orderedRows(rows, filters, sort), [rows, filters, sort]);
  const parts = describeFilters(filters);
  const pageCount = Math.max(1, Math.ceil(ordered.length / pageSize));
  const currentPage = Math.min(page, pageCount - 1);
  const start = currentPage * pageSize;
  const pageRows = useMemo(() => ordered.slice(start, start + pageSize), [ordered, start, pageSize]);
  const loaded = rows !== null;
  useLayoutEffect(() => {
    if (loaded) onReady();
  }, [loaded, onReady]);

  const count = integer.format(ordered.length);
  const countLabel = `${count}${parts.length ? ' matching' : ''} transactions`;
  const sortLabel = columns[sort.column][sort.direction];
  const otherSortLabel = columns[sort.column][reverse(sort.direction)].toLowerCase();

  function resetRows(nextPage: number) {
    setPage(nextPage);
    setVisibleRows(rowBatch);
    if (viewport.current) viewport.current.scrollTop = 0;
  }

  useLayoutEffect(() => {
    resetRows(0);
    if (restoreFilterFocus.current) {
      restoreFilterFocus.current = false;
      (chips.current?.querySelector('button') ?? heading.current)?.focus();
    }
  }, [filters]);

  useLayoutEffect(() => {
    if (page !== currentPage) resetRows(currentPage);
  }, [page, currentPage]);

  function revealRows() {
    const scroll = viewport.current;
    if (scroll && scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 96) {
      setVisibleRows(visible => Math.max(visible, Math.min(visible + rowBatch, pageRows.length)));
    }
  }

  useLayoutEffect(() => {
    const scroll = viewport.current;
    const observer = new ResizeObserver(revealRows);
    if (scroll) observer.observe(scroll);
    return () => observer.disconnect();
  }, [pageRows.length]);

  useLayoutEffect(() => {
    const tableBody = body.current;
    if (!tableBody) return;
    return bindContextSource(tableBody, (target: Element) => {
      const row = pageRows[Number(target.closest('tr')?.dataset.saleIndex)];
      if (!row) return null;
      const label = target.closest('td:not(.customer-cell)')?.textContent?.trim() || row.customer;
      return saleContext(row, label, true);
    }, onAsk);
  }, [onAsk, pageRows]);

  function changeSort(column: Column) {
    const direction = column === sort.column ? reverse(sort.direction)
      : column === 'date' || column === 'amount' ? 'descending' : 'ascending';
    const next = { column, direction } satisfies Sort;
    setSort(next);
    putStored(localStorage, sortStorageKey, next);
    resetRows(0);
  }

  function removeFilter(keys: readonly string[]) {
    restoreFilterFocus.current = true;
    onFilter(Object.fromEntries(Object.entries(filters).filter(([key]) => !keys.includes(key))));
  }

  const summary = filteredByJulie
    ? countLabel + (parts.length ? ' · Filtered by Julie' : ' · Julie cleared the filters')
    : countLabel;
  return (
    <>
      <div className="card-header table-heading" data-panel-handle>
        <div className="transactions-heading-group">
          <h2 id="transactions-heading" className="ds-focus" data-panel-handle data-help-topic="the transaction table"
            aria-describedby="panel-order-help" tabIndex={0} ref={heading}>Transactions</h2>
          <span className="table-count" id="table-count" aria-hidden="true" hidden={!rows} data-tooltip={countLabel}>
            <Icon name="table" /><span id="table-count-value">{count}</span>
          </span>
          <button id="table-sort-order" className="icon-button ds-focus table-sort-order" type="button"
            aria-label={`Sort order: ${sortLabel}`} data-sort-direction={sort.direction}
            data-tooltip={`${sortLabel}. Switch to ${otherSortLabel}.`} onClick={() => changeSort(sort.column)}>
            <Icon name="arrow-up" />
          </button>
          <p className="visually-hidden" id="table-summary" role="status">{rows ? summary : 'Loading transactions…'}</p>
        </div>
        {chatReturn && <button className="icon-button ds-focus table-chat-return" type="button" aria-label="Back to Chat"
          data-tooltip="Back to Chat" data-first-use={chatReturn === 'new' ? '' : undefined} onClick={onReturnToChat}>
          <Icon name="undo" />
        </button>}
      </div>
      <div className="filters" id="active-filters" role="group" aria-label="Active transaction filters" hidden={!rows || !parts.length}>
        <div id="filter-chips" ref={chips}>
          {parts.map(({ keys, label }) => (
            <button key={keys.join(',')} className="filter-chip ds-focus" type="button" data-filter-keys={keys.join(',')}
              aria-label={`Remove filter ${label}`} onClick={() => removeFilter(keys)}>
              <span>{label}</span><Icon name="close" />
            </button>
          ))}
        </div>
        <button className="icon-button ds-focus" id="clear-filters" type="button" aria-label="Clear filters"
          data-tooltip="Clear filters" onClick={() => { onFilter({}); heading.current?.focus(); }}>
          <Icon name="filter-clear" />
        </button>
      </div>
      <div className="table-scroll" role="region" aria-label="Sales transactions"
        tabIndex={0} ref={viewport} onScroll={revealRows}>
        <table>
          <thead><tr>
            {columnOrder.map(column => {
              const direction = sort.column === column ? sort.direction : undefined;
              return (
                <th scope="col" key={column} aria-sort={direction} className={column === 'amount' ? 'numeric' : undefined}>
                  <button className="table-sort-header ds-focus" type="button" data-sort-column={column}
                    data-sort-direction={direction} data-tooltip={column === 'amount' ? 'Sort by USD equivalent' : undefined}
                    onClick={() => changeSort(column)}>{columns[column].label} <Icon name="arrow-up" /></button>
                </th>
              );
            })}
          </tr></thead>
          <tbody id="transaction-rows" ref={body}>
            {pageRows.slice(0, visibleRows).map((row, index) => <TransactionRow key={row.id} row={row} index={index} onAsk={onAsk} />)}
            {rows && !pageRows.length && <tr><td className="empty-table" colSpan={columnOrder.length}>No transactions match these filters.</td></tr>}
          </tbody>
        </table>
        {loaded && <div className="table-empty-rows" aria-hidden="true" />}
      </div>
      <footer className="pagination">
        <span id="page-count" role="status">{rows && (ordered.length ? `${start + 1}–${start + pageRows.length} of ${count}` : '0 transactions')}</span>
        <div>
          <label htmlFor="transactions-page-size">Rows per page</label>
          <span className="select-field">
            <select className="ds-field ds-focus" id="transactions-page-size" value={pageSize} disabled={!rows}
              onChange={event => {
                const size = Number(event.target.value);
                setPageSize(size);
                putStored(localStorage, pageSizeKey, size);
                resetRows(0);
              }}>
              {pageSizes.map(size => <option key={size} value={size}>{size}</option>)}
            </select>
            <Icon name="chevron-down" className="select-chevron" />
          </span>
          <button type="button" className="icon-button ds-focus" id="previous-page" aria-label="Previous page"
            disabled={currentPage === 0} onClick={() => resetRows(currentPage - 1)}><Icon name="chevron-left" /></button>
          <button type="button" className="icon-button ds-focus" id="next-page" aria-label="Next page"
            disabled={currentPage >= pageCount - 1} onClick={() => resetRows(currentPage + 1)}><Icon name="chevron-right" /></button>
        </div>
      </footer>
    </>
  );
}

export function mountTransactionTable(element: HTMLElement, actions: Actions, initial: View) {
  const root = createRoot(element);
  const render = (view: View) => root.render(<TransactionTable {...actions} {...view} />);
  flushSync(() => render(initial));
  return render;
}
