/**
 * Live Shopee items that were listed by hand, before this tool, still need a group: 链接优化 compares
 * ad results per group, and the items already running ads are exactly these. The first time an item is
 * seen it is placed by its title and Shopee category; afterwards the operator's move is kept.
 */
export type LiveItem = { id: number; title: string; category: string };
const rules: { name: string; test: (item: LiveItem) => boolean }[] = [
  { name: '行车记录仪', test: (i) => i.category === '102526' || /dash\s*cam|dashcam|行车记录/i.test(i.title) },
  { name: '智能眼镜', test: (i) => /glasses|眼镜/i.test(i.title) },
  { name: '家居小电', test: (i) => /humidifier|purifier|加湿|除湿/i.test(i.title) },
  { name: '运动相机', test: (i) => /pocket\s*cam|action\s*cam|运动相机|口袋相机/i.test(i.title) },
  { name: '室内监控', test: (i) => /indoor|bulb|\bE27\b|astronaut|baby|室内|灯泡/i.test(i.title) },
  { name: '户外监控', test: (i) => /outdoor|solar|street\s*light|waterproof|户外|太阳能/i.test(i.title) },
];
export const suggestedGroup = (item: LiveItem) => rules.find((r) => r.test(item))?.name;
