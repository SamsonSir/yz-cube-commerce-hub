'use client';
import type { ReactNode } from 'react';
import './ui.css';

/** An on/off setting that takes effect at once. */
export function Switch({ checked, onChange, label, disabled, children }: {
  checked: boolean; onChange: (on: boolean) => void; label: string; disabled?: boolean; children?: ReactNode;
}) {
  return (
    <label className="ui-switch">
      <input type="checkbox" role="switch" aria-label={label} checked={checked} disabled={disabled}
        onChange={(e) => onChange(e.target.checked)} />
      {children}
    </label>
  );
}
