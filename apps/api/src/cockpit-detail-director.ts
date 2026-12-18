import { storageCategory } from './cockpit-catalog';
import type { OutlineRow } from './cockpit-phase-ai';

export type MarketProfile = {
  region: string;
  country: string;
  platform: string;
  language: string;
  languageNative: string;
  scriptRule: string;
  shopperCue: string;
  allowHan: boolean;
  headings: {
    comparison: string;
    dimensions: string;
    box: string;
    spec: string;
    eyebrow: string;
    standardModel: string;
    optionPrefix: string;
  };
};

export type DetailDesignSystem = {
  bg: string;
  bgGradient: string;
  cardBg: string;
  accent: string;
  text: string;
  subtext: string;
  hairline: string;
  headlineFont: string;
  photographyStyle: string;
  mood: string;
};

export type CategoryVisualDna = DetailDesignSystem & {
  archetype:
    | 'jewelry_watch'
    | 'smart_wearable'
    | 'security_camera'
    | 'action_dashcam'
    | 'smart_living'
    | 'accessory'
    | 'general';
  englishCategory: string;
  antiCgi: string;
  scenes: string[];
};

const MARKET_PROFILES: Record<string, MarketProfile> = {
  PH: {
    region: 'PH',
    country: 'Philippines',
    platform: 'Shopee Philippines',
    language: 'English',
    languageNative: 'English',
    scriptRule: 'English only — concise, natural e-commerce English for Philippine shoppers',
    shopperCue: 'modern Southeast Asian / Filipino lifestyle setting and model when a person appears',
    allowHan: false,
    headings: {
      comparison: 'Specifications',
      dimensions: 'Dimensions',
      box: "What's in the Box",
      spec: 'Choose Your Option',
      eyebrow: 'PRODUCT SPECIFICATIONS',
      standardModel: 'Product Details',
      optionPrefix: 'Option',
    },
  },
  SG: {
    region: 'SG',
    country: 'Singapore',
    platform: 'Shopee Singapore',
    language: 'English',
    languageNative: 'English',
    scriptRule: 'English only — clean, refined Singapore e-commerce English',
    shopperCue: 'modern Singapore urban lifestyle setting and model when a person appears',
    allowHan: false,
    headings: {
      comparison: 'Specifications',
      dimensions: 'Dimensions',
      box: "What's in the Box",
      spec: 'Choose Your Option',
      eyebrow: 'PRODUCT SPECIFICATIONS',
      standardModel: 'Product Details',
      optionPrefix: 'Option',
    },
  },
  MY: {
    region: 'MY',
    country: 'Malaysia',
    platform: 'Shopee Malaysia',
    language: 'Bahasa Melayu',
    languageNative: 'Bahasa Melayu',
    scriptRule: 'Bahasa Melayu (standard natural Malaysian e-commerce phrasing; technical units like 1080P/4G/WiFi may stay in Latin characters)',
    shopperCue: 'modern Malaysian / Southeast Asian lifestyle setting and model when a person appears',
    allowHan: false,
    headings: {
      comparison: 'Spesifikasi',
      dimensions: 'Dimensi',
      box: 'Kandungan Kotak',
      spec: 'Pilih Varian',
      eyebrow: 'SPESIFIKASI PRODUK',
      standardModel: 'Butiran Produk',
      optionPrefix: 'Pilihan',
    },
  },
  TH: {
    region: 'TH',
    country: 'Thailand',
    platform: 'Shopee Thailand',
    language: 'Thai',
    languageNative: 'ไทย',
    scriptRule: 'Thai script (ภาษาไทย) — concise natural Thai e-commerce phrasing; technical units like 1080P/4G/WiFi may stay in Latin characters',
    shopperCue: 'modern Thai / Southeast Asian lifestyle setting and model when a person appears',
    allowHan: false,
    headings: {
      comparison: 'ข้อมูลจำเพาะ',
      dimensions: 'ขนาดสินค้า',
      box: 'อุปกรณ์ในกล่อง',
      spec: 'เลือกตัวเลือก',
      eyebrow: 'PRODUCT SPECIFICATIONS',
      standardModel: 'รายละเอียดสินค้า',
      optionPrefix: 'ตัวเลือก',
    },
  },
  VN: {
    region: 'VN',
    country: 'Vietnam',
    platform: 'Shopee Vietnam',
    language: 'Vietnamese',
    languageNative: 'Tiếng Việt',
    scriptRule: 'Vietnamese (Tiếng Việt with accurate diacritics) — crisp natural Vietnamese e-commerce copy',
    shopperCue: 'modern Vietnamese / Southeast Asian lifestyle setting and model when a person appears',
    allowHan: false,
    headings: {
      comparison: 'Thông số kỹ thuật',
      dimensions: 'Kích thước',
      box: 'Trong hộp gồm',
      spec: 'Chọn phiên bản',
      eyebrow: 'THÔNG SỐ SẢN PHẨM',
      standardModel: 'Chi tiết sản phẩm',
      optionPrefix: 'Phiên bản',
    },
  },
  ID: {
    region: 'ID',
    country: 'Indonesia',
    platform: 'Shopee Indonesia',
    language: 'Indonesian',
    languageNative: 'Bahasa Indonesia',
    scriptRule: 'Bahasa Indonesia — natural concise Indonesian e-commerce copy',
    shopperCue: 'modern Indonesian / Southeast Asian lifestyle setting and model when a person appears',
    allowHan: false,
    headings: {
      comparison: 'Spesifikasi',
      dimensions: 'Dimensi',
      box: 'Isi Paket',
      spec: 'Pilih Varian',
      eyebrow: 'SPESIFIKASI PRODUK',
      standardModel: 'Detail Produk',
      optionPrefix: 'Varian',
    },
  },
  TW: {
    region: 'TW',
    country: 'Taiwan',
    platform: 'Shopee Taiwan',
    language: 'Traditional Chinese',
    languageNative: '繁體中文',
    scriptRule: 'Traditional Chinese (繁體中文) only — natural Taiwanese e-commerce wording, never Simplified Chinese',
    shopperCue: 'modern East Asian / Taiwanese lifestyle setting and model when a person appears',
    allowHan: true,
    headings: {
      comparison: '商品規格',
      dimensions: '商品尺寸',
      box: '包裝內容',
      spec: '款式選擇',
      eyebrow: 'PRODUCT SPECIFICATIONS',
      standardModel: '商品詳情',
      optionPrefix: '款式',
    },
  },
  BR: {
    region: 'BR',
    country: 'Brazil',
    platform: 'Shopee Brazil',
    language: 'Portuguese',
    languageNative: 'Português',
    scriptRule: 'Brazilian Portuguese (Português do Brasil) — natural concise e-commerce copy',
    shopperCue: 'modern Brazilian lifestyle setting and model when a person appears',
    allowHan: false,
    headings: {
      comparison: 'Especificações',
      dimensions: 'Dimensões',
      box: 'Conteúdo da Embalagem',
      spec: 'Escolha sua Opção',
      eyebrow: 'ESPECIFICAÇÕES DO PRODUTO',
      standardModel: 'Detalhes do Produto',
      optionPrefix: 'Opção',
    },
  },
  MX: {
    region: 'MX',
    country: 'Mexico',
    platform: 'Shopee Mexico',
    language: 'Spanish',
    languageNative: 'Español',
    scriptRule: 'Latin American Spanish (Español) — natural concise e-commerce copy',
    shopperCue: 'modern Latin American lifestyle setting and model when a person appears',
    allowHan: false,
    headings: {
      comparison: 'Especificaciones',
      dimensions: 'Dimensiones',
      box: 'Contenido del Paquete',
      spec: 'Elige tu Opción',
      eyebrow: 'ESPECIFICACIONES DEL PRODUCTO',
      standardModel: 'Detalles del Producto',
      optionPrefix: 'Opción',
    },
  },
  CO: {
    region: 'CO',
    country: 'Colombia',
    platform: 'Shopee Colombia',
    language: 'Spanish',
    languageNative: 'Español',
    scriptRule: 'Latin American Spanish (Español) — natural concise e-commerce copy',
    shopperCue: 'modern Latin American lifestyle setting and model when a person appears',
    allowHan: false,
    headings: {
      comparison: 'Especificaciones',
      dimensions: 'Dimensiones',
      box: 'Contenido del Paquete',
      spec: 'Elige tu Opción',
      eyebrow: 'ESPECIFICACIONES DEL PRODUCTO',
      standardModel: 'Detalles del Producto',
      optionPrefix: 'Opción',
    },
  },
  CL: {
    region: 'CL',
    country: 'Chile',
    platform: 'Shopee Chile',
    language: 'Spanish',
    languageNative: 'Español',
    scriptRule: 'Latin American Spanish (Español) — natural concise e-commerce copy',
    shopperCue: 'modern Latin American lifestyle setting and model when a person appears',
    allowHan: false,
    headings: {
      comparison: 'Especificaciones',
      dimensions: 'Dimensiones',
      box: 'Contenido del Paquete',
      spec: 'Elige tu Opción',
      eyebrow: 'ESPECIFICACIONES DEL PRODUCTO',
      standardModel: 'Detalles del Producto',
      optionPrefix: 'Opción',
    },
  },
};

