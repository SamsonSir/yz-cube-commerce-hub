import { CommerceStore } from './cockpit-catalog-store';
import { PlatformWriteError } from './shopee-client';
import type { Platform, Data } from './cockpit-publish-platform';
import { simulatedCategories, simulatedAttributeTree } from './cockpit-phase-categories';
export const shopChannels = [
            { logistics_channel_id: 7001, enabled: true, logistics_channel_name: 'Standard' },
            { logistics_channel_id: 7002, enabled: true, logistics_channel_name: 'Express' },
            { logistics_channel_id: 7003, enabled: false, logistics_channel_name: 'Pickup' },
          ];
export class SimulatedCommerce implements Platform {
  constructor(
    private store: CommerceStore,
    private shop: string,
  ) {}
  private kind(name: string) {
    return 'simulation/' + this.shop + '/' + name;
  }
  private list(name: string) {
    return this.store.list<Data>(this.kind(name));
  }
  private save(name: string, id: number, data: Data) {
    this.store.put(this.kind(name), String(id), data);
  }
  private one(name: string, id: number) {
    const row = this.store.get<Data>(this.kind(name), String(id));
    if (!row) throw new PlatformWriteError(false, '模拟平台未找到记录');
    return row;
  }
  private seedStoreVouchers() {
    if (this.store.has(this.kind('voucher'), '2701')) return;
    const now = Math.floor(Date.now() / 1000);
    const shared = {start_time:now - 4 * 86400, end_time:now + 23 * 86400, reward_type:2, min_basket_price:0};
    this.store.transaction(() => {
      this.save('voucher', 2701, {...shared, voucher_id:2701, voucher_name:'新店-10%', voucher_type:1,
        percentage:10, max_price:0, usage_quantity:1000, current_usage:1});
      this.save('voucher', 2702, {...shared, voucher_id:2702, voucher_name:'新店-20%', voucher_type:2,
        percentage:20, max_price:500, usage_quantity:10, current_usage:10, item_id_list:[51,52,53,54,55,56,57,58,59,60]});
      this.save('voucher', 2703, {...shared, voucher_id:2703, voucher_name:'商品专享-15%', voucher_type:2,
        percentage:15, max_price:500, usage_quantity:100, current_usage:4, item_id_list:[71,73]});
    });
  }
  private voucher(row: Data) {
    // Older offline stores and minimal transport fixtures predate the usage counters.
    return {
      voucher_name:'模拟优惠券', reward_type:row.percentage ? 2 : 1, min_basket_price:0, max_price:0, discount_amount:0,
      usage_quantity:100, current_usage:0, start_time:1, end_time:4102444800, ...row,
    };
  }
  failNext(step: 1 | 2 | 3 | 4 | 5) {
    if (![1, 2, 3, 4, 5].includes(step)) throw Error('请选择第①至⑤步');
    this.store.put(this.kind('fault'), 'next', step);
  }
  async get(path: string, q: Data = {}): Promise<Data> {
    switch (path) {
      case 'product/get_category':
        return {
          category_list: simulatedCategories(),
        };
      case 'logistics/get_channel_list':
        return {
          logistics_channel_list: shopChannels,
        };
      case 'product/get_attribute_tree':
        return {
          list: [
            {
              category_id: Number(q.category_id_list),
              attribute_tree: simulatedAttributeTree(Number(q.category_id_list)),
            },
          ],
        };
      case 'product/get_item_limit':
        return {
          price_ratio_limit: 5,
          model_count_limit: { max_limit: 50 },
          item_name_length_limit: { min_limit: 3, max_limit: 100 },
          tier_variation_option_length_limit: { max_limit: 40 },
        };
      case 'product/get_item_list': {
        const items = this.list('item').filter((x) => x.item_status === q.item_status);
        const next = Number(q.offset) + Number(q.page_size);
        return { item: items.slice(q.offset, next), has_next_page: items.length > next, next_offset: next };
      }
      case 'product/get_item_base_info':
        return {
          item_list: String(q.item_id_list)
            .split(',')
            .map((id) => {
              const v = this.one('item', +id);
              if (v.item_status === 'REVIEWING' && v.reviewReads++ > 0) v.item_status = 'NORMAL';
              this.save('item', +id, v);
              return v;
            }),
        };
      case 'product/get_model_list':
        return { model: this.one('item', q.item_id).models, standardise_tier_variation: this.one('item', q.item_id).standardise_tier_variation };
      case 'add_on_deal/get_add_on_deal_list': {
        const offset = (q.page_no - 1) * q.page_size;
        const rows = this.list('deal').slice(offset,offset+q.page_size).map(({main_item_list,sub_item_list,...rest})=>rest);
        // Like Shopee: an empty result is null rather than [].
        return {add_on_deal_list:rows.length ? rows : null, more:false};
      }
      case 'add_on_deal/get_add_on_deal': {
        const {main_item_list,sub_item_list,...deal} = this.one('deal',q.add_on_deal_id);
        return deal;
      }
      case 'add_on_deal/get_add_on_deal_main_item':
      case 'add_on_deal/get_add_on_deal_sub_item': {
        const field = path.endsWith('main_item') ? 'main_item_list' : 'sub_item_list';
        const offset = (q.page_no - 1) * q.page_size;
        return {add_on_deal_id:q.add_on_deal_id,[field]:this.one('deal',q.add_on_deal_id)[field].slice(offset,offset+q.page_size)};
      }
      case 'discount/get_discount_list':
        return { discount_list: this.list('discount').slice((q.page_no - 1) * 100, q.page_no * 100) };
      case 'discount/get_discount':
        {
          const discount = this.one('discount', q.discount_id);
          const start = ((Number(q.page_no) || 1) - 1) * 100;
          return { ...discount, item_list: discount.item_list.slice(start, start + 100), more: discount.item_list.length > start + 100 };
        }
      case 'voucher/get_voucher_list':
        this.seedStoreVouchers();
        return { voucher_list: this.list('voucher').slice((q.page_no - 1) * 100, q.page_no * 100).map(v => this.voucher(v)) };
      case 'voucher/get_voucher':
        this.seedStoreVouchers();
        return this.voucher(this.one('voucher', q.voucher_id));
      default:
        throw Error('未定义的模拟查询 ' + path);
    }
  }
  async post(path: string, input: Data | FormData): Promise<Data> {
    const b = input as Data;
    const fault = this.store.get<number>(this.kind('fault'), 'next');
    const stages = ['product/init_tier_variation', 'discount/add_discount_item', 'voucher/update_voucher'];
    const addonFault = (fault === 4 || fault === 5) && path === 'add_on_deal/add_add_on_deal_main_item' &&
      this.one('deal', b.add_on_deal_id).promotion_type === (fault === 4 ? 1 : 0);
    if (fault && (stages[fault - 1] === path || addonFault)) {
      this.store.put(this.kind('fault'), 'next', 0);
      throw new PlatformWriteError(false, ['规格接口超时，规格没写进去', '折扣接口超时，折扣价没写进去', '商品券接口超时，商品没加进券','赠品接口超时','加购接口超时'][fault - 1]);
    }
    switch (path) {
      case 'media_space/upload_image': {
        if (!(input instanceof FormData) || !input.get('image')) throw Error('缺少图片');
        return { image_info: { image_id: 'sim-' + (await import('node:crypto')).randomUUID() } };
      }
      case 'product/add_item': {
        const id = 1000 + this.list('item').length;
        if (b.item_status !== 'UNLIST') throw Error('应先建未上架商品');
        this.save('item', id, { ...b, item_id: id, models: [], reviewReads: 0 });
        return { item_id: id };
      }
      case 'product/update_item': {
        const item=this.one('item',b.item_id);
        if(b.item_name) item.item_name=b.item_name;
        if(b.image) item.image={...item.image,image_id_list:b.image.image_id_list};
        this.save('item',b.item_id,item);return {};
      }
      case 'product/init_tier_variation': {
        const v = this.one('item', b.item_id);
        if (v.models.length) throw Error('不可重复初始化');
        v.standardise_tier_variation = b.standardise_tier_variation;
        v.models = b.model.map((m: Data, i: number) => ({ ...m, model_id: 100 + i }));
        this.save('item', b.item_id, v);
        return {};
      }
      case 'product/unlist_item': {
        const id = b.item_list[0].item_id,
          v = this.one('item', id);
        v.item_status = 'REVIEWING';
        this.save('item', id, v);
        return { success_list: [{ item_id: id }] };
      }
      case 'discount/add_discount': {
        const id = 2000 + this.list('discount').length;
        this.save('discount', id, { ...b, discount_id: id, item_list: [] });
        return { discount_id: id };
      }
      case 'discount/add_discount_item': {
        const v = this.one('discount', b.discount_id);
        if (b.item_list.some((item: Data) => this.list('discount').some(
          (d) => d.status !== 'ended' && (d.start_time ?? 0) < (v.end_time ?? Infinity) &&
            (v.start_time ?? 0) < (d.end_time ?? Infinity) && d.item_list.some((row: Data) => row.item_id === item.item_id)
        ))) return { error_list: [{ error: '商品已在折扣活动中' }] };
        v.item_list.push(...b.item_list);
        this.save('discount', b.discount_id, v);
        return { error_list: [] };
      }
      case 'discount/update_discount_item': {
        const d = this.one('discount', b.discount_id);
        for (const change of b.item_list) {
          const member = d.item_list.find((m:Data) => m.item_id === change.item_id);
          if (!member) throw new PlatformWriteError(false,'活动中没有该商品');
          Object.assign(member, change);
        }
        this.save('discount',b.discount_id,d);
        return {error_list:[]};
      }
      case 'discount/end_discount':
      case 'voucher/end_voucher':
      case 'add_on_deal/end_add_on_deal': {
        const [key,id] = path.startsWith('discount/') ? ['discount',b.discount_id] :
          path.startsWith('voucher/') ? ['voucher',b.voucher_id] : ['deal',b.add_on_deal_id];
        this.save(key,id,{...this.one(key,id),status:'ended'});
        return {};
      }
      case 'add_on_deal/add_add_on_deal': {
        const id = 1 + Math.max(3999,...this.list('deal').map(d => d.add_on_deal_id));
        this.save('deal',id,{...b,add_on_deal_id:id,main_item_list:[],sub_item_list:[]});
        return {add_on_deal_id:id};
      }
      case 'add_on_deal/update_add_on_deal': {
        const d = this.one('deal',b.add_on_deal_id);
        this.save('deal',b.add_on_deal_id,{...d,...b});
        return {};
      }
      case 'add_on_deal/add_add_on_deal_main_item':
      case 'add_on_deal/delete_add_on_deal_main_item':
      case 'add_on_deal/add_add_on_deal_sub_item':
      case 'add_on_deal/delete_add_on_deal_sub_item': {
        const deal = this.one('deal',b.add_on_deal_id);
        const main = path.endsWith('main_item');
        const field = main ? 'main_item_list':'sub_item_list';
        const add = path.startsWith('add_on_deal/add_');
        for (const item of b[field]) {
          const same = (v:Data) => v.item_id === item.item_id && (main || v.model_id === item.model_id);
          if (add) {
            if (deal[field].some(same)) throw new PlatformWriteError(false,'活动商品重复');
            deal[field].push(main ? {...item,status:1} : {item_id:item.item_id,model_id:item.model_id,status:1,
              sub_item_limit:item.sub_item_limit,price:{promo_price:item.sub_item_input_price,promo_input_price:item.sub_item_input_price}});
          } else deal[field] = deal[field].filter((v:Data) => !same(v));
        }
        this.save('deal',b.add_on_deal_id,deal);
        return {};
      }
      case 'discount/delete_discount_item': {
        const discount = this.one('discount', b.discount_id);
        discount.item_list = discount.item_list.filter((row: Data) => row.item_id !== b.item_id);
        this.save('discount', b.discount_id, discount);
        return {};
      }
      case 'voucher/add_voucher': {
        const id = 1 + Math.max(2999, ...this.list('voucher').map(v => Number(v.voucher_id)));
        this.save('voucher', id, { ...b, voucher_id: id });
        return { voucher_id: id };
      }
      case 'voucher/update_voucher': {
        const v = this.one('voucher', b.voucher_id);
        this.save('voucher', b.voucher_id, { ...v, ...b });
        return { voucher_id: b.voucher_id };
      }
      default:
        throw Error('未定义的模拟写入 ' + path);
    }
  }
}
