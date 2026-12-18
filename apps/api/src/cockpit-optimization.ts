import {withTitlePrefix} from './cockpit-phase-title';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Optional,
  ServiceUnavailableException,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Commerce } from './cockpit-commerce';
import { CockpitCollector } from './cockpit-collector';
import { Shops } from './shops';
import { loadReport, oneItem, type Item, type Report } from './cockpit-optimization-source';
import { optimizationProducts } from './cockpit-optimization-product';
import {
  type Variable,
  type Criteria,
  type Day,
  type Comparison,
  optimizationDefaults,
  criteria,
  dayMs,
  manilaDay,
  dayOffset,
  totals,
  ratios,
  cooldown,
  evaluateOpt,
} from './cockpit-optimization-rules';
import { digest } from './cockpit-catalog';
import { PlatformWriteError } from './shopee-client';

type Value = { remote: string; picture?: string; point?: string };
type Edit = {
  what: Variable;
  at: number;
  n: number;
  before: Value;
  after: Value;
  baseline: Day[];
  decision?: 'kept' | 'reverted';
  rollback?: boolean;
};
type Pending = { action: 'apply' | 'rollback'; edit: Edit; imageIds: string[]; title: string };
type State = { history: Edit[]; snooze?: number; pending?: Pending };
type Option = { text: string; changedWords?: string[]; removedWords?: string[]; image?: string };
type Proposal = { titlePrefix?: string; token: string; base: string; what: Variable; options: Option[]; at: number };
const imageUrl = (key?: string) =>
  key && /^[0-9a-f]{64}$/.test(key) ? '/api/v1/cockpit/commerce/images/' + key : key || '';
