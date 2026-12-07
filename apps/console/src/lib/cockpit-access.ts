'use client';
import {createContext, useContext} from 'react';

export type CockpitRole = 'admin' | 'operator' | 'finance';
export type CockpitIdentity = {
  email: string;
  role: CockpitRole;
  sales: boolean;
  commission: boolean;
  shops: string[];
  local: boolean;
};

export const CockpitIdentityContext = createContext<CockpitIdentity | null>(null);
export const useCockpitIdentity = () => useContext(CockpitIdentityContext);

export function canOpenWorkspace(identity: CockpitIdentity | null, section: string) {
  if (!identity) return false;
  if (identity.role === 'admin') return true;
  if (['ads', 'alerts', 'rules'].includes(section)) return true;
  if (section==='overview') return identity.sales || identity.commission;
  return identity.sales && ['sales', 'orders'].includes(section);
}
