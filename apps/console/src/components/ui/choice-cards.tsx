'use client';
import './ui.css';

export type Choice<T extends string> = { value: T; title: string; description: string; disabled?: boolean };
/** A few exclusive options that each need a sentence of explanation. */
export function ChoiceCards<T extends string>({ label, options, value, onChange }: {
  label: string; options: Choice<T>[]; value: T; onChange: (value: T) => void;
}) {
  return (
    <div className="ui-choices" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <label key={o.value} className="ui-choice">
          <input type="radio" name={label} checked={o.value === value} disabled={o.disabled} onChange={() => onChange(o.value)} />
          <strong>{o.title}</strong>
          <small>{o.description}</small>
        </label>
      ))}
    </div>
  );
}