export function marketProfile(region?: string, languageOverride?: string): MarketProfile {
  const code = (region || 'PH').trim().toUpperCase();
  const base = MARKET_PROFILES[code] ?? {
    ...MARKET_PROFILES.PH,
    region: code || 'PH',
    country: code || 'Philippines',
    platform: code ? `Shopee ${code}` : 'Shopee Philippines',
  };
  if (!languageOverride?.trim()) return base;
  const lang = languageOverride.trim();
  const allowHan = /中文|chinese|繁體|简体/i.test(lang);
  return {
    ...base,
    language: lang,
    languageNative: lang,
    allowHan,
    scriptRule: `${lang} — concise, natural e-commerce copy for ${base.country} shoppers`,
  };
}

export function localizedFactHeading(
  key: 'comparison' | 'dimensions' | 'box' | 'spec',
  region?: string,
): string {
  return marketProfile(region).headings[key];
}

const UNIVERSAL_SCENES = [
  'Everyday Practical Use',
  'Close-Up Craftsmanship',
  'Daily Lifestyle Pairing',
  'Personal & Gift Use',
  'On-the-Go Carry',
  'Compact Storage Fit',
  'Weekend Routine',
  'Indoor Natural Light',
];

export function categoryVisualDna(category: string, productName = ''): CategoryVisualDna {
  const combined = `${category} ${productName}`.toLowerCase();

  // 1. Jewelry, quartz watches & fashion accessories (exclude smartwatches)
  if (
    (/石英表|腕表|女士手表|时尚手表|首饰|饰品|项链|手链|手镯|戒指|耳环|quartz|analog watch|jewelry|bracelet|necklace/.test(
      combined,
    ) ||
      (/手表|watch/.test(combined) && !/智能|smart/.test(combined)))
  ) {
    return {
      archetype: 'jewelry_watch',
      englishCategory: 'Quartz Watch & Fashion Accessory',
      bg: '#FAF6F0',
      bgGradient: '#F1E8DB',
      cardBg: '#FFFFFF',
      accent: '#9A7842',
      text: '#2A221B',
      subtext: '#6E6154',
      hairline: '#E6DBC9',
      headlineFont: 'Refined high-contrast editorial serif headline with clean light geometric sans-serif body',
      photographyStyle:
        '5200K warm diffused studio natural light, soft sculptural shadows on cream travertine stone, warm linen or brushed champagne surfaces',
      mood: 'Quiet luxury jewelry editorial, refined, feminine, uncluttered and high-trust',
      antiCgi:
        'Authentic polished/brushed metal sheen, realistic micro-sparkle on faceted stones, subtle glass crystal reflection over dial, natural physical contact shadows on wrist or stone pedestal — NEVER synthetic plastic 3D glow or vertical floating cutout',
      scenes: [
        'Daily Chic Styling',
        'Evening & Gift Occasion',
        'Wrist Close-Up Pairing',
        'Coffee & Commute Wear',
      ],
    };
  }

  // 2. Smart wearables (smartwatch, smart glasses, earbuds)
  if (/智能手表|智能手环|智能眼镜|蓝牙耳机|耳机|smart\s?watch|smart\s?glasses|earbuds|wearable/.test(combined)) {
    const isGlasses = /眼镜|glasses/.test(combined);
    return {
      archetype: 'smart_wearable',
      englishCategory: isGlasses ? 'Smart Glasses' : 'Smart Wearable',
      bg: '#F4F6F9',
      bgGradient: '#E8EEF6',
      cardBg: '#FFFFFF',
      accent: '#2563EB',
      text: '#111827',
      subtext: '#4B5563',
      hairline: '#DCE4EF',
      headlineFont: 'Clean modern geometric semi-bold sans-serif headline with airy lightweight sans-serif body',
      photographyStyle:
        '5500K crisp daylight editorial lighting, shallow natural depth of field, authentic active urban lifestyle photography',
      mood: 'Sleek modern wearable tech-lifestyle, energetic yet clean and credible',
      antiCgi:
        'Realistic glass screen sheen, authentic strap/frame texture, natural wrist/face ergonomics and skin texture when worn, grounded shadows, zero artificial sci-fi holograms',
      scenes: isGlasses
        ? ['Outdoor Walks', 'Hands-Free Recording', 'Daily Wear', 'Weekend Cycling']
        : ['Daily Commute Wear', 'Workout & Active Lifestyle', 'Wrist Check & Notifications', 'Weekend Casual Wear'],
    };
  }

  // 3. Action cam / Dash cam
  if (/行车记录仪|运动相机|dash\s?cam|action\s?cam/.test(combined)) {
    const isDash = /行车记录仪|dash/.test(combined);
    return {
      archetype: 'action_dashcam',
      englishCategory: isDash ? 'Dash Cam' : 'Action Camera',
      bg: '#F4F6F8',
      bgGradient: '#E7ECF2',
      cardBg: '#FFFFFF',
      accent: '#D97706',
      text: '#0F172A',
      subtext: '#475569',
      hairline: '#D8E0EA',
      headlineFont: 'Strong clean geometric sans-serif headline with crisp technical sans-serif body',
      photographyStyle:
        'Crisp natural automotive or outdoor daylight photography with high clarity and authentic mounting perspective',
      mood: 'Reliable, sharp, road-ready or adventure-ready commercial tech editorial',
      antiCgi:
        'Authentic matte casing grain, real optical lens reflection, physically mounted bracket/windshield contact, realistic road/outdoor reflections',
      scenes: isDash
        ? ['Daily Commutes', 'Road Trips', 'City Driving', 'Highway Driving']
        : ['Outdoor Cycling', 'Travel Vlog', 'Weekend Adventure', 'Helmet & Handlebar Mount'],
    };
  }

  // 4. Security cameras & webcams
  if (/室内监控|户外监控|监控|摄像|摄像头|网络摄像头|camera|webcam|cctv|solar/.test(combined)) {
    const isOutdoor = /户外|室外|太阳能|outdoor|solar/.test(combined);
    const isWebcam = /网络摄像头|电脑摄像|webcam|usb/.test(combined);
    return {
      archetype: 'security_camera',
      englishCategory: isWebcam
        ? 'USB Webcam'
        : isOutdoor
          ? 'Outdoor Security Camera'
          : 'Indoor Security Camera',
      bg: '#F2F5FA',
      bgGradient: '#E5ECF6',
      cardBg: '#FFFFFF',
      accent: '#1D4ED8',
      text: '#0F172A',
      subtext: '#475569',
      hairline: '#D7E1EE',
      headlineFont: 'Clean modern geometric bold sans-serif headline with clear technical sans-serif body',
      photographyStyle:
        '5500K clean smart-home daylight or authentic twilight outdoor security lighting, trustworthy editorial clarity',
      mood: 'High-trust smart home protection, crisp, architectural and uncluttered',
      antiCgi:
        'Authentic matte ABS housing and optical lens reflections, physically mounted on ceiling/wall/monitor/table with realistic contact shadows, never floating mid-air',
      scenes: isWebcam
        ? ['Online Meetings', 'Video Calls', 'Remote Classes', 'Livestream Desk']
        : isOutdoor
          ? ['Garden Security', 'Entryway Monitoring', 'Yard Security', 'Garage Monitoring']
          : ['Home Monitoring', 'Baby Room', 'Pet Monitoring', 'Entryway Check'],
    };
  }

  if (storageCategory.test(combined)) {
    return {
      archetype: 'smart_living', englishCategory: 'Home Storage & Furniture',
      bg: '#F7F3EC', bgGradient: '#EAE1D4', cardBg: '#FFFFFF', accent: '#786047',
      text: '#28251F', subtext: '#5F574C', hairline: '#E0D6CA',
      headlineFont: 'Understated architectural sans-serif with readable captions',
      photographyStyle: 'Warm minimalist home photography with window daylight, natural wood and realistic textiles',
      mood: 'Calm, warm and practical home organization',
      antiCgi: 'Keep actual proportions, visible joints and accurate finishes, with realistic contact shadows and room scale',
      scenes: /碗碟|灶台|沥水|水桶/.test(combined) ? ['Kitchen Counter', 'Kitchen Storage']
        : /晾衣/.test(combined) ? ['Balcony Laundry', 'Laundry Room']
        : /书桌|写字桌|转角桌|折叠桌|方桌/.test(combined) ? ['Study Corner', 'Home Office']
        : ['Bedroom Storage', 'Everyday Home Organization'],
    };
  }

  // 5. Smart living, projectors, smart locks, small appliances & home items
  if (/投影|门锁|智能锁|台灯|加湿|除湿|风扇|净化|家电|家居|收纳|灯|projector|lock|lamp|humidifier/.test(combined)) {
    const isProjector = /投影|projector/.test(combined);
    const isLock = /门锁|智能锁|lock/.test(combined);
    return {
      archetype: 'smart_living',
      englishCategory: isProjector ? 'Smart Projector' : isLock ? 'Smart Door Lock' : 'Smart Home Product',
      bg: '#F7F5F2',
      bgGradient: '#EDE8E0',
      cardBg: '#FFFFFF',
      accent: '#7C6548',
      text: '#1F2421',
      subtext: '#5A605C',
      hairline: '#E2DDD4',
      headlineFont: 'Clean architectural sans-serif headline with light refined body sans-serif',
      photographyStyle:
        '5000K warm modern architectural daylight or cozy ambient evening interior lighting, calm clean home aesthetic',
      mood: 'Warm minimalist smart living, inviting, calm and dependable',
      antiCgi:
        'Realistic brushed/matte surfaces, authentic interior light falloff, physically resting on table/shelf/door with soft natural contact shadows',
      scenes: isProjector
        ? ['Cozy Bedroom Cinema', 'Living Room Movie Night', 'Compact Wall Projection', 'Weekend Friends Gathering']
        : isLock
          ? ['Front Door Entry', 'Apartment Security', 'Keyless Family Access', 'Office Door Access']
          : ['Modern Living Room', 'Cozy Bedroom', 'Daily Home Routine', 'Compact Space Fit'],
    };
  }

  // 6. Accessories: memory cards, cables, power adapters, mounts, UPS
  if (/内存卡|存储卡|tf卡|sd卡|延长线|电源|支架|配件|ups|memory card|micro\s?sd|cable|adapter|mount/.test(combined)) {
    const isCard = /内存卡|存储卡|tf卡|sd卡|memory card|micro\s?sd/.test(combined);
    return {
      archetype: 'accessory',
      englishCategory: isCard ? 'Memory Card' : 'Device Accessory',
      bg: '#F5F7FA',
      bgGradient: '#E9EEF5',
      cardBg: '#FFFFFF',
      accent: '#1E40AF',
      text: '#0F172A',
      subtext: '#475569',
      hairline: '#D9E2EC',
      headlineFont: 'Clean technical geometric sans-serif headline with sharp legible sans-serif body',
      photographyStyle:
        '5500K crisp studio macro photography on clean matte light-grey or slate architectural surface with clear shadows',
      mood: 'Dependable utilitarian tech precision, crisp, neat and informative',
      antiCgi:
        'Sharp readable physical printing on the product surface, realistic metal contacts or cable jacket texture, grounded studio macro framing',
      scenes: isCard
        ? ['Security Camera Storage', 'Dash Cam Continuous Loop', 'Action Cam Expansion', 'Everyday Device Compatibility']
        : ['Clean Installation & Fit', 'Everyday Setup Compatibility', 'Reliable Daily Backup', 'Compact Storage & Use'],
    };
  }

  // 7. Generic universal editorial fallback (never Desk Setup!)
  return {
    archetype: 'general',
    englishCategory: 'Product',
    bg: '#F8F6F2',
    bgGradient: '#EFEBE4',
    cardBg: '#FFFFFF',
    accent: '#374151',
    text: '#1C1917',
    subtext: '#57534E',
    hairline: '#E5E1D8',
    headlineFont: 'Clean modern editorial sans-serif headline with light readable body sans-serif',
    photographyStyle:
      '5300K soft diffused natural studio lighting, balanced whitespace, realistic surface texture and natural shadows',
    mood: 'Refined modern e-commerce editorial, authentic, clean and trustworthy',
    antiCgi:
      'Authentic physical materials, natural micro-textures and reflections, physically grounded placement with soft contact shadows, no synthetic floating cutouts',
    scenes: UNIVERSAL_SCENES.slice(0, 4),
  };
}

