import './ui.css';

/** Where a multi-step dialog is: finished steps are ticked, the current one is filled. */
export function Steps({ steps, current }: { steps: string[]; current: number }) {
  return (
    <ol className="ui-steps">
      {steps.map((name, i) => (
        <li key={name} aria-current={i + 1 === current ? 'step' : undefined} data-done={i + 1 < current || undefined}>
          <span aria-hidden="true">{i + 1 < current ? '✓' : i + 1}</span>
          {name}
        </li>
      ))}
    </ol>
  );
}
