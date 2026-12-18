import { digest, fail } from './cockpit-catalog';
import type { CommerceStore } from './cockpit-catalog-store';
import type { Voucher } from './cockpit-commerce-types';
import { platformDiscounts } from './cockpit-publish-activity';
import { voucherBody, type Data, type Platform } from './cockpit-publish-platform';
import { platformVouchers, voucherDisabledReason, voucherForReceipt, voucherTerms } from './cockpit-publish-voucher';
import { PlatformWriteError } from './shopee-client';

export type MarketingKind = 'discount' | 'voucher' | 'gift' | 'addon';
export type MarketingSub = {
  itemId: number; modelId: number; price: number; limit: number;
  // Price-table costing kept with a draft selection; never sent to the platform.
  sku?: string; name?: string; cost?: number | null; packFee?: number | null; fee?: number;
};
export type MarketingMember = { itemId: number; models?: { modelId: number; price: number }[] };
export type MarketingPlan = {
  kind: MarketingKind; id?: number; name?: string; start?: number; end?: number;
  voucher?: Voucher; scope?: 'shop' | 'product'; quantity?: number;
  minimum?: number; giftCount?: number; limit?: number; sub?: MarketingSub;
};
export type MarketingActivity = {
  kind: MarketingKind; id: number; name: string; start: number; end: number; ended: boolean;
  itemIds: number[]; members: MarketingMember[]; subs: MarketingSub[]; scope?: 'shop'|'product';
  voucher?: Voucher; quantity?: number; used?: number; minimum?: number; giftCount?: number; limit?: number; disabledReason?: string;
};
const positive = (n: unknown): n is number => Number.isSafeInteger(n) && Number(n) > 0;
const money = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0;
function requireList(value: unknown, label: string): Data[] {
  if (!Array.isArray(value)) return fail(label + '回读不完整');
  return value;
}
async function pages(p: Platform, path: string, query: Data, field: string, check?: (r: Data) => void) {
  const rows: Data[] = [];
  for (let page = 1; page <= 100; page++) {
    const r = await p.get(path, {...query, page_no:page, page_size:100});
    check?.(r);
    // Shopee returns null instead of an empty list when nothing matches.
    const batch = r[field] === null && !r.more && !r.has_next_page ? [] : requireList(r[field], field);
    rows.push(...batch);
    if (!r.more && !r.has_next_page && batch.length < 100) return rows;
  }
  return fail('活动商品太多，请核对平台分页');
}
function base(kind:MarketingKind, id:number, name:unknown, r:Data):MarketingActivity {
  if (!positive(id) || !name || !Number.isFinite(r.start_time) || !Number.isFinite(r.end_time))
    return fail('活动名称、编号或时间回读不完整');
  return {kind,id,name:String(name), start:r.start_time,end:r.end_time,
    ended:r.end_time <= Date.now()/1000 || /^(expired|ended|cancelled)$/i.test(r.status ?? r.voucher_status),
    itemIds:[],members:[],subs:[]};
}
function addonKind(row:Data) {
  if (row.promotion_type === 1) return 'gift' as const;
  if (row.promotion_type === 0) return 'addon' as const;
  return fail('平台返回未知的赠品或加购类型');
}
export async function readMarketing(platform:Platform, kind:MarketingKind, id:number):Promise<MarketingActivity> {
  if (!positive(id)) return fail('活动编号无效');
  let activity:MarketingActivity;
  if (kind === 'discount') {
    let header: Data | undefined;
    const items = await pages(platform,'discount/get_discount',{discount_id:id},'item_list',r => {
      if (r.discount_id !== id) fail('折扣编号回读不一致');
      header ??= r;
    });
    activity = base(kind,id,header!.discount_name,header!);
    activity.members = items.map(row => ({
      itemId:row.item_id,
      models:row.model_list?.length ? row.model_list.map((m:Data) => ({modelId:m.model_id,price:m.model_promotion_price})) :
        [{modelId:0,price:row.item_promotion_price}],
    }));
  } else if (kind === 'voucher') {
    const v = await voucherForReceipt(platform,id);
    if (![1,2].includes(v.voucher_type)) return fail('该平台券适用范围未知');
    activity = {...base(kind,id,v.voucher_name,v), scope:v.voucher_type === 1 ? 'shop':'product',
      voucher:voucherTerms(v), quantity:v.usage_quantity, used:v.current_usage ?? undefined, disabledReason:voucherDisabledReason(v,Date.now())};
    if (activity.scope === 'product') {
      if (!Array.isArray(v.item_id_list)) return fail('商品券商品清单回读不完整');
      activity.members = v.item_id_list.map((itemId:number) => ({itemId}));
    }
  } else {
    const q = {add_on_deal_id:id};
    const r = await platform.get('add_on_deal/get_add_on_deal',q);
    if (r.add_on_deal_id !== id || addonKind(r) !== kind) return fail('活动编号或赠品加购类型回读不一致');
    const check = (v:Data) => { if (v.add_on_deal_id !== id) fail('活动商品清单编号回读不一致'); };
    const [main,sub] = await Promise.all([
      pages(platform,'add_on_deal/get_add_on_deal_main_item',q,'main_item_list',check),
      pages(platform,'add_on_deal/get_add_on_deal_sub_item',q,'sub_item_list',check),
    ]);
    activity = {...base(kind,id,r.add_on_deal_name,r),minimum:r.purchase_min_spend,giftCount:r.per_gift_num,limit:r.promotion_purchase_limit};
    activity.members = main.filter(m => m.status === 1 && !m.fail_error).map(m => ({itemId:m.item_id}));
    activity.subs = sub.filter(s => s.status === 1).map(s => ({itemId:s.item_id,modelId:s.model_id,limit:s.sub_item_limit,
      price:s.price?.promo_price ?? s.price?.promo_input_price}));
    if (activity.subs.some(s => !positive(s.itemId) || !Number.isSafeInteger(s.modelId) || !money(s.price)))
      return fail('活动副商品规格或价格回读不完整');
  }
  activity.itemIds = activity.members.map(m => m.itemId);
  if (activity.itemIds.some(id => !positive(id)) || new Set(activity.itemIds).size !== activity.itemIds.length)
    return fail('活动商品清单含重复或无效编号');
  return activity;
}
const addons = (p:Platform) => pages(p,'add_on_deal/get_add_on_deal_list',{promotion_status:'all'},'add_on_deal_list');
/** Activities that ended before `since` are not read in detail: they no longer change and only recent ones are compared. */
export async function listMarketing(platform:Platform, since = 0):Promise<MarketingActivity[]> {
  const [discounts,vouchers,deals] = await Promise.all([platformDiscounts(platform),platformVouchers(platform),addons(platform)]);
  const recent = (r:Data) => !(Number(r.end_time) < since);
  const refs = [
    ...discounts.filter(recent).map(d => ({kind:'discount' as const,id:d.discount_id})),
    ...vouchers.filter(v => recent(v) && (v.voucher_type == null || [1,2].includes(v.voucher_type))).map(v => ({kind:'voucher' as const,id:v.voucher_id})),
    ...deals.filter(recent).map(r => ({kind:addonKind(r),id:r.add_on_deal_id})),
  ];
  if (new Set(refs.map(r => r.kind + r.id)).size !== refs.length) return fail('活动列表含重复编号，请刷新');
  const activities:MarketingActivity[] = [];
  for (const {kind,id} of refs) activities.push(await readMarketing(platform,kind,id));
  return activities;
}
export async function discountConflicts(p:Platform,itemIds:number[],start:number,end:number,exceptId?:number) {
  const collisions:{id:number;name:string;itemIds:number[]}[] = [];
  for (const d of await platformDiscounts(p)) {
    if (d.discount_id === exceptId || d.end_time <= start || d.start_time >= end || /^(expired|ended)$/i.test(d.status)) continue;
    const activity = await readMarketing(p,'discount',d.discount_id);
    const matched = itemIds.filter(item => activity.itemIds.includes(item));
    if (matched.length) collisions.push({id:activity.id,name:activity.name,itemIds:matched});
  }
  return collisions;
}
function creation(plan:MarketingPlan,members:MarketingMember[],token:string) {
  if (!plan.name?.trim() || !positive(plan.start) || !positive(plan.end) || plan.end <= plan.start || plan.end <= Date.now()/1000)
    return fail('请填写活动名称和有效起止时间');
  const marker = digest(token).slice(0,12);
  const name = plan.name.trim().slice(0,40) + '-' + marker;
  const time = {start_time:plan.start,end_time:plan.end};
  if (plan.kind === 'discount') return {path:'discount/add_discount',key:'discount_id',name,body:{discount_name:name,...time}};
  if (plan.kind === 'voucher') {
    if (!plan.voucher || !positive(plan.quantity) || !['shop','product'].includes(plan.scope || '')) return fail('请填写优惠券适用商品、减免金额或折扣、发放张数');
    const body = voucherBody(name,marker.slice(0,5).toUpperCase(),plan.scope === 'shop' ? 1:2,
      {voucher:plan.voucher,quantity:plan.quantity},plan.start,members.map(m => m.itemId));
    return {path:'voucher/add_voucher',key:'voucher_id',name,body:{...body,...time}};
  }
  if (!plan.sub || !positive(plan.sub.itemId) || !Number.isSafeInteger(plan.sub.modelId) || plan.sub.modelId < 0 ||
    !positive(plan.sub.limit) || !money(plan.sub.price)) return fail('请选择副商品及规格，填写数量和价格');
  const gift = plan.kind === 'gift';
  if (gift ? !positive(plan.giftCount) || !money(plan.minimum) || plan.sub.price !== 0 : plan.sub.price <= 0)
    return fail('请核对赠品门槛、件数或加购价');
  return {path:'add_on_deal/add_add_on_deal',key:'add_on_deal_id',name,body:{add_on_deal_name:name,...time,
    promotion_type:gift ? 1:0, promotion_purchase_limit:plan.limit ?? plan.sub.limit,
    ...(gift ? {purchase_min_spend:plan.minimum,per_gift_num:plan.giftCount}:{})}};
}
async function resolveCreated(db:CommerceStore,shop:string,p:Platform,plan:MarketingPlan,members:MarketingMember[],token:string) {
  const create = creation(plan,members,token);
  const kind = 'marketing-create/' + shop;
  const signature = digest(JSON.stringify(create.body));
  const intent = db.get<{id?:number;signature:string}>(kind,token);
  if (intent && intent.signature !== signature) return fail('本次确认内容已变化，请重新测算');
  let id = intent?.id;
  if (!id && intent) {
    const records = plan.kind === 'discount' ? await platformDiscounts(p) : plan.kind === 'voucher' ? await platformVouchers(p) : await addons(p);
    const matches = records.filter(r => (r.discount_name ?? r.voucher_name ?? r.add_on_deal_name) === create.name);
    if (matches.length !== 1) return fail('上次创建活动的结果待平台回读');
    id = matches[0][create.key];
  }
  if (!id) {
    db.put(kind,token,{signature});
    try { id = (await p.post(create.path,create.body))[create.key]; }
    catch (e) {
      if (e instanceof PlatformWriteError && !e.uncertain) db.remove(kind,token);
      throw e;
    }
  }
  if (!positive(id)) return fail('创建活动未回读到平台编号');
  db.put(kind,token,{id,signature});
  const activity = await readMarketing(p,plan.kind,id);
  if (activity.name !== create.name || activity.start !== plan.start || activity.end !== plan.end) return fail('活动名称或起止时间回读不一致');
  if (plan.kind === 'voucher' && (activity.scope !== plan.scope || activity.quantity !== plan.quantity ||
    (['minimum','percent','cap','amount'] as const).some(k => activity.voucher?.[k] !== plan.voucher?.[k])))
    return fail('优惠券条款回读不一致');
  if (plan.kind === 'gift' && (activity.minimum !== plan.minimum || activity.giftCount !== plan.giftCount)) return fail('赠品门槛或件数回读不一致');
  if ((plan.kind === 'gift' || plan.kind === 'addon') && activity.limit !== (plan.limit ?? plan.sub?.limit)) return fail('活动限购回读不一致');
  return activity;
}
export function validateMarketingPlan(plan:MarketingPlan) {
  if (!plan || !['discount','voucher','gift','addon'].includes(plan.kind)) return fail('请选择活动类型');
  if (plan.id !== undefined) {
    if (!positive(plan.id)) return fail('请选择店铺已有活动');
  } else {
    creation(plan,[],'validate');
    if (plan.limit != null && !positive(plan.limit)) return fail('请核对每单限购数量');
  }
}
const sameModels = (a:MarketingMember|undefined,b:MarketingMember) =>
  !!a?.models && !!b.models && a.models.length === b.models.length &&
  b.models.every(m => a.models!.some(n => n.modelId === m.modelId && n.price === m.price));