export function detailScenePool(category: string, productName = ''): string[] {
  const dna = categoryVisualDna(category, productName);
  return [...new Set([...dna.scenes, ...UNIVERSAL_SCENES])];
}

const HEX_COLOR = /^#[0-9A-Fa-f]{6}$/;
const safeHex = (value: unknown, fallback: string) =>
  typeof value === 'string' && HEX_COLOR.test(value.trim()) ? value.trim().toUpperCase() : fallback;
const safeShort = (value: unknown, fallback: string, max = 220) =>
  typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : fallback;

export function sanitizeDesignSystem(raw: unknown, fallback: CategoryVisualDna): DetailDesignSystem {
  const obj = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  return {
    bg: safeHex(obj.bg, fallback.bg),
    bgGradient: safeHex(obj.bgGradient, fallback.bgGradient),
    cardBg: safeHex(obj.cardBg, fallback.cardBg),
    accent: safeHex(obj.accent, fallback.accent),
    text: safeHex(obj.text, fallback.text),
    subtext: safeHex(obj.subtext, fallback.subtext),
    hairline: safeHex(obj.hairline, fallback.hairline),
    headlineFont: safeShort(obj.headlineFont, fallback.headlineFont, 160),
    photographyStyle: safeShort(obj.photographyStyle, fallback.photographyStyle, 220),
    mood: safeShort(obj.mood, fallback.mood, 160),
  };
}

