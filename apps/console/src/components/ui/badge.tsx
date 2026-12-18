import type { ReactNode } from 'react';
import './ui.css';

export type BadgeTone = 'neutral' | 'good' | 'warn' | 'danger' | 'wine' | 'info';
/** A short state word next to a name, in the project's .badge look. */
export function Badge({ tone = 'neutral', children }: { tone?: BadgeTone; children: ReactNode }) {
  return <span className={tone === 'neutral' ? 'badge' : 'badge ' + tone}>{children}</span>;
}
