import { inferBusinessLine } from './cockpit-catalog';
import type { Product } from './cockpit-commerce-types';

export type TitleRules = { prefix: string; requestedStart: string; mustInclude: string[]; variants: string[] };
const unique = (words: string[]) => [...new Set(words.filter(Boolean))];
const unquote = (s: string) => s.trim().replace(/^[“"'‘「『]+|[”"'’」』]+$/gu, '').trim();
const units = /(?<![A-Za-z0-9])(?:\d+(?:\.\d+)?\s*(?:MP|[KP])|Wi[- ]?Fi|4G|5G)(?![A-Za-z0-9])/gi;

// Prefer the option the operator sells to the customer. The parameter table can list every
// resolution supported by one sensor and is only a fallback for an unnamed variant.
function variantLabels(hosts: Product[]) {
  if (hosts.length < 2) return [];
  const names = hosts.map(p => p.optionName?.trim() || p.name.trim());
  const tokens = names.map(n => n.match(units)?.map(u => u.replace(/\s/g, '').toUpperCase()) || []);
  const differing = tokens.map(words => words.filter(word => !tokens.every(other => other.includes(word))).join(' '));
  if (differing.every(Boolean) && new Set(differing).size === new Set(names).size) return unique(differing);
  const params = hosts.map(h => h.params.resolution?.trim() || h.params['分辨率']?.trim() || '');
  if (params.every(Boolean) && new Set(params).size === hosts.length) return unique(params);
  const pieces = names.map(n => n.split(/[\s（）()]+/u).filter(Boolean));
  const labels = unique(pieces.map((words, i) => words.filter(w => !pieces.every(other => other.includes(w))).join(' ') || names[i]));
  return hosts.some(p => inferBusinessLine(p) === '收纳家居') || labels.length > 4 || labels.join(' ').length > 40 ||
    labels.some(label => /[\u3400-\u9fff]/.test(label)) ? [] : labels;
}

export function titleRules(hosts: Product[], prefix: string, request: string): TitleRules {
  const starts = request.match(/(?:以|用)\s*([^，,。；;、\n]{1,100}?)\s*(?:开头|起头|作为开头)/iu)
    || request.match(/(?:开头(?:词)?\s*(?:用|写|是|为|[:：])|(?:start|begin)s?\s+with)\s*(.+?)(?=[，。；、,;\n]|\s+and\s+(?:include|mention|contain)|$)/iu);
  const mustInclude: string[] = [];
  const clauses = request.split(/[，。,；;\n]|、(?=\s*(?:写|包含|必须|加上|以|用))|\s+and\s+(?=include|mention|contain)/iu);
  for (const clause of clauses) {
    const required = clause.trim().match(/^(?:(?:标题(?:中|里)?|请|要|需|必须|一定|还要|并|且|同时|务必|关键词|关键字|must|please)\s*)*(?:包含|包括|含有|保留|出现|加上|加入|写上|写明|写入|写|带上|include|contain|mention)\s*[:：]?\s*(.+)$/iu);
    if (required) mustInclude.push(...required[1].replace(/^(?:关键词|词语)\s*[:：]?\s*/u, '').split(/、|\s+and\s+|和|以及/iu).map(unquote));
  }
  return {prefix, requestedStart: unquote(starts?.[1] || ''), mustInclude: unique(mustInclude), variants: variantLabels(hosts)};
}

export function removeTitlePrefix(value: string, prefix: string) {
  const s = value.trim();
  if (!prefix || s.slice(0, prefix.length).toLowerCase() !== prefix.toLowerCase() ||
      (s.length > prefix.length && /[\p{L}\p{N}]/u.test(s[prefix.length]))) return s;
  return s.slice(prefix.length).trimStart();
}

export function withTitlePrefix(body: string, prefix: string) {
  return body.trim() ? [prefix, removeTitlePrefix(body, prefix)].filter(Boolean).join(' ') : '';
}

const normalize = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s*\/\s*/g, '/').replace(/\s+/g, ' ').trim();
function contains(title: string, term: string) {
  const escaped = normalize(term).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp('(?<![a-z0-9])' + escaped + '(?![a-z0-9])', 'u').test(normalize(title));
}

export function unmetTitle(text: string, rules: TitleRules) {
  const reasons: string[] = [];
  const n = Array.from(text).length;
  if (n < 20 || n > 100) reasons.push('标题须为 20 至 100 个字符');
  if (rules.requestedStart && (!text.startsWith(rules.requestedStart) || /[\p{L}\p{N}]/u.test(text.charAt(rules.requestedStart.length))))
    reasons.push('开头须为 ' + rules.requestedStart);
  for (const term of unique([...rules.variants, ...rules.mustInclude]))
    if (!contains(text, term)) reasons.push('缺少 ' + term);
  return reasons;
}