function slotCameraDirection(key: string, dna: CategoryVisualDna, market: MarketProfile): string {
  switch (key) {
    case 'selling-point':
    case 'head':
      return (
        'Commercial macro/hero feature highlight shot. Position the product naturally on a tasteful physical surface or minimal architectural pedestal at a flattering 3/4 or macro angle that clearly showcases the verified feature. ' +
        'Reserve generous, uncluttered negative space (at least top 25–30% or one clean side third) for the headline typography so text never collides with the product.'
      );
    case 'scene':
      return (
        `Authentic lifestyle photograph depicting the product used naturally in a realistic real-world environment suited to ${market.shopperCue}. ` +
        (dna.archetype === 'jewelry_watch'
          ? 'Show the item worn naturally on a wrist or styled gracefully on a real vanity/café/evening table with refined props and soft shallow depth of field. '
          : dna.archetype === 'smart_wearable'
            ? 'Show the wearable naturally worn in motion or everyday use with realistic ergonomics and natural ambient lighting. '
            : 'Show the product physically mounted, placed, or operated in its real intended setting at accurate real-world scale. ') +
        'CRITICAL: NEVER paste an upright floating product cutout on top of a scene! The product MUST obey physical gravity, perspective, and contact lighting. Keep an uncluttered quiet zone (25%+ of frame) for the headline.'
      );
    case 'box':
      return (
        'Clean organized overhead or 30-degree studio flat-lay on a matte neutral surface matching the palette. Display only verified included items neatly spaced with clean alignment and soft contact shadows, leaving top whitespace for the headline.'
      );
    case 'spec':
      return (
        'Clean editorial option showcase on a calm matching studio backdrop with clear visual separation, soft shadows, and generous header breathing room.'
      );
    default:
      return (
        'High-converting commercial product detail photograph highlighting the slot visual brief with balanced negative space, crisp hierarchy, and authentic lighting.'
      );
  }
}

