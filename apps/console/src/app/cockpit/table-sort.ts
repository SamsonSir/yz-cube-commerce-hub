export type Column<Row> = {
  label: string;
  key?: string;
  value?: (row: Row) => number | null | undefined;
};

export function sortRows<Row>(rows: Row[], value: Column<Row>['value'], ascending: boolean) {
  if (!value) return rows;
  return [...rows].sort((a, b) => {
    const left = value(a), right = value(b);
    if (left == null || !Number.isFinite(left)) return right == null || !Number.isFinite(right) ? 0 : 1;
    if (right == null || !Number.isFinite(right)) return -1;
    return ascending ? left - right : right - left;
  });
}

export function readTableSort(value: string | null, initial: string) {
  if (value && (value[0] === '+' || value[0] === '-') && value.length > 1) {
    return {column: value.slice(1), ascending: value[0] === '+'};
  }
  return {column: initial, ascending: false};
}
