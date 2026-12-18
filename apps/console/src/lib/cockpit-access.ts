'use client';
import {createContext, useContext} from 'react';

export type CockpitRole = 'admin' | 'operator' | 'finance';
export type CockpitIdentity = {
  email: string;
  role: CockpitRole;
  groupManager?: boolean;
  managedGroups?: string[];
  sales: boolean;
  commission: boolean;
  shops: string[];
  local: boolean;
  hiddenMenus?: string[];
};

export const CockpitIdentityContext = createContext<CockpitIdentity | null>(null);
export const useCockpitIdentity = () => useContext(CockpitIdentityContext);

export const analyticsMenus = {overview:'经营概览',sales:'店铺经营分析',orders:'订单与退款',marketing:'营销费用',ads:'广告监控',alerts:'预警中心',rules:'预警规则'};
export const commerceMenus = {publish:'上架工作台',products:'商品库',campaigns:'营销活动',optimize:'链接优化','store-config':'店铺配置'};
export const memberMenus = {...analyticsMenus, ...commerceMenus};

export function canOpenWorkspace(identity: CockpitIdentity | null, section: string) {
  if (!identity) return false;
  if (identity.role === 'admin') return true;
  if (['shops', 'users'].includes(section)) return !!identity.groupManager;
  if (identity.hiddenMenus?.includes(section)) return false;
  if (['publish','products','campaigns','store-config','optimize'].includes(section)) return identity.shops.length > 0;
  if (['ads', 'alerts', 'rules'].includes(section)) return true;
  if ((section==='overview'||section==='marketing')) return identity.sales || identity.commission;
  return identity.sales && ['sales', 'orders'].includes(section);
}
