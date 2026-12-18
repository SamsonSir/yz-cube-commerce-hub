'use client';
import './ui.css';

export type SegmentedOption<T extends string> = { value: T; label: string; count?: number; disabled?: boolean };
/** One view among a few of the same list, e.g. 进行中 / 未开始 / 已结束. */
export function Segmented<T extends string>({ label, options, value, onChange, disabled }: {
  label: string; disabled?: boolean; options: SegmentedOption<T>[]; value: T; onChange: (value: T) => void;
}) {
  return (
    <div className="ui-segmented" role="group" aria-label={label}>
      {options.map((o) => (
        <button type="button" key={o.value} disabled={disabled || o.disabled} aria-pressed={o.value === value} onClick={() => onChange(o.value)}>
          {o.label}
          {o.count !== undefined && <span className="ui-count">{o.count}</span>}
        </button>
      ))}
    </div>
  );
}
