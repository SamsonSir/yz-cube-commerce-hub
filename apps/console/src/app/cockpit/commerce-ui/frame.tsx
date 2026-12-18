'use client';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { OriginalUploads } from './original-upload';
import { Shell } from '@/components/shell';
import { useCockpitIdentity } from '@/lib/cockpit-access';
import { api, errorMessage } from '@/lib/api';
import {
  commerce,
  CommerceRole,
  getActiveCommerceShop,
  setActiveCommerceShop,
  type AiStatus,
  type CommerceShopOption,
  type ShopInventoryMeta,
} from './client';

export function CommerceFrame({
  active,
  children,
}: {
  active: 'campaigns' | 'optimize' | 'publish' | 'products' | 'store-config';
  children: ReactNode;
}) {
  const pathname = usePathname();
  const identity = useCockpitIdentity();
  const [scope, setScope] = useState<{
    role: string;
    simulated: boolean;
    liveWrite: boolean;
    aiStatus: AiStatus;
    shop: { id: string; name: string; region: string };
    shops?: CommerceShopOption[];
    shopInventory?: ShopInventoryMeta | null;
    config?: { businessLines?: string[]; availableBusinessLines?: string[] };
  }>();
  const [error, setError] = useState('');
  const [version, setVersion] = useState(0);
  const [syncingShop, setSyncingShop] = useState(false);
  const [shopGroups, setShopGroups] = useState<{ id: string; name: string; shops: string[] }[]>([]);
  const [shopGroup, setShopGroup] = useState('');

  // Lock target-shop switching while editing an existing draft link so a draft cannot silently switch shops.
  const lockedToDraft = /^\/cockpit\/publish\/(?!new(?:\/|$))[^/]+/.test(pathname || '');

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const fromUrl = new URLSearchParams(window.location.search).get('shopGroup') || '';
    const saved = fromUrl || sessionStorage.getItem('commerce-shop-group') || '';
    setShopGroup(saved);
  }, []);

  useEffect(() => {
    if (!identity || identity.local) return;
    const controller = new AbortController();
    void api<{ groups: { id: string; name: string; shops?: string[] }[] }>('/cockpit/shop-groups?includeShops=1', {
      signal: controller.signal,
    })
      .then((res) => {
        if (controller.signal.aborted) return;
        const list = (res.groups || []).map((g) => ({ id: g.id, name: g.name, shops: g.shops || [] }));
        setShopGroups(list);
        setShopGroup((prev) => {
          if (prev && !list.some((g) => g.id === prev)) {
            sessionStorage.removeItem('commerce-shop-group');
            return '';
          }
          return prev;
        });
      })
      .catch(() => {
        if (!controller.signal.aborted) setShopGroups([]);
      });
    return () => controller.abort();
  }, [identity]);

  const selectShop = useCallback((nextShopId: string) => {
    if (!nextShopId || lockedToDraft) return;
    setActiveCommerceShop(nextShopId);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.set('shop', nextShopId);
      window.history.replaceState(window.history.state, '', url);
    }
    setScope(undefined);
    setVersion((v) => v + 1);
  }, [lockedToDraft]);

  const selectShopGroup = useCallback(
    (nextGroupId: string) => {
      if (lockedToDraft) return;
      setShopGroup(nextGroupId);
      if (typeof window !== 'undefined') {
        if (nextGroupId) sessionStorage.setItem('commerce-shop-group', nextGroupId);
        else sessionStorage.removeItem('commerce-shop-group');
        const url = new URL(window.location.href);
        if (nextGroupId) url.searchParams.set('shopGroup', nextGroupId);
        else url.searchParams.delete('shopGroup');
        window.history.replaceState(window.history.state, '', url);
      }
      if (!nextGroupId || !scope) return;
      const allShops = scope.shops?.length ? scope.shops : scope.shop ? [scope.shop] : [];
      const targetGroup = shopGroups.find((g) => g.id === nextGroupId);
      if (!targetGroup) return;
      const matching = allShops.filter((s) => targetGroup.shops.includes(s.id));
      if (matching.length > 0 && !matching.some((s) => s.id === scope.shop.id)) {
        selectShop(matching[0].id);
      }
    },
    [lockedToDraft, scope, selectShop, shopGroups],
  );

  const syncShop = useCallback(async () => {
    setSyncingShop(true);
    try {
      const res = await commerce<{
        shop: { id: string; name: string };
        syncedAt: string | null;
        itemCount: number;
        modelCount: number;
        skuStyle?: ShopInventoryMeta['skuStyle'];
      }>('/shop-catalog/sync', 'POST', {});
      setScope((prev) =>
        prev
          ? {
              ...prev,
              shopInventory: res.syncedAt
                ? {
                    shopId: res.shop.id,
                    shopName: res.shop.name,
                    syncedAt: res.syncedAt,
                    itemCount: res.itemCount,
                    modelCount: res.modelCount,
                    skuStyle: res.skuStyle,
                  }
                : prev.shopInventory,
            }
          : prev,
      );
      window.dispatchEvent(new CustomEvent('commerce-shop-synced', { detail: res.shop.id }));
    } finally {
      setSyncingShop(false);
    }
  }, []);

  useEffect(() => {
    let alive = true;
    const reload = () => {
      setScope(undefined);
      setVersion((v) => v + 1);
    };
    const models = (ev: Event) =>
      setScope((scope) => scope && { ...scope, aiStatus: (ev as CustomEvent<AiStatus>).detail });
    const scopeUpdated = (ev: Event) => {
      const next = (ev as CustomEvent<{ businessLines?: string[]; availableBusinessLines?: string[] }>).detail;
      setScope((prev) =>
        prev
          ? {
              ...prev,
              config: {
                ...prev.config,
                businessLines: next?.businessLines,
                availableBusinessLines: next?.availableBusinessLines ?? prev.config?.availableBusinessLines,
              },
            }
          : prev,
      );
    };
    window.addEventListener('commerce-models', models);
    window.addEventListener('commerce-scope-updated', scopeUpdated);
    window.addEventListener('cockpit-profile', reload);
    // Initialize from URL query if present before fetching scope
    getActiveCommerceShop();
    commerce('')
      .then((result) => {
        if (alive) {
          if (result?.shop?.id) setActiveCommerceShop(result.shop.id);
          setScope(result);
          setError('');
        }
      })
      .catch((e) => {
        // If cached shop is no longer valid/accessible, fall back to default shop once
        if (alive && getActiveCommerceShop()) {
          setActiveCommerceShop('');
          commerce('')
            .then((result) => {
              if (alive) {
                if (result?.shop?.id) setActiveCommerceShop(result.shop.id);
                setScope(result);
                setError('');
              }
            })
            .catch((err) => {
              if (alive) setError(errorMessage(err));
            });
          return;
        }
        if (alive) setError(errorMessage(e));
      });
    return () => {
      alive = false;
      window.removeEventListener('commerce-models', models);
      window.removeEventListener('commerce-scope-updated', scopeUpdated);
      window.removeEventListener('cockpit-profile', reload);
    };
  }, [version]);

  const shops = useMemo(() => (scope?.shops?.length ? scope.shops : scope?.shop ? [scope.shop] : []), [scope]);
  const activeGroup = useMemo(() => shopGroups.find((g) => g.id === shopGroup) || null, [shopGroup, shopGroups]);
  const visibleShops = useMemo(() => {
    if (!activeGroup) return shops;
    const filtered = shops.filter((s) => activeGroup.shops.includes(s.id));
    return filtered.length ? filtered : shops;
  }, [activeGroup, shops]);

  useEffect(() => {
    if (lockedToDraft || !scope || !activeGroup) return;
    const filtered = shops.filter((s) => activeGroup.shops.includes(s.id));
    if (filtered.length > 0 && !filtered.some((s) => s.id === scope.shop.id)) {
      selectShop(filtered[0].id);
    }
  }, [activeGroup, lockedToDraft, scope, selectShop, shops]);

  return (
    <Shell
      cockpit
      email={identity?.email || ''}
      active={active}
      headerContext={
        scope && (
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
            {shopGroups.length > 0 && !lockedToDraft && (
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
                <span>店铺组</span>
                <select
                  aria-label="店铺组"
                  data-testid="commerce-shop-group"
                  value={shopGroup}
                  onChange={(e) => selectShopGroup(e.target.value)}
                  style={{ height: 28, padding: '0 8px', borderRadius: 6, fontSize: 13 }}
                >
                  <option value="">全部店铺组</option>
                  {shopGroups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {visibleShops.length > 1 && !lockedToDraft ? (
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
                <span>目标店铺</span>
                <select
                  aria-label="目标店铺"
                  data-testid="commerce-target-shop"
                  value={scope.shop.id}
                  onChange={(e) => selectShop(e.target.value)}
                  style={{ height: 28, padding: '0 8px', borderRadius: 6, fontSize: 13 }}
                >
                  {visibleShops.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.region})
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <span
                style={{ fontSize: 12, whiteSpace: 'nowrap' }}
                title={lockedToDraft ? '草稿已锁定此目标店铺' : undefined}
              >
                {lockedToDraft ? '目标店铺：' : ''}
                {scope.shop.name} · {scope.shop.region}
              </span>
            )}
            {['operator', 'admin'].includes(scope.role) && !lockedToDraft && (
              <button
                type="button"
                disabled={syncingShop}
                title={
                  scope.shopInventory
                    ? `上次同步：${new Date(scope.shopInventory.syncedAt).toLocaleString()}（${scope.shopInventory.itemCount} 个链接 / ${scope.shopInventory.modelCount} 个规格）`
                    : `同步 ${scope.shop.name} 在售商品与规格货号`
                }
                onClick={() => void syncShop().catch(() => {})}
                style={{
                  height: 28,
                  minHeight: 28,
                  padding: '0 10px',
                  fontSize: 12,
                  whiteSpace: 'nowrap',
                  border: '1px solid #d9cfc5',
                  borderRadius: 6,
                  background: '#fffdfa',
                  color: '#292524',
                }}
              >
                {syncingShop
                  ? '同步在售中…'
                  : scope.shopInventory
                    ? `同步在售 (${scope.shopInventory.itemCount})`
                    : '同步在售'}
              </button>
            )}
          </div>
        )
      }
    >
      {scope ? (
        <CommerceRole.Provider
          value={{
            shopId: scope.shop.id,
            shopName: scope.shop.name,
            shopBusinessLines: scope.config?.businessLines ?? [],
            availableBusinessLines: scope.config?.availableBusinessLines?.length
              ? scope.config.availableBusinessLines
              : ['3C安防', '收纳家居'],
            shops,
            shopInventory: scope.shopInventory ?? null,
            syncingShop,
            selectShop,
            syncShop,
            simulated: scope.simulated,
            liveWrite: scope.liveWrite,
            ai: scope.aiStatus,
            admin: scope.role === 'admin',
            canOperate: ['operator', 'admin'].includes(scope.role),
          }}
        >
          <OriginalUploads key={scope.shop.id} shop={scope.shop.id} />
          <div key={scope.shop.id}>{children}</div>
        </CommerceRole.Provider>
      ) : error ? (
        <div className="message error" role="alert">
          {error} <button onClick={() => setVersion((v) => v + 1)}>重试</button>
        </div>
      ) : (
        <p role="status">正在读取店铺…</p>
      )}
    </Shell>
  );
}
