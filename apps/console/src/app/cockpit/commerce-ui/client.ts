'use client';
import { createContext, useContext } from 'react';
import { api } from '@/lib/api';
import { requiredOriginals, supplyOriginals } from './original-upload';

// Two parts of a page asking for the same data at the same moment share one request.
const reading = new Map<string, Promise<unknown>>();
let activeShopId = '';
const SHOP_STORAGE_KEY = 'commerce-target-shop';

export function getActiveCommerceShop() {
  if (activeShopId) return activeShopId;
  if (typeof window !== 'undefined') {
    const fromUrl = new URLSearchParams(window.location.search).get('shop')?.trim();
    if (fromUrl) {
      activeShopId = fromUrl;
      return activeShopId;
    }
    try {
      const saved = window.sessionStorage.getItem(SHOP_STORAGE_KEY)?.trim();
      if (saved) {
        activeShopId = saved;
        return activeShopId;
      }
    } catch {
      /* ignore storage errors */
    }
  }
  return '';
}

export function setActiveCommerceShop(shopId: string) {
  const next = shopId.trim();
  if (activeShopId !== next) {
    activeShopId = next;
    reading.clear();
  }
  if (typeof window !== 'undefined') {
    try {
      if (next) window.sessionStorage.setItem(SHOP_STORAGE_KEY, next);
      else window.sessionStorage.removeItem(SHOP_STORAGE_KEY);
    } catch {
      /* ignore storage errors */
    }
  }
}

function withShopScope(endpoint: string) {
  const shop = getActiveCommerceShop();
  if (!shop || /[?&]shop=/.test(endpoint) || endpoint.includes('/images/')) return endpoint;
  return endpoint + (endpoint.includes('?') ? '&' : '?') + 'shop=' + encodeURIComponent(shop);
}

export function commerce<T = any>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const key = getActiveCommerceShop() + '::' + path;
  if (method !== 'GET' || body !== undefined) {
    // Reads started before a change must not be handed to anyone asking after it.
    reading.clear();
    return send<T>(path, method, body);
  }
  const shared = reading.get(key);
  if (shared) return shared.then(v => structuredClone(v) as T);
  const request = send<T>(path, method).finally(() => reading.delete(key));
  reading.set(key, request);
  return request;
}

async function send<T>(path: string, method: string, body?: unknown) {
  const rawEndpoint = '/cockpit/commerce' + (path && '/' + path.replace(/^\/+/, ''));
  const endpoint = withShopScope(rawEndpoint);
  const options = {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
  };
  try {
    return await api<T>(endpoint, options);
  } catch (error) {
    const needed = requiredOriginals(error);
    if (!needed || method === 'GET') throw error;
    await supplyOriginals(needed);
    // Preserve the user's current target shop when replaying after uploading shared catalog originals.
    const replayShop = getActiveCommerceShop() || needed.shop;
    const scoped = /[?&]shop=/.test(rawEndpoint)
      ? rawEndpoint
      : rawEndpoint + (rawEndpoint.includes('?') ? '&' : '?') + 'shop=' + encodeURIComponent(replayShop);
    return api<T>(scoped, options);
  }
}

/** Shopee's CDN serves a small preview with the _tn suffix; tables only need that. */
export function thumbUrl(key: string) {
  const src = assetUrl(key);
  return /^https:\/\/[^/]+\/file\/[\w-]+$/.test(src) ? src + '_tn' : src;
}

export function assetUrl(key: string) {
  if (/^https:\/\//.test(key)) {
    try {
      const src = new URL(key);
      return !src.port &&
        !src.username &&
        !src.password &&
        /(^|\.)(susercontent\.com|shopee\.ph|shopeemobile\.com)$/.test(src.hostname)
        ? src.href
        : '';
    } catch {
      return '';
    }
  }
  const hash = key?.split('/').pop() || '';
  return /^[\da-f]{64}$/.test(hash) ? '/api/v1/cockpit/commerce/images/' + hash : '';
}

export type AiStatus = {
  mode: 'offline' | 'live';
  source: 'none' | 'simulation' | 'listing' | 'cockpit';
  configured: boolean;
  planner: boolean;
  image: boolean;
  cutout: boolean;
};
const emptyAi: AiStatus = {
  mode: 'live',
  source: 'none',
  configured: false,
  planner: false,
  image: false,
  cutout: false,
};
export type CommerceShopOption = {
  id: string;
  name: string;
  region: string;
  isDefault?: boolean;
};

export type ShopInventoryMeta = {
  shopId: string;
  shopName: string;
  syncedAt: string;
  itemCount: number;
  modelCount: number;
  skuStyle?: {
    hasHistory: boolean;
    separator: string;
    cardFormat: string;
    noCardLabel: string;
    examples: string[];
  };
};

export const CommerceRole = createContext({
  shopId: '',
  shopName: '',
  shopBusinessLines: [] as string[],
  availableBusinessLines: ['3C安防', '收纳家居'] as string[],
  shops: [] as CommerceShopOption[],
  shopInventory: null as ShopInventoryMeta | null,
  syncingShop: false,
  selectShop: (_shopId: string) => {},
  syncShop: async () => {},
  admin: false,
  canOperate: false,
  simulated: false,
  liveWrite: false,
  ai: emptyAi,
});
export const useCommerceRole = () => useContext(CommerceRole);
