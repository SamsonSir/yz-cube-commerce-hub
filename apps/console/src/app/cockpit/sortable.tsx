'use client';
import {useEffect, useState} from 'react';
import {readTableSort, sortRows, type Column} from './table-sort';
import styles from './cockpit.module.css';

export function useSortedTable<Row>(rows: Row[], columns: Column<Row>[], options: {parameter:string; initial?:string; resetPage?:()=>void}) {
  const {parameter, initial = '', resetPage} = options;
  const [sort, setSort] = useState(() => readTableSort(null, initial));
  useEffect(() => {
    const restore = () => setSort(readTableSort(new URLSearchParams(window.location.search).get(parameter), initial));
    restore();
    window.addEventListener('popstate', restore);
    return () => window.removeEventListener('popstate', restore);
  }, [parameter, initial]);
  const sorted = sortRows(rows, columns.find(c => (c.key ?? c.label) === sort.column)?.value, sort.ascending);
  const header = columns.map(column => {
    const key = column.key ?? column.label;
    const active = sort.column === key;
    const direction = active ? (sort.ascending ? 'ascending' : 'descending') : undefined;
    return <th key={column.label} className={column.label === '操作' ? 'actions-column' : undefined} aria-sort={column.value ? direction : undefined}>
      {column.value ? <button type="button" className={styles.sortButton} onClick={() => {
        const ascending = active && !sort.ascending;
        const url = new URL(window.location.href);
        url.searchParams.set(parameter, (ascending ? '+' : '-') + key);
        window.history.replaceState(window.history.state, '', url);
        setSort({column: key, ascending});
        resetPage?.();
      }}>{column.label} <span aria-hidden="true">{active ? (sort.ascending ? '↑' : '↓') : '↕'}</span></button> : column.label}
    </th>;
  });
  return {sorted, header};
}