export type DetailPromptOptions = {
  region?: string;
  category?: string;
  productName?: string;
  variant?: number;
};

export function buildDetailDirectorPrompt(row: OutlineRow, opts: DetailPromptOptions = {}): string {
  const market = marketProfile(opts.region);
  const dna = categoryVisualDna(opts.category || '', opts.productName || '');
  const ds = row.designSystem ? sanitizeDesignSystem(row.designSystem, dna) : dna;
  const variant = opts.variant ?? 0;

  const visualBrief = row.scenePromptEn?.trim() || row.scene.trim();
  const subtext =
    row.subtext?.trim() && row.subtext.trim().toLowerCase() !== row.text.trim().toLowerCase()
      ? row.subtext.trim()
      : '';

  const lines: string[] = [
    `[ROLE & MARKET]`,
    `Senior e-commerce commercial art director and studio photographer creating a 1:1 square high-converting product detail image for ${market.platform} (${market.country}).`,
    `Target shopper copy language: ${market.language} (${market.scriptRule}).`,
    ``,
    `[LOCKED BRAND DESIGN SYSTEM — STAY STRICTLY CONSISTENT ACROSS ALL LISTING IMAGES]`,
    `- Canvas / Background: ${ds.bg} (soft gradient/surface tone: ${ds.bgGradient})`,
    `- Accent Color: ${ds.accent}`,
    `- Primary Headline Color: ${ds.text} | Secondary Text Color: ${ds.subtext}`,
    `- Typography Style: ${ds.headlineFont}`,
    `- Photography & Lighting: ${ds.photographyStyle}`,
    `- Overall Mood: ${ds.mood}`,
    `- Maintain an editorial, clean, modern brand aesthetic. Do NOT wrap the canvas in loud generic blue/yellow discount promo banners or cluttered borders.`,
    ``,
    `[PRODUCT VISUAL IDENTITY & STRICT FIDELITY]`,
    row.visualIdentity?.trim()
      ? `Physical product appearance from reference photo: ${row.visualIdentity.trim()}`
      : `Preserve the exact physical product from the reference white-background photo (${dna.englishCategory}).`,
    `Keep exact silhouette, proportions, materials, finishes, stone/lens/button count, colors, and physical construction identical to the reference photo. Never alter hardware, add unverified accessories, or invent extra parts.`,
    ``,
    `[STRICT LOGO & SURFACE MARKING RULE]`,
    `Any tiny text, dial marking, model engraving, or technical print physically on the reference product MUST remain strictly in its original tiny position and perspective on the product surface.`,
    `NEVER extract, enlarge, repeat, or convert any letters/wordmark seen on the product into a poster header logo, corner brand badge, watermark, or decorative banner. Do NOT invent or add any brand logo, store name, or watermark anywhere on the image.`,
    ``,
    `[SLOT COMPOSITION & CAMERA DIRECTION]`,
    slotCameraDirection(row.key, dna, market),
    variant > 0
      ? `Composition Variation #${variant + 1}: Choose a slightly different camera angle, surface styling, or lighting balance from a standard front angle while keeping the exact same product and locked design system.`
      : '',
    ``,
    `[VISUAL BRIEF FOR THIS SLOT — ART DIRECTION ONLY, DO NOT PRINT AS TEXT]`,
    `Scene & visual staging: ${visualBrief}`,
    row.basis ? `Verified physical feature to depict visually (reference only — do NOT print raw text): ${row.basis}` : '',
    ``,
    `[ON-IMAGE TEXT — EXACT TYPOGRAPHY TO RENDER]`,
    `Render ONLY the following exact shopper-facing text in ${market.language} (${market.scriptRule}), placed cleanly in open negative space with strong contrast and generous margin (never overlapping the product):`,
    `- Primary Headline: "${row.text.trim()}"`,
    subtext ? `- Supporting Subtext (smaller, refined, understated): "${subtext}"` : `- Supporting Subtext: NONE (render only the single Primary Headline above)`,
    ``,
    `[STRICT NEGATIVE TEXT & GRAPHIC RULES]`,
    `- Render ZERO additional text beyond the exact ON-IMAGE TEXT above. Do NOT duplicate the headline, do NOT append a raw parameter/evidence bar at the bottom, and do NOT invent bullet lists or feature callouts.`,
    `- NEVER print "Illustrative", "Illustrative Scenario", "For illustration only", "Demo", "Sample", price tags, discount stickers, "HOT/SALE" badges, or unverified claims (such as waterproof/warranty certifications not in verified facts).`,
    `- NEVER print prompt headings, field names, or art-direction notes on the image.`,
    !market.allowHan
      ? `- ZERO Chinese / CJK characters anywhere on the image (every visible typographic character must belong to ${market.language}).`
      : `- Use Traditional Chinese (繁體中文) only — ZERO Simplified Chinese characters.`,
    ``,
    `[REALISM & ANTI-CGI QUALITY CONSTRAINTS]`,
    dna.antiCgi,
    `Magazine-grade commercial photography, sharp legible typography with clean kerning and accurate spelling, balanced whitespace, zero crooked or garbled letters.`,
  ];

  return lines.filter((line, idx, arr) => line !== '' || (idx > 0 && arr[idx - 1] !== '')).join('\n');
}