async function postChecked(p:Platform,path:string,body:Data) {
  const r = await p.post(path,body);
  if (r.error_list?.length || r.failed_item_list?.length || r.failure_list?.length)
    fail('平台未接受全部商品，请核对活动和规格');
}
function sameSub(a:MarketingSub,b:MarketingSub) {
  return a.itemId === b.itemId && a.modelId === b.modelId && a.limit === b.limit && a.price === b.price;
}
/** The caller holds the per-shop promotion lease across the full read/modify/read sequence. */
export async function applyMarketing(db:CommerceStore,shop:string,p:Platform,plan:MarketingPlan,members:MarketingMember[],token:string) {
  validateMarketingPlan(plan);
  const ids = members.map(m => m.itemId);
  const shopWide = plan.kind === 'voucher' && plan.scope === 'shop' && plan.id === undefined;
  if ((!members.length && !shopWide) || ids.some(i => !positive(i)) || new Set(ids).size !== ids.length || !token)
    return fail('请选择在售商品并确认本次活动');
  if (plan.kind === 'discount' && members.some(m => !m.models?.length || new Set(m.models.map(n => n.modelId)).size !== m.models.length ||
    m.models.some(n => !Number.isSafeInteger(n.modelId) || n.modelId < 0 || !money(n.price) || n.price <= 0)))
    return fail('请核对每个商品规格的折扣价');
  if (plan.sub && ids.includes(plan.sub.itemId)) return fail('主商品与副商品重复');
  const before = plan.id !== undefined ? await readMarketing(p,plan.kind,plan.id) : await resolveCreated(db,shop,p,plan,members,token);
  if (before.ended || before.disabledReason) return fail(before.disabledReason || '活动已结束');
  const id = before.id, kind = plan.kind;
  const absent = ids.filter(i => !before.itemIds.includes(i));
  if (kind === 'discount') {
    const conflict = await discountConflicts(p,ids,before.start,before.end,id);
    if (conflict.length) return fail('商品已在同时段折扣活动「' + conflict[0].name + '」');
    for (const member of members) {
      const current = before.members.find(m => m.itemId === member.itemId);
      if (sameModels(current,member)) continue;
      const operation = current ? 'update_discount_item' : 'add_discount_item';
      const fields = member.models!.length === 1 && member.models![0].modelId === 0
        ? {item_promotion_price:member.models![0].price}
        : {model_list:member.models!.map(m => ({model_id:m.modelId,model_promotion_price:m.price}))};
      await postChecked(p,'discount/' + operation,{discount_id:id,item_list:[{item_id:member.itemId,purchase_limit:0,...fields}]});
      if (!sameModels((await readMarketing(p,kind,id)).members.find(m => m.itemId === member.itemId),member))
        return fail('折扣规格或活动价回读不一致');
    }
  } else if (kind === 'voucher') {
    if (before.scope === 'shop') return before;
    const evidence = 'marketing-voucher-members/' + shop;
    const previous = db.get<number[]>(evidence,token) || before.itemIds;
    if (!previous.every(item => before.itemIds.includes(item))) return fail('商品券回读缺少原有商品');
    db.put(evidence,token,[...new Set([...previous,...before.itemIds])]);
    if (absent.length) await postChecked(p,'voucher/update_voucher',{voucher_id:id,item_id_list:[...before.itemIds,...absent]});
  } else {
    if (before.subs.some(sub => ids.includes(sub.itemId))) return fail('主商品与已有副商品重复');
    if (!plan.sub && !before.subs.length) return fail('活动没有可用的副商品规格');
    if (absent.length) {
      for (const item of absent) await postChecked(p,'add_on_deal/add_add_on_deal_main_item',{
        add_on_deal_id:id,main_item_list:[{item_id:item}],
      });
      const main = await readMarketing(p,kind,id);
      if (!ids.every(i => main.itemIds.includes(i))) return fail('赠品或加购主商品回读不一致');
    }
    const sub = plan.sub;
    if (sub && !before.subs.some(s => sameSub(s,sub))) {
      if (plan.id !== undefined) return fail('所选活动副商品规格、价格或限购与测算不一致');
      await postChecked(p,'add_on_deal/add_add_on_deal_sub_item',{add_on_deal_id:id,
        sub_item_list:[{item_id:sub.itemId,model_id:sub.modelId,sub_item_limit:sub.limit,sub_item_input_price:sub.price}]});
    }
  }
  const receipt = await readMarketing(p,kind,id);
  if (![...ids,...before.itemIds].every(i => receipt.itemIds.includes(i))) return fail('活动回读缺少原有或本次商品');
  if (plan.sub && !receipt.subs.some(s => sameSub(s,plan.sub!))) return fail('副商品规格、活动价或限购回读不一致');
  return receipt;
}
export async function removeMarketing(p:Platform,kind:MarketingKind,id:number,itemIds:number[]) {
  const before = await readMarketing(p,kind,id);
  if (before.ended || before.scope === 'shop') return fail('该活动不能移出指定商品');
  const removing = itemIds.filter(i => before.itemIds.includes(i));
  const keep = before.itemIds.filter(i => !removing.includes(i));
  if (kind === 'voucher') {
    if (removing.length) await postChecked(p,'voucher/update_voucher',{voucher_id:id,item_id_list:keep});
  } else for (const item of removing) {
    if (kind === 'discount') await postChecked(p,'discount/delete_discount_item',{discount_id:id,item_id:item});
    else await postChecked(p,'add_on_deal/delete_add_on_deal_main_item',{add_on_deal_id:id,main_item_list:[{item_id:item}]});
  }
  const receipt = await readMarketing(p,kind,id);
  if (itemIds.some(i => receipt.itemIds.includes(i)) || !keep.every(i => receipt.itemIds.includes(i)))
    return fail('移出商品后清单回读不一致');
  return receipt;
}
export type VoucherEdit = { name?: string; start?: number; end?: number; quantity?: number; voucher?: Voucher };
/**
 * The update_voucher fields Shopee lets a seller change (Seller Centre voucher guide, FAQ「Editing the Voucher
 * period」): an upcoming voucher may bring its start earlier, move its end either way and change its terms and
 * quantity; an ongoing voucher keeps its start and terms, may only extend its end, and only gets more vouchers.
 * Ended, Shopee-created and follow-shop vouchers cannot be edited.
 */
