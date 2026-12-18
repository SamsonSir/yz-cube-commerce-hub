import { applyMarketing, discountConflicts, type MarketingPlan } from './cockpit-marketing-platform';
import type { Job, Step } from './cockpit-commerce-types';
export type { Job, Step } from './cockpit-commerce-types';
import { randomUUID } from 'node:crypto';
import { CommerceStore } from './cockpit-catalog-store';
import { digest, fail } from './cockpit-catalog';
import {
  marketSnapshot,
  ScheduledPromotion,
  voucherDetail,
  type Data,
  type Platform,
} from './cockpit-publish-platform';
import { variation, type Listing } from './cockpit-publish-matrix';
export { publishProgress } from './cockpit-publish-receipts';
import { buyerPrices, syncVoucher, writeDiscount } from './cockpit-publish-receipts';
import { resolveDiscount, boundDiscount, checkDiscount } from './cockpit-publish-activity';
import { boundVoucher, resolveVoucher, voucherDisabledReason, voucherForReceipt } from './cockpit-publish-voucher';
import { PlatformWriteError } from './shopee-client';

type Env = {
  shop?: string;
  liveShop?: string;
  allowedLiveShop?: (shop: string) => boolean;
  platform: (j: Job, purpose?: 'publish', actor?: string) => Platform;
  image: (j: Job, key: string) => Promise<string>;
  activeShopVouchers?: (job: Job) => Promise<number[]>;
  marketLimits?: (shop: string) => Promise<{ ratio?: number; count?: number } | undefined>;
  now?: () => number;
  interval?: number;
  /** Called after each run so cached shop campaign and listing reads can be refreshed. */
  settled?: (job: Job) => void;
};
export class PublishQueue {
  constructor(
    readonly store: CommerceStore,
    private env: Env,
  ) {}
  save(j: Job) {
    this.store.put('job', j.id, j);
  }
  enqueue(
    key: string,
    actor: string,
    draft: Listing,
    cover: string,
    gallery: string[],
    details: string[],
    onEnqueued?: (job: Job) => void,
  ) {
    if (!/^[a-zA-Z0-9-]{12,80}$/.test(key)) fail('发布单缺少提交编号');
    return this.store.transaction(() => {
      const prev = this.store.get<Job>('job', key);
      if (prev) {
        if (JSON.stringify(prev.draft) !== JSON.stringify(draft) || prev.actor !== actor ||
            prev.cover !== cover || JSON.stringify(prev.gallery) !== JSON.stringify(gallery) ||
            JSON.stringify(prev.details) !== JSON.stringify(details))
          fail('提交编号已绑定其他发布单');
        return prev;
      }
      const fingerprint = digest(JSON.stringify([actor, draft, cover, gallery, details]));
      const existing = this.store.get<string>('submission', fingerprint);
      if (existing) {
        const j = this.store.get<Job>('job', existing);
        if (j) return j;
      }
      const liveMode = !!(this.env.liveShop || this.env.allowedLiveShop);
      const job: Job = {
        id: key,
        marker: 'CAB-' + randomUUID(),
        ...(liveMode ? { confirmedLiveShop: draft.shop } : {}),
        actor,
        draft,
        groupId: draft.category,
        receipts: {},
        step: 'prepare',
        status: 'queued',
        images: {},
        cover,
        gallery,
        details,
        models: {},
        voucherIds: [],
        start: this.now(),
        next: this.now(),
        error: '',
        log: [],
      };
      this.save(job);
      this.store.put('submission', fingerprint, job.id);
      onEnqueued?.(job);
      return job;
    });
  }
  private isAllowedLiveShop(shop: string) {
    if (this.env.allowedLiveShop) return this.env.allowedLiveShop(shop);
    if (this.env.liveShop) return shop === this.env.liveShop;
    return true;
  }
  private checkTarget(j: Job) {
    const liveMode = !!(this.env.liveShop || this.env.allowedLiveShop);
    if (liveMode && (!j.confirmedLiveShop || j.confirmedLiveShop !== j.draft.shop || !this.isAllowedLiveShop(j.draft.shop)))
      fail('发布单缺少此真实店铺的确认记录');
  }
  private now() {
    return this.env.now?.() ?? Date.now();
  }
  async tick() {
    const liveMode = !!(this.env.liveShop || this.env.allowedLiveShop);
    for (const j of this.store.list<Job>('job'))
      if (
        (!liveMode || (j.confirmedLiveShop === j.draft.shop && this.isAllowedLiveShop(j.draft.shop))) &&
        (!this.env.shop || this.env.allowedLiveShop || j.draft.shop === this.env.shop) &&
        ['queued', 'running', 'waiting'].includes(j.status) &&
        j.next <= this.now()
      )
        await this.run(j.id, true).catch(() => {});
  }
  async run(id: string, scheduled = false, actor?: string) {
    const initial = this.store.get<Job>('job', id) || fail('发布单不存在');
    return this.store.exclusive('shop/' + initial.draft.shop, async () => {
      const j = this.store.get<Job>('job', id)!;
      this.checkTarget(j);
      if (j.status === 'done' || (scheduled && (j.status === 'failed' || j.next > this.now()))) return j;
      if (actor && j.status === 'failed') j.retryActor = actor;
      const p = this.env.platform(j, 'publish', j.retryActor),
        d = j.draft,
        rows = d.rows.filter((r) => r.enabled);
      const move = (step: Step, message: string) => {
        j.step = step;
        j.log.push(message);
        delete j.attempt;
        this.save(j);
      };
      const once = async (label: string, path: string, body: Data) => {
        if (j.attempt === label) fail('上次提交结果尚未确认，请稍后回读原任务');
        j.attempt = label;
        this.save(j);
        try {
          return await p.post(path, body);
        } catch (e) {
          if (e instanceof PlatformWriteError && !e.uncertain) {
            delete j.attempt;
            this.save(j);
          }
          throw e;
        }
      };
      const resumeCreate = j.step === 'create';
      try {
        j.status = 'running';
        j.error = '';
        this.save(j);
        const imageKeys = new Set(
          [j.cover, ...j.gallery, ...j.details, ...rows.map((r) => r.image)].filter(Boolean),
        );
        if (j.step === 'prepare') {
          if (!j.cover || new Set([j.cover, ...j.gallery]).size > 9)
            fail('请选择主图，主图与详情图合计最多 9 张');
          const { logistics } = await marketSnapshot(p, d, await this.env.marketLimits?.(d.shop));
          j.logisticInfo = logistics;
          if (d.discount != null && d.promotionMode !== 'original') {
            const actualId = boundDiscount(this.store, d.shop, d.discount);
            if (actualId) {
              await checkDiscount(p, actualId, this.now());
            } else if (!d.discountPlan || d.discountPlan.id !== d.discount ||
                d.discountPlan.start > this.now()/1000 || d.discountPlan.end <= this.now()/1000) {
              fail('请选择有效的默认折扣活动');
            }
          }
          for (const localId of new Set(d.vouchers)) {
            const id = boundVoucher(this.store, d.shop, localId);
            if (!id) {
              if (!d.voucherPlans?.some((v) => v.id === localId && v.start <= this.now()/1000 && v.end > this.now()/1000))
                fail('优惠券计划已到期或缺少配置');
              continue;
            }
            const v = await voucherDetail(p, id);
            if (![1, 2].includes(v.voucher_type))
              fail('所选优惠券已到期或类型不支持');
            if (d.voucherTypes?.[localId] && d.voucherTypes[localId] !== v.voucher_type)
              fail('优惠券适用范围回读不一致');
          }
          for (const key of imageKeys) {
            if (!j.images[key]) j.images[key] = await this.env.image(j, key);
            this.save(j);
          }
          move('create', '店铺类目、物流、价格及素材已核对');
        }
        if (j.step === 'create') {
          if (j.attempt === 'create') {
            for (const status of ['UNLIST', 'REVIEWING', 'NORMAL']) {
              let offset = 0;
              for (let page = 0; page < 100 && !j.item; page++) {
                const list = await p.get('product/get_item_list', {
                  item_status: status,
                  page_size: 50,
                  offset,
                });
                const ids = (list.item || []).map((r: Data) => r.item_id);
                if (ids.length) {
                  const base = await p.get('product/get_item_base_info', {
                    item_id_list: ids.join(','),
                  });
                  const matches = base.item_list.filter((v: Data) => v.item_sku === j.marker);
                  if (matches.length > 1) fail('幂等标记对应多个商品，请核对');
                  j.item = matches[0]?.item_id;
                }
                if (
                  !list.has_next_page ||
                  !Number.isInteger(list.next_offset) ||
                  list.next_offset <= offset
                )
                  break;
                offset = list.next_offset;
              }
              if (j.item) break;
            }
          }
          if (!j.item) {
            if (resumeCreate || !j.logisticInfo) {
              j.logisticInfo = (await marketSnapshot(p, d, await this.env.marketLimits?.(d.shop))).logistics;
            }
            if (resumeCreate) {
              for (const key of imageKeys) {
                j.images[key] = await this.env.image(j, key);
                this.save(j);
              }
            }
            const response = await once('create', 'product/add_item', {
              item_status: 'UNLIST',
              item_name: d.name,
              description: d.description,
              item_sku: j.marker,
              category_id: d.categoryId,
              brand: { brand_id: 0, original_brand_name: 'NoBrand' },
              condition: 'NEW',
              attribute_list: d.attributes,
              weight: Math.max(...rows.map((r) => r.weight!)),
              original_price: rows[0].original,
              seller_stock: [{ stock: 0 }],
              ...(d.dimension ? { dimension: d.dimension } : {}),
              logistic_info: j.logisticInfo,
              image: { image_id_list: [...new Set([j.cover, ...j.gallery].map((k) => j.images[k]))] },
              ...(j.details.length
                ? {
                    description_type: 'extended',
                    description_info: {
                      extended_description: {
                        field_list: [
                          { field_type: 'text', text: d.description },
                          ...j.details.map((k) => ({
                            field_type: 'image',
                            image_info: { image_id: j.images[k] },
                          })),
                        ],
                      },
                    },
                  }
                : {}),
            });
            if (!Number.isSafeInteger(response.item_id) || response.item_id <= 0)
              fail('平台建品结果未确认，请回读原任务');
            j.item = response.item_id;
          }
          j.receipts ??= {};
          j.receipts.logistics = j.logisticInfo?.map((row) => row.logistic_id);
          move('variants', '已锁定未上架商品 ' + j.item);
        }
        const item = j.item!,
          base = async () => {
            const r = await p.get('product/get_item_base_info', { item_id_list: String(item) });
            const v = r.item_list?.find((x: Data) => x.item_id === item && x.item_sku === j.marker);
            if (!v) fail('远端商品编号与任务标记不一致');
            return v;
          };
        if (j.step === 'variants') {
          const expected = variation(rows, item, j.images, d.tierNames),
            read = () => p.get('product/get_model_list', { item_id: item });
          const findModel = (r: Data, e: typeof expected.model[number]) => r.model.find(
            (x: Data) => x.model_sku === e.model_sku &&
              JSON.stringify(x.tier_index) === JSON.stringify(e.tier_index),
          );
          const modelMismatch = (r: Data, expected: ReturnType<typeof variation>, rows: Listing['rows']) => {
            const tiers = r.standardise_tier_variation;
            if (!Array.isArray(tiers) || tiers.length !== expected.standardise_tier_variation.length ||
                expected.standardise_tier_variation.some((tier, i) => {
                  const actual = tiers[i];
                  return actual?.variation_name !== tier.variation_name ||
                    actual.variation_option_list?.length !== tier.variation_option_list.length ||
                    tier.variation_option_list.some((option, k) => {
                      const seen = actual.variation_option_list[k];
                      return seen?.variation_option_name !== option.variation_option_name || seen?.image_id !== option.image_id;
                    });
                }))
              return '买家规格名称或图片回读不一致';
            if (!Array.isArray(r.model) || r.model.length !== rows.length) return '规格数量回读不一致';
            for (const e of expected.model) {
              const v = findModel(r, e);
              const stock = v?.stock_info_v2?.seller_stock ?? v?.seller_stock ?? v?.stock_info;
              if (
                !v?.model_id ||
                (v.price_info?.[0]?.original_price ?? v.original_price) !== e.original_price ||
                !Array.isArray(stock) ||
                stock.reduce((s: number, x: Data) => s + Number(x.stock ?? x.normal_stock), 0) !==
                  e.seller_stock[0].stock
              )
                return '规格、原价或库存回读不一致 ' + e.model_sku;
            }
          };
          const matchesModels = (r: Data, expected: ReturnType<typeof variation>, rows: Listing['rows']) =>
            !modelMismatch(r, expected, rows);
          let r = await read();
          if (!r.model?.some((x: Data) => x.tier_index?.length)) {
            if ((await base()).item_status !== 'UNLIST') fail('商品当前不可初始化规格');
            await once('variants', 'product/init_tier_variation', expected);
            r = await read();
            for (const delay of [800, 1500, 2500]) {
              if (matchesModels(r, expected, rows)) break;
              if (p.live) await new Promise<void>((resolve) => setTimeout(resolve, delay));
              r = await read();
            }
          }
          const mismatch = modelMismatch(r, expected, rows);
          if (mismatch) fail(mismatch);
          for (const e of expected.model) j.models[e.model_sku] = findModel(r, e).model_id;
          j.receipts ??= {};
          j.receipts.models = expected.model.map((m) => ({
            sku: m.model_sku, modelId: j.models[m.model_sku], original: m.original_price, stock: m.seller_stock[0].stock,
          }));
          if (d.keepUnlisted) {
            j.receipts.status = 'UNLIST';
            j.receipts.skipped = {
              discount: '不参加活动',
              voucher: '不参加活动',
              gift: '不参加活动',
              addon: '不参加活动',
            };
            j.status = 'done';
            move('done', '已推送到虾皮未上架区（UNLIST），回读 ' + rows.length + ' 个规格原价与库存一致');
            this.env.settled?.(j);
            return j;
          }
          move('list', '已回读 ' + rows.length + ' 个规格的原价和库存');
        }
        if (j.step === 'list') {
          if ((await base()).item_status === 'UNLIST') {
            const r = await once('list', 'product/unlist_item', {
              item_list: [{ item_id: item, unlist: false }],
            });
            if (r.failure_list?.length) {
              delete j.attempt;
              fail('平台未允许正式上架');
            }
          }
          j.reviewStart = this.now();
          move('review', '已提交正式上架');
        }
        if (j.step === 'review') {
          let status: string;
          try {
            status = (await base()).item_status;
            // Shopee PH read replicas can lag briefly right after product/unlist_item(unlist:false)
            // and return stale UNLIST for 1-3 seconds before reflecting NORMAL/REVIEWING.
            for (const delay of [800, 1500, 2500]) {
              if (status !== 'UNLIST') break;
              if (p.live) await new Promise<void>((resolve) => setTimeout(resolve, delay));
              status = (await base()).item_status;
            }
          } catch (e) {
            if (this.now() - j.reviewStart! >= 86400000) throw e;
            j.status = 'waiting';
            j.next = Math.min(j.reviewStart! + 86400000, this.now() + (this.env.interval || 300000));
            j.error = '平台审核状态暂时无法读取，将按计划重试';
            this.save(j);
            return j;
          }
          j.receipts ??= {};
          j.receipts.status = status;
          if (status === 'REVIEWING') {
            if (this.now() - j.reviewStart! >= 86400000) fail('审核超过 24 小时，请核对平台后续跑');
            j.status = 'waiting';
            j.next = Math.min(j.reviewStart! + 86400000, this.now() + (this.env.interval || 300000));
            this.save(j);
            return j;
          }
          if (status !== 'NORMAL') fail('商品状态为 ' + String(status) + '，暂不能设置促销');
          move('discount', '平台回读 NORMAL');
        }
        const selection = (kind: MarketingPlan['kind']) => d.campaigns?.find(plan => plan.kind === kind && !(plan.id && plan.id < 0));
        const discountRows = rows.filter((r) => !r.placeholder || r.promo < r.original);
        const apply = (plan: MarketingPlan) => applyMarketing(this.store, d.shop, p, plan, [{
          itemId:item, models:discountRows.map(r => ({modelId:j.models[r.sku],price:r.promo})),
        }], j.id + '-' + plan.kind);
        const discountPlan = selection('discount');
        if (j.step === 'discount' && discountPlan && discountRows.length) {
          const a = await apply(discountPlan);
          j.discountId = a.id;
          const models = a.members.find(m => m.itemId === item)?.models;
          if (!models || models.length !== discountRows.length) fail('规格折扣价回读不完整');
          j.receipts ??= {};
          j.receipts.discount = {id:a.id,models:discountRows.map(r => {
            const model = models!.find(m => m.modelId === j.models[r.sku] && m.price === r.promo);
            if (!model) return fail('规格 ' + r.sku + ' 折扣价回读不一致');
            return {sku:r.sku,modelId:model.modelId,promo:model.price};
          })};
          move('voucher','已回读所选折扣活动及规格价格');
        }
        if (j.step === 'discount' && (d.discount == null || d.promotionMode === 'original')) {
          j.receipts ??= {};
          j.receipts.skipped = { discount: '不参加活动' };
          move('voucher', '② 不参加活动');
        }
        if (j.step === 'discount' && d.discount != null) {
          j.discountId = await resolveDiscount(this.store, d.shop, p, d.discount, d.discountPlan, this.now());
          await checkDiscount(p, j.discountId, this.now());
          if (d.campaigns) {
            const active = await p.get('discount/get_discount',{discount_id:j.discountId,page_no:1,page_size:1});
            const conflicts = await discountConflicts(p,[item],active.start_time,active.end_time,j.discountId);
            if (conflicts.length) fail('已参加其他折扣活动：' + conflicts.map(v => v.name).join('、'));
          }
          j.receipts ??= {};
          this.save(j);
          j.receipts.discount = { id: j.discountId, models: await writeDiscount(p, j, j.discountId) };
          move('voucher', '已核对活动 ' + j.discountId + ' 的规格折扣价和限购');
        }
        if (j.step === 'voucher' && d.promotionMode === 'original' && !d.campaigns) {
          j.receipts!.skipped!.voucher = '不参加活动';
          j.estimated = Object.fromEntries(rows.map(r => [r.sku, r.original]));
          move('gift', '③ 不参加活动');
        }
        if (j.step === 'voucher') {
          const stores = await this.env.activeShopVouchers?.(j);
          const included = new Set<number>();
          j.receipts ??= {};
          j.receipts.vouchers ??= [];
          const productVoucher = selection('voucher');
          if (productVoucher) {
            const a = await apply(productVoucher);
            if (a.scope !== 'product' || !a.itemIds.includes(item) || !a.voucher) fail('商品券适用范围或条款回读不一致');
            j.receipts.vouchers = [...j.receipts.vouchers.filter(v => v.id !== a.id), {
              id:a.id,type:2,itemIds:a.itemIds,terms:a.voucher!,
            }];
            included.add(a.id);
            this.save(j);
          }
          for (const localId of new Set([...d.vouchers, ...(stores || [])])) {
            const plan = d.voucherPlans?.find(v => v.id === localId);
            const boundId = boundVoucher(this.store, d.shop, localId);
            const expectedType = d.voucherTypes?.[localId] ?? plan?.type ?? (stores?.includes(localId) ? 1 : undefined);
            if (!boundId && plan && plan.end <= this.now()/1000) continue;
            if (boundId && expectedType === 1 && stores && !stores.includes(boundId)) continue;
            const vid = await resolveVoucher(this.store, d.shop, p, localId, d.voucherPlans, item, this.now());
            if (included.has(vid)) continue;
            const voucher = await voucherForReceipt(p, vid);
            if (expectedType && voucher.voucher_type !== expectedType) fail('优惠券适用范围回读不一致');
            if (voucherDisabledReason(voucher, this.now())) continue;
            if (voucher.start_time > this.now()/1000 && (p.live || (stores && localId > 0))) {
              if (voucher.voucher_type === 1 && localId > 0) continue;
              throw new ScheduledPromotion(voucher.start_time * 1000);
            }
            const previous = j.receipts.vouchers.find(r => r.id === vid);
            if (previous?.type === 2 && !voucher.item_id_list?.includes(item))
              fail('已确认的商品券回读缺少本商品');
            j.expectedVoucherItems ??= {};
            const receipt = await syncVoucher(p, vid, item, true, j.expectedVoucherItems, () => this.save(j), voucher, this.now(), expectedType);
            if (receipt.disabledReason) continue;
            j.receipts.vouchers = [...j.receipts.vouchers.filter(r => r.id !== vid), receipt];
            included.add(vid);
            delete j.attempt;
            this.save(j);
          }
          j.receipts.vouchers = j.receipts.vouchers.filter(r => included.has(r.id));
          j.voucherIds = [...included];
          j.estimated = buyerPrices(j, j.receipts.vouchers);
          if (!included.size) (j.receipts.skipped ??= {}).voucher = '不参加活动';
          move('gift', included.size ? '已回读优惠券 ' + j.voucherIds.join('、') : '③ 不参加活动');
        }
        for (const kind of ['gift','addon'] as const) {
          if (j.step !== kind) continue;
          const plan = selection(kind);
          j.receipts ??= {};
          if (plan) j.receipts[kind] = await apply(plan);
          else (j.receipts.skipped ??= {})[kind] = '不参加活动';
          const label = kind === 'gift' ? '④ 赠品' : '⑤ 加购';
          if (kind === 'addon') j.status = 'done';
          move(kind === 'gift' ? 'addon' : 'done', label + (plan ? '已回读' : '不参加活动'));
        }
      } catch (e) {
        if (e instanceof ScheduledPromotion) {
          j.status = 'waiting';
          j.next = e.startsAt;
          j.error = e.message;
          this.save(j);
          return j;
        }
        j.status = 'failed';
        j.error = e instanceof Error ? e.message : '平台结果未确认';
        this.save(j);
      }
      this.env.settled?.(j);
      return j;
    });
  }
}