export function buildCleanReferenceContext(row: OutlineRow, opts: DetailPromptOptions = {}): string {
  const market = marketProfile(opts.region);
  const parts = [
    `Market: ${market.platform} (${market.language}).`,
    row.basis ? `Verified product attribute to reflect visually (do NOT print verbatim as extra bar): ${row.basis}.` : '',
    `Render ONLY the exact ON-IMAGE TEXT specified in the prompt. Never add header logos, "Illustrative" labels, or extra captions.`,
  ].filter(Boolean);
  return parts.join(' ');
}

export function buildDetailReviewCriteria(opts: { region?: string; row?: OutlineRow } = {}): string {
  const market = marketProfile(opts.region);
  const parts = [
    'Compare visible product geometry, proportions, color, finish, details, and quantity strictly against the reference white-background photo.',
    'Flag as needs_review if any tiny text/marking from the product was extracted or enlarged into a floating poster header or corner brand logo.',
    'Flag as needs_review if the image prints "Illustrative" disclaimer pills, duplicate raw evidence bars, garbled/misspelled text, or awkward floating vertical cutouts disconnected from the scene.',
    !market.allowHan
      ? `Verify visible on-image typography is clean ${market.language} with ZERO stray Chinese/CJK characters.`
      : 'Verify visible on-image typography is clean Traditional Chinese (繁體中文) with no garbled characters.',
  ];
  if (opts.row?.text) {
    parts.push(`Expected primary headline text: "${opts.row.text}".`);
  }
  return parts.join(' ');
}