export function voucherEdit(a:MarketingActivity, edit:VoucherEdit, at = Date.now()/1000):Data {
  if (a.kind !== 'voucher' || !a.voucher) return fail('只有优惠券能改券');
  if (a.ended || a.end <= at) return fail('已结束的券不能再改');
  if (!edit || typeof edit !== 'object') return fail('请填写要改的内容');
  const upcoming = a.start > at, body:Data = {voucher_id:a.id};
  if (edit.name !== undefined) {
    if (typeof edit.name !== 'string' || !edit.name.trim() || edit.name.trim().length > 100) return fail('请填写券名');
    if (edit.name.trim() !== a.name) body.voucher_name = edit.name.trim();
  }
  if (edit.start !== undefined && edit.start !== a.start) {
    if (!positive(edit.start)) return fail('请填写开始时间');
    if (!upcoming) return fail('进行中的券不能改开始时间');
    if (edit.start > a.start) return fail('未开始的券只能把开始时间提前');
    if (edit.start <= at) return fail('开始时间要晚于现在');
    body.start_time = edit.start;
  }
  if (edit.end !== undefined && edit.end !== a.end) {
    if (!positive(edit.end)) return fail('请填写结束时间');
    if (!upcoming && edit.end < a.end) return fail('进行中的券只能把结束时间延后');
    body.end_time = edit.end;
  }
  if ((body.end_time ?? a.end) <= Math.max(body.start_time ?? a.start, at)) return fail('结束时间要晚于开始时间和现在');
  if (edit.quantity !== undefined && edit.quantity !== a.quantity) {
    if (!positive(edit.quantity) || edit.quantity > 1e6) return fail('请填写发放张数');
    if (!upcoming && edit.quantity < (a.quantity ?? 0)) return fail('进行中的券只能增加张数');
    if (edit.quantity < (a.used ?? 0)) return fail('发放张数不能少于已领取的 ' + a.used + ' 张');
    body.usage_quantity = edit.quantity;
  }
  const v = edit.voucher, before = a.voucher;
  if (v && (['minimum','amount','percent','cap'] as const).some(k => v[k] !== before[k])) {
    if (!upcoming) return fail('进行中的券不能改最低消费、减免金额或折扣，可以结束后新建一张');
    if ((v.percent > 0) !== (before.percent > 0)) return fail('满减券和折扣券不能互换，请新建一张');
    if (!money(v.minimum) || !(before.percent > 0 ? v.percent > 0 && v.percent < 1 && v.cap > 0 : v.amount > 0))
      return fail('请补齐优惠券门槛、额度和封顶');
    body.min_basket_price = v.minimum;
    if (before.percent > 0) { body.percentage = Number((v.percent * 100).toFixed(6)); body.max_price = v.cap; }
    else body.discount_amount = v.amount;
  }
  if (Object.keys(body).length === 1) return fail('没有要改的内容');
  return body;
}
export async function editVoucher(p:Platform, a:MarketingActivity, edit:VoucherEdit) {
  const body = voucherEdit(a, edit);
  await postChecked(p,'voucher/update_voucher',body);
  const after = await readMarketing(p,'voucher',a.id);
  const expect:[unknown,unknown][] = [[body.voucher_name,after.name],[body.start_time,after.start],[body.end_time,after.end],
    [body.usage_quantity,after.quantity],[body.min_basket_price,after.voucher?.minimum],[body.discount_amount,after.voucher?.amount],
    [body.max_price,after.voucher?.cap],[body.percentage === undefined ? undefined : body.percentage / 100,after.voucher?.percent]];
  if (expect.some(([sent,read]) => sent !== undefined && sent !== read)) return fail('改券后平台回读不一致，请到 Shopee 后台核对');
  return after;
}
export type DealEdit = {name?:string;end?:number;minimum?:number;giftCount?:number;limit?:number};
export function dealEdit(a:MarketingActivity, edit:DealEdit, allowCurrent = false):Data {
  if ((a.kind!=='gift' && a.kind!=='addon') || a.ended || a.start <= Date.now()/1000)
    return fail('活动开始前才可以改规则');
  const body:Data = {add_on_deal_id:a.id};
  if (edit.name!==undefined) {
    if (typeof edit.name!=='string' || !edit.name.trim() || edit.name.trim().length>100) return fail('请填写活动名称');
    if (edit.name.trim()!==a.name) body.add_on_deal_name = edit.name.trim();
  }
  if (edit.end!==undefined) {
    if (!positive(edit.end) || edit.end<=a.start) return fail('结束时间要晚于开始时间');
    if (edit.end!==a.end) body.end_time = edit.end;
  }
  if (a.kind==='gift') {
    if (edit.minimum!==undefined) {
      if (!money(edit.minimum)) return fail('请核对赠品门槛');
      if (edit.minimum!==a.minimum) body.purchase_min_spend = edit.minimum;
    }
    if (edit.giftCount!==undefined) {
      if (!positive(edit.giftCount) || a.subs.some(sub=>sub.limit<edit.giftCount!)) return fail('赠品件数不能超过副商品每单限领件数');
      if (edit.giftCount!==a.giftCount) body.per_gift_num = edit.giftCount;
    }
  } else if (edit.limit!==undefined) {
    if (!positive(edit.limit)) return fail('请核对每单限购件数');
    if (edit.limit!==a.limit) body.promotion_purchase_limit = edit.limit;
  }
  if (Object.keys(body).length===1 && !allowCurrent) return fail('没有要改的内容');
  return body;
}
export async function editDeal(p:Platform,a:MarketingActivity,edit:DealEdit) {
  const body = dealEdit(a,edit,true);
  if (Object.keys(body).length>1) await postChecked(p,'add_on_deal/update_add_on_deal',body);
  const after = await readMarketing(p,a.kind,a.id);
  const expected = [[body.add_on_deal_name,after.name],[body.end_time,after.end],[body.purchase_min_spend,after.minimum],
    [body.per_gift_num,after.giftCount],[body.promotion_purchase_limit,after.limit]];
  if (expected.some(([sent,read])=>sent!==undefined && sent!==read)) return fail('活动规则回读不一致，请到 Shopee 后台核对');
  return after;
}
export async function endMarketing(p:Platform,kind:MarketingKind,id:number) {
  const before = await readMarketing(p,kind,id);
  if (before.ended) return before;
  if (kind === 'discount') await postChecked(p,'discount/end_discount',{discount_id:id});
  else if (kind === 'voucher') await postChecked(p,'voucher/end_voucher',{voucher_id:id});
  else await postChecked(p,'add_on_deal/end_add_on_deal',{add_on_deal_id:id});
  const after = await readMarketing(p,kind,id);
  if (!after.ended) return fail('活动结束状态回读不一致');
  return after;
}