function sameItem(item: Item) {
  return digest(JSON.stringify([item.title, item.images, item.category]));
}
function field(item: Item, what: Variable) {
  return what === 'hero' ? item.images[0] : item.title;
}
function comparison(edit: Edit | undefined, days: Day[], through: string): Comparison | undefined {
  if (!edit || edit.decision) return;
  const from = dayOffset(manilaDay(edit.at), 1);
  const after = days.filter((d) => d.date >= from);
  return {
    before: totals(after.length ? edit.baseline.slice(-after.length) : []),
    after: totals(after),
    days: after.length,
    from: after[0]?.date || from,
    through,
  };
}
async function coverBytes(url: string) {
  const src = new URL(url);
  if (
    src.protocol !== 'https:' ||
    src.username ||
    src.password ||
    src.port ||
    !/(^|\.)(susercontent\.com|shopee\.ph|shopeemobile\.com)$/.test(src.hostname)
  )
    throw new BadRequestException('无法读取此商品主图，请先关联商品库白底图');
  const res = await fetch(src, { redirect: 'error', signal: AbortSignal.timeout(20000) });
  if (!res.ok || !res.body) throw new ServiceUnavailableException('商品主图读取失败');
  const reader = res.body.getReader(),
    chunks: Buffer[] = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 12 * 1024 * 1024) throw new BadRequestException('商品主图超过 12 MB');
      chunks.push(Buffer.from(value));
    }
  } finally {
    await reader.cancel();
  }
  return Buffer.concat(chunks);
}
@Injectable()
export class Optimization implements OnModuleInit, OnModuleDestroy {
  private pending?: Promise<Report>;
  private timer?: NodeJS.Timeout;
  constructor(
    private s: Commerce,
    @Optional() private shops?: Shops,
    @Optional() private collector?: CockpitCollector,
  ) {}
  onModuleInit() {
    if (
      process.env.NODE_ENV !== 'production' ||
      this.s.simulated ||
      process.env.COCKPIT_RELEASE_STANDBY === 'true'
    )
      return;
    if (!this.s.shop) return;
    const update = () => {
      void this.list().catch(() => console.error('店铺优化日报更新失败'));
    };
    update();
    this.timer = setInterval(update, 3600000);
    this.timer.unref();
  }
  onModuleDestroy() {
    clearInterval(this.timer);
  }
  private key(type: string) {
    return 'optimization/' + this.s.shop + '/' + type;
  }
  settings() {
    return (
      this.s.db.get<{ revision: number; rule: Criteria }>(this.key('config'), 'current') || {
        revision: 0,
        rule: { ...optimizationDefaults },
      }
    );
  }
  async standards(body: any, save: boolean) {
    const rule = criteria(body.rule),
      current = this.settings();
    const preview = await this.list(rule);
    if (save) {
      if (body.revision !== current.revision) throw new ConflictException('优化标准已更新，请刷新');
      this.s.db.put(this.key('config'), 'current', { revision: current.revision + 1, rule });
      this.s.db.put(this.key('badge'), 'current', preview.count);
    }
    return { ...this.settings(), count: preview.rows.filter((r) => r.judgment.status === 'todo').length };
  }
  private report() {
    const through = dayOffset(manilaDay(Date.now()), -1),
      cache = this.s.db.get<Report>(this.key('report'), 'current');
    // Offline inventory grows as the walk publishes. The production report is refreshed each Manila day.
    if (!this.s.simulated && cache?.through === through) return Promise.resolve(cache);
    return (this.pending ??= loadReport(this.s, through, this.shops, this.collector)
      .then((r) => {
        this.s.db.put(this.key('report'), 'current', r);
        return r;
      })
      .finally(() => {
        this.pending = undefined;
      }));
  }
  private state(id: number): State {
    return this.s.db.get<State>(this.key('state'), String(id)) || { history: [] };
  }
  private saveState(id: number, state: State) {
    this.s.db.put(this.key('state'), String(id), state);
  }
  async list(override?: Criteria) {
    const report = await this.report();
    const local = this.localLinks();
    const result = this.rows(report, override || this.settings().rule, local);
    const rows = [];
    if (result.rows.length) {
      const catalog = optimizationProducts(this.s);
      const platform = this.s.platform(this.s.shop);
      const items = new Map(report.items.map(item => [item.id, item]));
      for (let start = 0; start < result.rows.length; start += 8) {
        rows.push(...await Promise.all(result.rows.slice(start, start + 8).map(async row => {
          const link = local.get(row.id);
          const match = link ? {
            product: catalog.byCode.get(link.spec?.mains[0] ?? ''),
            mappedModels: link.spec?.mains.length ? link.summary.count : 0,
            modelCount: link.summary.count,
          } : await catalog.match(platform, items.get(row.id)!).catch(() => undefined);
          const product = match?.product;
          return {
            ...row,
            productId: product?.code ?? null,
            productName: product?.name ?? null,
            via: link ? 'link' as const : product ? 'sku' as const : null,
            hasWhiteImage: product?.assets.some(asset => asset.group === '白底图') ?? false,
            mappedModels: match?.mappedModels ?? null,
            modelCount: match?.modelCount ?? null,
          };
        })));
      }
    }
    if (!override) this.s.db.put(this.key('badge'), 'current', result.count);
    return { ...result, rows };
  }
  badgeCount() {
    if (!this.s.shop) return 0;
    return this.s.db.get<number>(this.key('badge'), 'current') || 0;
  }
  private localLinks() {
    const local = new Map<number, ReturnType<Commerce['links']['detail']>>();
    for (const d of this.s.links.liveDetails()) if (d.itemId) local.set(d.itemId, d);
    return local;
  }
  /** Every live item with its group: a link made here keeps the link's group, other items keep their own. */
  async liveItems() {
    const report = await this.report(), local = this.localLinks();
    const live = this.s.settings.liveGroups(report.items.filter((item) => !local.has(item.id)));
    return report.items.map((item) => ({
      itemId: item.id,
      title: item.title,
      image: item.urls[0] || '',
      linkId: local.get(item.id)?.id ?? null,
      groupId: local.get(item.id)?.groupId ?? live.get(item.id) ?? 'default',
    }));
  }
  async moveItems(b: unknown) {
    const { itemIds, groupId } = (b ?? {}) as { itemIds?: unknown; groupId?: unknown };
    if (!Array.isArray(itemIds) || !itemIds.length || itemIds.length > 500 || !itemIds.every((id) => Number.isSafeInteger(id)))
      throw new BadRequestException('请选择要移动的商品');
    if (typeof groupId !== 'string') throw new BadRequestException('请选择组别');
    const items = new Set((await this.report()).items.map((item) => item.id)), local = this.localLinks();
    if (!itemIds.every((id) => items.has(id))) throw new ConflictException('在售商品已变化，请刷新后再试');
    const linked = itemIds.filter((id) => local.has(id));
    if (linked.length) this.s.links.move({ ids: linked.map((id) => local.get(id)!.id), groupId });
    this.s.settings.moveLive(itemIds.filter((id) => !local.has(id)), groupId);
    return this.liveItems();
  }
  private rows(report: Report, rule: Criteria, local = this.localLinks()) {
    const live = this.s.settings.liveGroups(report.items.filter((item) => !local.has(item.id)));
    const all = report.items.map((item) => {
      const days = report.days[item.id] || [],
        sum = totals(days),
        d = local.get(item.id);
      const selected = d?.grid.rows
        .filter((r) => r.enabled && r.marginAfter !== null)
        .sort((a, b) => a.final - b.final)[0];
      const profit = selected ? (selected.final * selected.marginAfter!) / 100 : null;
      return { item, days, sum, d, profit, complete: !days.some((r) => r.incomplete) };
    });
    const groupNames = new Map(this.s.settings.read().groups.map(g => [g.id, g.name]));
    const categoryStats = new Map<string, {imp: number; clk: number}>();
    const groupStats = new Map([...groupNames].map(([id, name]) => [id, {
      id, name, count: 0, incomplete: 0, withExposure: 0, ...totals([]),
    }]));
    for (const {item, sum, complete, d} of all) {
      const id = d?.groupId ?? live.get(item.id) ?? '';
      const group = groupStats.get(id) ?? {id, name: '未分组', count: 0, incomplete: 0, withExposure: 0, ...totals([])};
      groupStats.set(id, group);
      group.count++;
      if (!complete) { group.incomplete++; continue; }
      Object.assign(group, totals([group, sum]));
      if (!sum.imp) continue;
      group.withExposure++;
      const category = categoryStats.get(item.category) ?? {imp: 0, clk: 0};
      category.imp += sum.imp;
      category.clk += sum.clk;
      categoryStats.set(item.category, category);
    }
    const groupTotals = [...groupStats.values()].map(({withExposure, ...group}) => ({...group, ctr: ratios(group).ctr}));
    const rows = all
      .map(({ item, days, sum, d, profit, complete }) => {
        const group = groupStats.get(d?.groupId ?? live.get(item.id) ?? '');
        const useGroup = group && group.withExposure >= 3;
        const peerSource = useGroup ? '同组' : '同品类';
        const cohort = useGroup ? group : item.category ? categoryStats.get(item.category) : undefined;
        const peer = complete && cohort && cohort.imp > sum.imp
          ? (cohort.clk - sum.clk) * 100 / (cohort.imp - sum.imp) : null;
        const state = this.state(item.id),
          last = state.history.at(-1),
          review = complete ? comparison(last, days, report.through) : undefined;
        const judged = !complete
          ? { status: 'wait' as const, reason: '部分广告尚缺逐商品数据' }
          : evaluateOpt(
              sum,
              days.filter((r) => r.advertised).length,
              peer,
              profit,
              rule,
              review,
              (state.snooze || 0) > Date.now(),
            );
        const image =
          [...state.history].reverse().find((e) => e.what === 'hero' && e.after.remote === item.images[0])
            ?.after.picture ||
          item.urls[0] ||
          imageUrl(d?.summary.thumbnail || '');
        return {
          id: item.id,
          name: d?.name || item.title,
          title: item.title,
          image,
          category: item.category,
          linkId: d?.id || null,
          groupId: d?.groupId ?? live.get(item.id) ?? null,
          peerSource,
          categoryAverage: peer,
          metrics: complete
            ? { ...sum, ...ratios(sum) }
            : {
                imp: null,
                clk: null,
                spend: null,
                orders: null,
                gmv: null,
                ctr: null,
                cpc: null,
                roas: null,
                cvr: null,
              },
          judgment: judged,
          days: days.filter((v) => v.advertised).length,
          review,
          history: state.history.map(({ baseline, ...version }) => version),
          pending: state.pending?.action || null,
          heroGap: cooldown(state.history, 'hero', rule, Date.now()),
          titleGap: cooldown(state.history, 'title', rule, Date.now()),
        };
      })
      .sort((a, b) => (b.metrics.spend ?? -1) - (a.metrics.spend ?? -1) || a.id - b.id);
    return {
      rows,
      groupTotals,
      through: report.through,
      count: rows.filter((r) => ['todo', 'review'].includes(r.judgment.status)).length,
      rule,
    };
  }
  async analyze(id: number, input: any) {
    const { rows } = this.rows(await this.report(), this.settings().rule),
      row = rows.find((r) => r.id === id);
    if (!row || row.judgment.status !== 'todo') throw new ConflictException('这条链接当前无需分析');
    const platform = this.s.platform(this.s.shop);
    const item = await oneItem(platform, id);
    if (row.title !== item.title) {
      const cache = this.s.db.get<Report>(this.key('report'), 'current');
      if (cache) {
        cache.items = cache.items.map((v) => (v.id === id ? item : v));
        this.s.db.put(this.key('report'), 'current', cache);
      }
      throw new ConflictException('线上标题已更新，请刷新后查看');
    }
    const requested: Variable = input.what === 'title' ? 'title' : 'hero';
    const what = row.judgment.issue === 'lowimp' ? 'title' : requested;
    const variable = row.judgment.issue === 'cvr' ? 'conversion' : what;
    const local = row.linkId ? this.s.links.detail(row.linkId) : undefined;
    const match = local ? undefined : await optimizationProducts(this.s).match(platform, item);
    const productId = local?.spec.mains[0] ?? match?.product?.code;
    const product = productId ? this.s.catalog.detail(productId) : undefined;
    const ask = String(input.ask || '')
      .trim()
      .slice(0, 200);
    const hash = row.image?.match(/^\/api\/v1\/cockpit\/commerce\/images\/([0-9a-f]{64})$/)?.[1];
    const white = variable === 'hero' ? product?.assets.find((a) => a.group === '白底图') : undefined;
    if (hash || white)
      this.s.catalog.requireOriginals([...(hash ? [hash] : []), ...(white ? [white.hash] : [])]);
    const image = hash
      ? await this.s.asset(hash)
      : !this.s.simulated && item.urls[0]
        ? await coverBytes(item.urls[0])
        : undefined;
    const context = {
      ...product?.params,
      诊断: row.judgment.reason,
      运营要求: ask,
      商品现价: item.price === null ? '未返回' : String(item.price),
      规格数: local ? String(local.summary.count) : match?.product ? String(match.modelCount) : '未关联商品库',
      规格折扣价: local ? local.summary.promo.join('–') : '未关联商品库',
    };
    const titlePrefix = variable === 'title' ? this.s.settings.read().titlePrefix : '';
    const analysis = await this.s.ai.analyzeOptimization({
      titlePrefix,
      image,
      name: row.name,
      title: item.title,
      category: product?.category || item.category,
      point: variable === 'hero' ? local?.content.point : undefined,
      params: context,
      metrics: { ...row.metrics, 同类点击率: row.categoryAverage },
      variable,
    });
    let options: Option[] = [];
    if (variable === 'title')
      options = [...new Set(analysis.titles.map(t => withTitlePrefix(t.text, titlePrefix)))]
        .filter(text => text !== item.title && Array.from(text).length <= 100 && Array.from(text).length >= 20)
        .slice(0, 3)
        .map(text => {
          const old = item.title.split(/\s+/),
            next = text.split(/\s+/);
          const oldSet = new Set(old.map((w) => w.toLowerCase())),
            newSet = new Set(next.map((w) => w.toLowerCase()));
          const retained = old.filter((w) => newSet.has(w.toLowerCase())).map((w) => w.toLowerCase());
          let position = 0;
          const changedWords = next.filter(
            (w) => !oldSet.has(w.toLowerCase()) || retained[position++] !== w.toLowerCase(),
          );
          return { text, changedWords, removedWords: old.filter((w) => !newSet.has(w.toLowerCase())) };
        });
    if (variable === 'hero') {
      if (!white && (this.s.simulated || !item.urls[0]))
        throw new BadRequestException('缺少可用于出图的商品图片');
      const bytes = white
        ? await this.s.asset(white.hash)
        : await this.s.ai.whiteBackground(image || (await coverBytes(item.urls[0])));
      const covers = await this.s.optimizeCovers(
        bytes,
        this.s.settings.read().style,
        { code: product?.code ?? String(id), name: product?.name ?? item.title, optionName: product?.optionName,
          category: product?.category ?? item.category,
          params: product?.params ?? {}, points: [],
          paramStatus: product?.paramStatus === 'confirmed' ? 'confirmed' : undefined },
        analysis.point,
        local?.content.tags || [],
        image,
      );
      options = covers.map((key) => ({ text: analysis.point, image: key }));
    }
    if (variable !== 'conversion' && options.length < 2)
      throw new ServiceUnavailableException('模型未返回两份有效方案，请重新生成');
    const token = randomUUID();
    if (variable !== 'conversion')
      this.s.db.put(this.key('proposal'), String(id), {
        token,
        titlePrefix,
        base: sameItem(item),
        what,
        options,
        at: Date.now(),
      } satisfies Proposal);
    return { analysis, variable, options, token, row };
  }
  async act(id: number, action: string, b: any, actor: string) {
    const state = this.state(id),
      last = state.history.at(-1),
      rule = this.settings().rule,
      now = Date.now();
    if (state.pending && action !== state.pending.action)
      throw new ConflictException('请先核对上一次平台更新');
    const report = await this.report(),
      item = report.items.find((x) => x.id === id);
    if (!item) throw new BadRequestException('未找到当前店铺的在售商品');
    const days = report.days[id] || [],
      review = comparison(last, days, report.through);
    if (action === 'discard') {
      const key = this.key('proposal'), proposal = this.s.db.get<Proposal>(key,String(id));
      if (!proposal || proposal.token!==b.token) throw new ConflictException('方案已更新，请刷新后再操作');
      this.s.db.remove(key,String(id));
      return {ok:true};
    }
    if (action === 'snooze') {
      state.snooze = now + 7 * dayMs;
      this.saveState(id, state);
      return { ok: true };
    }
    if (action === 'keep' || action === 'rollback') {
      if (
        (!state.pending && days.some((d) => d.incomplete)) ||
        !last ||
        b.version !== last.n ||
        b.changedAt !== last.at ||
        last.decision ||
        !review ||
        evaluateOpt(totals(days), 0, null, null, rule, review).status !== 'review'
      )
        throw new ConflictException('尚未到复盘时间');
      if (action === 'keep') {
        last.decision = 'kept';
        this.saveState(id, state);
        return { ok: true };
      }
    }
    if (action !== 'apply' && action !== 'rollback') throw new BadRequestException('请选择有效操作');
    this.s.assertLiveWrite();
    const platform = this.s.platform(this.s.shop, actor, 'optimize');
    let live = await oneItem(platform, id),
      pending = state.pending;
    if (!pending) {
      const proposal = this.s.db.get<Proposal>(this.key('proposal'), String(id));
      const what = action === 'rollback' ? last!.what : proposal?.what;
      if (!what) throw new ConflictException('请先生成方案');
      if (cooldown(state.history, what, rule, now)) throw new ConflictException('尚在两次改动的间隔内');
      if (action === 'apply' && last && !last.decision) throw new ConflictException('请先完成上一版复盘');
      let after: Value;
      const prior = field(live, what);
      if (!prior) throw new BadRequestException('原版本无法核实');
      if (action === 'rollback') {
        if (prior !== last!.after.remote) throw new ConflictException('线上版本已变化，请重新核对');
        after = last!.before;
      } else {
        if (
          !proposal ||
          proposal.token !== b.token ||
          now - proposal.at > dayMs ||
          proposal.base !== sameItem(live) ||
          (what === 'title' && (proposal.titlePrefix || '') !== this.s.settings.read().titlePrefix) ||
          !Number.isInteger(b.index) ||
          !proposal.options[b.index]
        )
          throw new ConflictException('方案或线上内容已变化，请重新生成');
        const candidate = proposal.options[b.index];
        after =
          what === 'title'
            ? { remote: candidate.text }
            : {
                remote: await this.s.upload(this.s.shop, actor, candidate.image!, undefined, 'optimize'),
                picture: imageUrl(candidate.image),
                point: candidate.text,
              };
      }
      const local = what === 'hero' ? this.s.links.liveDetails().find((d) => d.itemId === id) : undefined;
      const previous = [...state.history].reverse().find((e) => e.what === what);
      const thumbnail = local?.summary.thumbnail;
      const before: Value = {
        remote: prior,
        ...(what === 'hero'
          ? {
              picture:
                previous?.after.remote === prior
                  ? previous.after.picture
                  : thumbnail && this.s.db.get('image', this.s.shop + '/' + thumbnail) === prior
                    ? imageUrl(thumbnail)
                    : live.urls[0] || imageUrl(thumbnail || ''),
              point: local?.content.point,
            }
          : {}),
      };
      const edit: Edit = {
        what,
        at: now,
        n:
          (previous?.n ??
            (what === 'hero' ? Math.max(1, ...(local?.content.versions || []).map((v) => v.version)) : 1)) +
          1,
        before,
        after,
        baseline: days,
        rollback: action === 'rollback',
      };
      pending = {
        action,
        edit,
        title: live.title,
        imageIds: what === 'hero' ? [after.remote, ...live.images.slice(1)] : [...live.images],
      };
    }
    const edit = pending.edit,
      remote = field(live, edit.what);
    if (remote !== edit.after.remote) {
      if (remote !== edit.before.remote) throw new ConflictException('平台当前版本与本次改动不一致，已停止');
      if (edit.what === 'title') {
        if (JSON.stringify(live.images) !== JSON.stringify(pending.imageIds))
          throw new ConflictException('线上主图或详情图已变化，已停止');
        const limits = await platform.get('product/get_item_limit', { category_id: Number(live.category) });
        const range = limits.item_name_length_limit,
          length = Array.from(edit.after.remote).length;
        if (!range || !Number.isFinite(range.min_limit) || !Number.isFinite(range.max_limit))
          throw new ConflictException('平台标题字数限制未读全，已停止');
        if (length < range.min_limit || length > range.max_limit)
          throw new ConflictException('标题长度超过平台发布范围');
      }
      if (
        edit.what === 'hero' &&
        (live.title !== pending.title ||
          JSON.stringify(live.images.slice(1)) !== JSON.stringify(pending.imageIds.slice(1)))
      )
        throw new ConflictException('详情图顺序已变化，已停止');
      state.pending = pending;
      this.saveState(id, state);
      try {
        await platform.post(
          'product/update_item',
          edit.what === 'title'
            ? { item_id: id, item_name: edit.after.remote }
            : { item_id: id, image: { image_id_list: pending.imageIds } },
        );
      } catch (error) {
        if (error instanceof PlatformWriteError) {
          if (!error.uncertain) {
            delete state.pending;
            this.saveState(id, state);
          }
          throw new ServiceUnavailableException(error.reason);
        }
        throw error;
      }
      live = await oneItem(platform, id);
    }
    if (
      field(live, edit.what) !== edit.after.remote ||
      JSON.stringify(live.images) !== JSON.stringify(pending.imageIds) ||
      (edit.what === 'hero' && live.title !== pending.title)
    )
      throw new ConflictException('平台回读与所选版本不一致，请重新核对');
    if (action === 'rollback') last!.decision = 'reverted';
    if (edit.rollback) edit.decision = 'kept';
    state.history.push(edit);
    delete state.pending;
    delete state.snooze;
    this.s.db.transaction(() => {
      this.saveState(id, state);
      const latest = this.s.db.get<Report>(this.key('report'), 'current') || report;
      latest.items = latest.items.map((item) => (item.id === id ? live : item));
      this.s.db.put(this.key('report'), 'current', latest);
    });
    return { ok: true, version: edit.n };
  }
}