const SPEC_KEY_LABELS: Record<string, { en: string; tw?: string; vi?: string; id?: string; ms?: string; pt?: string; es?: string; th?: string }> = {
  displaytype: { en: 'Display', tw: '顯示類型', vi: 'Loại hiển thị', id: 'Tampilan', ms: 'Paparan', pt: 'Visor', es: 'Pantalla', th: 'หน้าปัด' },
  caseshape: { en: 'Case Shape', tw: '錶殼形狀', vi: 'Kiểu mặt', id: 'Bentuk Case', ms: 'Bentuk Kes', pt: 'Formato da Caixa', es: 'Forma de Caja', th: 'รูปทรงตัวเรือน' },
  casecolor: { en: 'Case Color', tw: '錶殼顏色', vi: 'Màu vỏ', id: 'Warna Case', ms: 'Warna Kes', pt: 'Cor da Caixa', es: 'Color de Caja', th: 'สีตัวเรือน' },
  casematerial: { en: 'Case Material', tw: '錶殼材質', vi: 'Chất liệu vỏ', id: 'Bahan Case', ms: 'Bahan Kes', pt: 'Material da Caixa', es: 'Material de Caja' },
  bandcolor: { en: 'Band Color', tw: '錶帶顏色', vi: 'Màu dây', id: 'Warna Tali', ms: 'Warna Tali', pt: 'Cor da Pulseira', es: 'Color de Correa', th: 'สีสาย' },
  bandmaterial: { en: 'Band Material', tw: '錶帶材質', vi: 'Chất liệu dây', id: 'Bahan Tali', ms: 'Bahan Tali', pt: 'Material da Pulseira', es: 'Material de Correa' },
  strapcolor: { en: 'Strap Color', tw: '錶帶顏色', vi: 'Màu dây', id: 'Warna Tali', ms: 'Warna Tali', pt: 'Cor da Pulseira', es: 'Color de Correa' },
  strapmaterial: { en: 'Strap Material', tw: '錶帶材質', vi: 'Chất liệu dây', id: 'Bahan Tali', ms: 'Bahan Tali', pt: 'Material da Pulseira', es: 'Material de Correa' },
  dialcolor: { en: 'Dial Color', tw: '錶盤顏色', vi: 'Màu mặt số', id: 'Warna Dial', ms: 'Warna Dial', pt: 'Cor do Mostrador', es: 'Color de Esfera', th: 'สีหน้าปัด' },
  hourmarkers: { en: 'Hour Markers', tw: '刻度樣式', vi: 'Vạch giờ', id: 'Penanda Jam', ms: 'Penanda Jam', pt: 'Marcadores', es: 'Marcadores' },
  embellishments: { en: 'Details', tw: '裝飾細節', vi: 'Chi tiết', id: 'Detail', ms: 'Perincian', pt: 'Detalhes', es: 'Detalles' },
  movement: { en: 'Movement', tw: '機芯類型', vi: 'Bộ máy', id: 'Mesin', ms: 'Pergerakan', pt: 'Movimento', es: 'Movimiento' },
  waterresistance: { en: 'Water Resistance', tw: '防水等級', vi: 'Chống nước', id: 'Tahan Air', ms: 'Kalis Air', pt: 'Resistência à Água', es: 'Resistencia al Agua' },
  waterproof: { en: 'Water Resistance', tw: '防水等級', vi: 'Chống nước', id: 'Tahan Air', ms: 'Kalis Air', pt: 'Resistência à Água', es: 'Resistencia al Agua' },
  resolution: { en: 'Resolution', tw: '解析度', vi: 'Độ phân giải', id: 'Resolusi', ms: 'Resolusi', pt: 'Resolução', es: 'Resolución' },
  power: { en: 'Power', tw: '供電方式', vi: 'Nguồn điện', id: 'Daya', ms: 'Kuasa', pt: 'Energia', es: 'Alimentación' },
  network: { en: 'Connectivity', tw: '連線方式', vi: 'Kết nối', id: 'Konektivitas', ms: 'Sambungan', pt: 'Conectividade', es: 'Conectividad' },
  connectivity: { en: 'Connectivity', tw: '連線方式', vi: 'Kết nối', id: 'Konektivitas', ms: 'Sambungan', pt: 'Conectividade', es: 'Conectividad' },
  features: { en: 'Key Features', tw: '核心功能', vi: 'Tính năng', id: 'Fitur Utama', ms: 'Ciri Utama', pt: 'Recursos', es: 'Funciones' },
  dimensions: { en: 'Dimensions', tw: '商品尺寸', vi: 'Kích thước', id: 'Dimensi', ms: 'Dimensi', pt: 'Dimensões', es: 'Dimensiones' },
  size: { en: 'Size', tw: '尺寸', vi: 'Kích thước', id: 'Ukuran', ms: 'Saiz', pt: 'Tamanho', es: 'Tamaño' },
  weight: { en: 'Weight', tw: '重量', vi: 'Trọng lượng', id: 'Berat', ms: 'Berat', pt: 'Peso', es: 'Peso' },
  battery: { en: 'Battery', tw: '電池容量', vi: 'Pin', id: 'Baterai', ms: 'Bateri', pt: 'Bateria', es: 'Batería' },
  batterycapacity: { en: 'Battery', tw: '電池容量', vi: 'Dung lượng pin', id: 'Kapasitas Baterai', ms: 'Kapasiti Bateri', pt: 'Bateria', es: 'Batería' },
  storage: { en: 'Storage', tw: '儲存支援', vi: 'Lưu trữ', id: 'Penyimpanan', ms: 'Storan', pt: 'Armazenamento', es: 'Almacenamiento' },
  capacity: { en: 'Capacity', tw: '容量', vi: 'Dung lượng', id: 'Kapasitas', ms: 'Kapasiti', pt: 'Capacidade', es: 'Capacidad' },
  lens: { en: 'Lens', tw: '鏡頭', vi: 'Ống kính', id: 'Lensa', ms: 'Lensa', pt: 'Lente', es: 'Lente' },
  material: { en: 'Material', tw: '材質', vi: 'Chất liệu', id: 'Bahan', ms: 'Bahan', pt: 'Material', es: 'Material' },
  color: { en: 'Color', tw: '顏色', vi: 'Màu sắc', id: 'Warna', ms: 'Warna', pt: 'Cor', es: 'Color' },
  colour: { en: 'Color', tw: '顏色', vi: 'Màu sắc', id: 'Warna', ms: 'Warna', pt: 'Cor', es: 'Color' },
  interface: { en: 'Interface', tw: '介面', vi: 'Cổng kết nối', id: 'Antarmuka', ms: 'Antara Muka', pt: 'Interface', es: 'Interfaz' },
  // Chinese parameter keys
  尺寸: { en: 'Dimensions', tw: '商品尺寸', vi: 'Kích thước', id: 'Dimensi', ms: 'Dimensi', pt: 'Dimensões', es: 'Dimensiones' },
  分辨率: { en: 'Resolution', tw: '解析度', vi: 'Độ phân giải', id: 'Resolusi', ms: 'Resolusi', pt: 'Resolução', es: 'Resolución' },
  供电方式: { en: 'Power', tw: '供電方式', vi: 'Nguồn điện', id: 'Daya', ms: 'Kuasa', pt: 'Energia', es: 'Alimentación' },
  联网方式: { en: 'Connectivity', tw: '連線方式', vi: 'Kết nối', id: 'Konektivitas', ms: 'Sambungan', pt: 'Conectividade', es: 'Conectividad' },
  网络协议: { en: 'Connectivity', tw: '連線方式', vi: 'Kết nối', id: 'Konektivitas', ms: 'Sambungan', pt: 'Conectividade', es: 'Conectividad' },
  主要功能: { en: 'Key Features', tw: '核心功能', vi: 'Tính năng', id: 'Fitur Utama', ms: 'Ciri Utama', pt: 'Recursos', es: 'Funciones' },
  功能: { en: 'Features', tw: '功能', vi: 'Tính năng', id: 'Fitur', ms: 'Ciri', pt: 'Recursos', es: 'Funciones' },
  电池容量: { en: 'Battery', tw: '電池容量', vi: 'Dung lượng pin', id: 'Baterai', ms: 'Bateri', pt: 'Bateria', es: 'Batería' },
  防水等级: { en: 'Water Resistance', tw: '防水等級', vi: 'Chống nước', id: 'Tahan Air', ms: 'Kalis Air', pt: 'Resistência à Água', es: 'Resistencia al Agua' },
  材质: { en: 'Material', tw: '材質', vi: 'Chất liệu', id: 'Bahan', ms: 'Bahan', pt: 'Material', es: 'Material' },
  颜色: { en: 'Color', tw: '顏色', vi: 'Màu sắc', id: 'Warna', ms: 'Warna', pt: 'Cor', es: 'Color' },
  重量: { en: 'Weight', tw: '重量', vi: 'Trọng lượng', id: 'Berat', ms: 'Berat', pt: 'Peso', es: 'Peso' },
  镜头: { en: 'Lens', tw: '鏡頭', vi: 'Ống kính', id: 'Lensa', ms: 'Lensa', pt: 'Lente', es: 'Lente' },
  存储: { en: 'Storage', tw: '儲存支援', vi: 'Lưu trữ', id: 'Penyimpanan', ms: 'Storan', pt: 'Armazenamento', es: 'Almacenamiento' },
  电源接口: { en: 'Power Port', tw: '電源介面', vi: 'Cổng nguồn', id: 'Port Daya', ms: 'Port Kuasa', pt: 'Porta de Energia', es: 'Puerto de Energía' },
  机芯: { en: 'Movement', tw: '機芯', vi: 'Bộ máy', id: 'Mesin', ms: 'Pergerakan', pt: 'Movimento', es: 'Movimiento' },
  芯片: { en: 'Chipset', tw: '晶片', vi: 'Chip xử lý', id: 'Chipset', ms: 'Cip', pt: 'Chipset', es: 'Chipset' },
  像素: { en: 'Pixels', tw: '像素', vi: 'Độ phân giải', id: 'Piksel', ms: 'Piksel', pt: 'Pixels', es: 'Píxeles' },
  夜视: { en: 'Night Vision', tw: '夜視功能', vi: 'Tầm nhìn đêm', id: 'Night Vision', ms: 'Penglihatan Malam', pt: 'Visão Noturna', es: 'Visión Nocturna' },
  视角: { en: 'Viewing Angle', tw: '可視角度', vi: 'Góc nhìn', id: 'Sudut Pandang', ms: 'Sudut Pandangan', pt: 'Ângulo de Visão', es: 'Ángulo de Visión' },
};

function regionLangSlot(region?: string): 'en' | 'tw' | 'vi' | 'id' | 'ms' | 'pt' | 'es' | 'th' {
  const r = (region || 'PH').trim().toUpperCase();
  if (r === 'TW') return 'tw';
  if (r === 'VN') return 'vi';
  if (r === 'ID') return 'id';
  if (r === 'MY') return 'ms';
  if (r === 'BR') return 'pt';
  if (r === 'MX' || r === 'CO' || r === 'CL') return 'es';
  if (r === 'TH') return 'th';
  return 'en';
}

export function humanizeSpecKey(rawKey: string, region?: string): string {
  const trimmed = rawKey.trim();
  if (!trimmed) return 'Spec';
  const normalized = trimmed.toLowerCase().replace(/[\s_-]+/g, '');
  const entry = SPEC_KEY_LABELS[normalized] ?? SPEC_KEY_LABELS[trimmed];
  const slot = regionLangSlot(region);
  if (entry) return entry[slot] || entry.en;

  const market = marketProfile(region);
  if (/[\u4e00-\u9fff]/.test(trimmed)) {
    if (market.allowHan) return trimmed;
    const latinOnly = trimmed.replace(/[\u4e00-\u9fff（）()【】：:·、，,]+/g, ' ').trim();
    return latinOnly || 'Specification';
  }

  // Split camelCase / snake_case / kebab-case into Title Case
  const spaced = trimmed
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return spaced.replace(/\b[a-z]/g, (ch) => ch.toUpperCase());
}

const CJK_VALUE_MAP: [RegExp, string][] = [
  [/太阳能\s*\+?\s*电池/g, 'Solar + Battery'],
  [/太阳能/g, 'Solar'],
  [/无线|Wi-?Fi无线传输/gi, 'Wireless WiFi'],
  [/插电/g, 'Plug-in'],
  [/电池/g, 'Battery'],
  [/双镜头/g, 'Dual Lens'],
  [/三镜头/g, 'Triple Lens'],
  [/全彩夜视/g, 'Full-Color Night Vision'],
  [/红外夜视/g, 'IR Night Vision'],
  [/双向语音|双向对讲/g, 'Two-Way Audio'],
  [/黑色/g, 'Black'],
  [/白色/g, 'White'],
  [/金色/g, 'Gold'],
  [/银色/g, 'Silver'],
  [/玫瑰金/g, 'Rose Gold'],
  [/蓝色/g, 'Blue'],
  [/灰色/g, 'Grey'],
  [/室内/g, 'Indoor'],
  [/室外|户外/g, 'Outdoor'],
  [/支持/g, 'Supported'],
  [/防水/g, 'Water-Resistant'],
];

export function localizeSpecValue(rawValue: string, region?: string): string {
  const trimmed = rawValue.trim();
  if (!trimmed) return '';
  const market = marketProfile(region);
  if (market.allowHan || !/[\u4e00-\u9fff]/.test(trimmed)) return trimmed;
  let out = trimmed;
  for (const [pattern, replacement] of CJK_VALUE_MAP) {
    out = out.replace(pattern, replacement);
  }
  if (/[\u4e00-\u9fff]/.test(out)) {
    const cleaned = out.replace(/[\u4e00-\u9fff（）()【】·、，,]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (cleaned) return cleaned;
  }
  return out.replace(/\s+/g, ' ').trim();
}

export function localizedModelTitle(
  name: string,
  category: string,
  region: string | undefined,
  index: number,
  total: number,
): string {
  const market = marketProfile(region);
  const trimmed = name.trim();
  if (market.allowHan) return trimmed || market.headings.standardModel;
  if (!/[\u4e00-\u9fff]/.test(trimmed) && trimmed) return trimmed;
  // Extract meaningful alphanumeric model identifier if mixed (e.g. "SC28三镜头WiFi" -> "SC28 WiFi")
  const tokens = trimmed
    .replace(/[\u4e00-\u9fff（）()【】·、，,_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (/[A-Za-z0-9]{2,}/.test(tokens)) return tokens;
  if (total > 1) return `${market.headings.optionPrefix} ${index + 1}`;
  const dna = categoryVisualDna(category, trimmed);
  if (market.region === 'PH' || market.region === 'SG') {
    return dna.englishCategory !== 'Product' ? dna.englishCategory : market.headings.standardModel;
  }
  return market.headings.standardModel;
}
