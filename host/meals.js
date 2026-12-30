/**
 * Per-person meal memory (饮食记忆).
 *
 * Data lives under <dataDir>/<personId>/meals:
 *   meals.json          profile, retention, meals, weekly snapshots
 *   photos/<mealId>.*   optional meal photos (deleted at expiry)
 *   drafts/<draftId>.*  one-day photo/draft staging before explicit save
 *
 * Analysis is always two-step: `analyze` creates a draft and never writes to
 * the meal timeline; only `save` commits an edited draft. Photo bytes never
 * leave the local machine except for the configured model request.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { localDate, localTimestamp, isDateText, ageFrom } from './store.js';
import { compareIndicators } from './health-insights.js';

export const MEAL_TYPES = ['breakfast', 'lunch', 'dinner', 'snack', 'other'];
export const MEAL_TYPE_LABEL = { breakfast: '早餐', lunch: '午餐', dinner: '晚餐', snack: '加餐', other: '其他' };
export const RETENTION_OPTIONS = {
  detailDays: [0, 30, 90, 365],
  photoDays: [0, 30, 90, 365],
  weeklyWeeks: [4, 12, 26, 52],
};
export const DEFAULT_RETENTION = { detailDays: 90, photoDays: 30, weeklyWeeks: 12 };
const MEAL_ID_PATTERN = /^m_[0-9a-f]{12}$/;
const DRAFT_ID_PATTERN = /^d_[0-9a-f]{12}$/;
const PHOTO_TYPES = new Map([['image/jpeg', 'jpg'], ['image/png', 'png'], ['image/webp', 'webp']]);
const MAX_PHOTO_BYTES = 8 * 1024 * 1024;

function fail(message, statusCode = 400) {
  return Object.assign(new Error(message), { statusCode });
}

function shortId(prefix) {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

function addDays(dateText, days) {
  const date = new Date(`${dateText}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return dateText;
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function todayText(today) {
  return isDateText(today) ? today : localDate();
}

function startOfWeek(dateText) {
  const date = new Date(`${dateText}T00:00:00Z`);
  const day = date.getUTCDay();
  date.setUTCDate(date.getUTCDate() - ((day + 6) % 7));
  return date.toISOString().slice(0, 10);
}

function flat(value, max) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length <= max ? text : text.slice(0, max);
}

export function normalizeItem(raw) {
  if (raw === null || typeof raw !== 'object') return undefined;
  const name = flat(raw.name ?? raw.foodName ?? '', 80);
  if (!name) return undefined;
  const number = (value, fallback, max) => {
    const numeric = typeof value === 'number' ? value : Number(String(value ?? '').replace(/[^0-9.\-]/g, ''));
    return Number.isFinite(numeric) && numeric >= 0 ? Math.min(max, numeric) : fallback;
  };
  let kcalMin = number(raw.kcalMin ?? raw.caloriesMin ?? raw.kcal ?? raw.calories, 0, 20000);
  let kcalMax = number(raw.kcalMax ?? raw.caloriesMax ?? raw.kcal ?? raw.calories, kcalMin, 20000);
  if (kcalMax < kcalMin) {
    const swap = kcalMin;
    kcalMin = kcalMax;
    kcalMax = swap;
  }
  return {
    name,
    portion: flat(raw.portion ?? raw.amount ?? raw.quantity ?? '', 40),
    ingredients: stringList(raw.ingredients, 10, 40),
    kcalMin: Math.round(kcalMin),
    kcalMax: Math.round(kcalMax),
    protein: round1(number(raw.protein, 0, 2000)),
    carbs: round1(number(raw.carbs ?? raw.carbohydrate, 0, 4000)),
    fat: round1(number(raw.fat, 0, 2000)),
    fiber: round1(number(raw.fiber, 0, 500)),
    sodium: Math.round(number(raw.sodium, 0, 200000)),
    sugar: round1(number(raw.sugar, 0, 2000)),
  };
}

function round1(value) {
  return Math.round((Number.isFinite(value) ? value : 0) * 10) / 10;
}

function stringList(value, maxItems, maxLen) {
  const source = Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[,，;；\n]/) : [];
  const out = [];
  for (const entry of source) {
    if (entry === null || entry === undefined) continue;
    const text = flat(entry, maxLen);
    if (text && !out.includes(text)) out.push(text);
    if (out.length >= maxItems) break;
  }
  return out;
}

export function normalizeItems(value) {
  const list = Array.isArray(value) ? value : [];
  const out = [];
  for (const raw of list) {
    const item = normalizeItem(raw);
    if (item) out.push(item);
    if (out.length >= 30) break;
  }
  return out;
}

export function totalsOf(items) {
  const totals = { kcalMin: 0, kcalMax: 0, protein: 0, carbs: 0, fat: 0, fiber: 0, sodium: 0, sugar: 0 };
  for (const item of items) {
    totals.kcalMin += item.kcalMin;
    totals.kcalMax += item.kcalMax;
    totals.protein += item.protein;
    totals.carbs += item.carbs;
    totals.fat += item.fat;
    totals.fiber += item.fiber;
    totals.sodium += item.sodium;
    totals.sugar += item.sugar;
  }
  return {
    kcalMin: Math.round(totals.kcalMin),
    kcalMax: Math.round(totals.kcalMax),
    protein: round1(totals.protein),
    carbs: round1(totals.carbs),
    fat: round1(totals.fat),
    fiber: round1(totals.fiber),
    sodium: Math.round(totals.sodium),
    sugar: round1(totals.sugar),
  };
}

function emptyProfile() {
  return { allergies: [], restrictions: [], goals: [], conditions: [], notes: '', updatedAt: '' };
}

export function sanitizeProfile(input, current = emptyProfile()) {
  const source = input !== null && typeof input === 'object' ? input : {};
  const updatedAt = localTimestamp();
  return {
    allergies: source.allergies !== undefined ? stringList(source.allergies, 20, 40) : stringList(current.allergies, 20, 40),
    restrictions: source.restrictions !== undefined ? stringList(source.restrictions, 20, 60) : stringList(current.restrictions, 20, 60),
    goals: source.goals !== undefined ? stringList(source.goals, 20, 60) : stringList(current.goals, 20, 60),
    conditions: source.conditions !== undefined ? stringList(source.conditions, 20, 60) : stringList(current.conditions, 20, 60),
    notes: source.notes !== undefined ? flat(source.notes, 1000) : flat(current.notes, 1000),
    updatedAt,
  };
}

export function sanitizeRetention(input, current = DEFAULT_RETENTION) {
  const source = input !== null && typeof input === 'object' ? input : {};
  const pick = (key) => {
    const value = Number(source[key]);
    return RETENTION_OPTIONS[key].includes(value) ? value : current[key];
  };
  return { detailDays: pick('detailDays'), photoDays: pick('photoDays'), weeklyWeeks: pick('weeklyWeeks') };
}

export function defaultProfile() {
  return emptyProfile();
}

export function retentionLabel(days) {
  return days === 0 ? '永久' : `${days} 天`;
}

export function guessMealType(date = new Date()) {
  const hour = date.getHours();
  if (hour < 10) return 'breakfast';
  if (hour < 15) return 'lunch';
  if (hour < 21) return 'dinner';
  return 'snack';
}

export function normalizeMealType(value, fallback = 'other') {
  const text = String(value ?? '').trim();
  if (MEAL_TYPES.includes(text)) return text;
  const alias = { 早餐: 'breakfast', 午餐: 'lunch', 晚餐: 'dinner', 加餐: 'snack', 上午: 'breakfast', 中午: 'lunch', 晚上: 'dinner', 其他: 'other' };
  return alias[text] ?? fallback;
}

export function normalizeConfidence(value) {
  const text = String(value ?? '').trim().toLowerCase();
  if (['high', 'medium', 'low'].includes(text)) return text;
  const alias = { 高: 'high', 中: 'medium', 低: 'low' };
  return alias[text] ?? 'medium';
}

const ALLERGY_ALIASES = {
  花生: ['花生', 'peanut', '花生酱', '花生油'],
  坚果: ['坚果', '核桃', '腰果', '杏仁', '榛子', '开心果', '花生', 'peanut', 'nut'],
  牛奶: ['牛奶', '鲜奶', '奶', '黄油', '奶酪', '芝士', '酸奶', '乳制品', '乳清', 'milk', 'cheese', 'yogurt', 'butter', 'cream'],
  乳制品: ['牛奶', '鲜奶', '奶', '黄油', '奶酪', '芝士', '酸奶', '乳制品', '乳清', 'milk', 'cheese', 'yogurt', 'butter', 'cream'],
  鸡蛋: ['鸡蛋', '蛋', '蛋清', '蛋黄', '蛋液', 'egg', 'omelet'],
  蛋: ['鸡蛋', '蛋', '蛋清', '蛋黄', '蛋液', 'egg', 'omelet'],
  海鲜: ['海鲜', '虾', '蟹', '贝', '鱼', '鱿鱼', '章鱼', '海参', 'shrimp', 'crab', 'shellfish', 'fish'],
  虾: ['虾', '虾仁', '明虾', '基围虾', 'shrimp', 'prawn'],
  鱼: ['鱼', '三文鱼', '金枪鱼', '鳕鱼', 'fish', 'salmon', 'tuna'],
  小麦: ['小麦', '面粉', '面条', '面包', '馒头', '饺子', '包子', '饼', '麸质', 'wheat', 'gluten'],
  麸质: ['小麦', '面粉', '面条', '面包', '馒头', '饺子', '包子', '饼', '麸质', 'wheat', 'gluten'],
  大豆: ['大豆', '黄豆', '豆腐', '豆浆', '豆制品', '毛豆', 'soy'],
  芝麻: ['芝麻', '芝麻酱', '香油', 'sesame'],
  芒果: ['芒果', 'mango'],
  酒精: ['酒精', '啤酒', '红酒', '白酒', '料酒', 'wine', 'beer', 'alcohol'],
};

/** Deterministic allergy screening over item names and ingredients. */
export function allergyHits(items, allergies) {
  const list = stringList(allergies, 20, 40);
  const hits = [];
  const seen = new Set();
  for (const allergy of list) {
    const aliases = ALLERGY_ALIASES[allergy] ?? [allergy];
    for (const item of Array.isArray(items) ? items : []) {
      const text = `${item.name ?? ''} ${(item.ingredients ?? []).join(' ')}`.toLowerCase();
      const matched = aliases.find((alias) => text.includes(String(alias).toLowerCase()));
      if (!matched) continue;
      const key = `${allergy}|${item.name}`;
      if (seen.has(key)) continue;
      seen.add(key);
      hits.push({ allergy, item: item.name, matched });
    }
  }
  return hits;
}

function sanitizeQuestions(list, maxItems = 5, maxLen = 200) {
  return stringList(list, maxItems, maxLen);
}

function publicPhoto(photo) {
  if (!photo || typeof photo !== 'object') return null;
  return { fileName: photo.fileName ?? '', mime: photo.mime ?? 'image/jpeg', bytes: photo.bytes ?? 0, uploadedDate: photo.uploadedDate ?? '' };
}

export function mealPhotoUrl(personId, mealId) {
  return `/health-manager/api/meal/photo/${encodeURIComponent(personId)}/${encodeURIComponent(mealId)}`;
}

function publicMeal(personId, meal) {
  return {
    id: meal.id,
    date: meal.date,
    mealType: meal.mealType,
    mealTypeLabel: MEAL_TYPE_LABEL[meal.mealType] ?? meal.mealType,
    note: meal.note ?? '',
    items: meal.items ?? [],
    totals: meal.totals ?? totalsOf(meal.items ?? []),
    confidence: meal.confidence ?? 'medium',
    uncertainties: meal.uncertainties ?? [],
    questions: meal.questions ?? [],
    photo: publicPhoto(meal.photo),
    photoUrl: meal.photo ? mealPhotoUrl(personId, meal.id) : null,
    photoExpired: Boolean(meal.photoExpired),
    advice: meal.advice ?? null,
    corrected: Boolean(meal.corrected),
    createdAt: meal.createdAt,
    updatedAt: meal.updatedAt,
  };
}

function publicDraft(draft) {
  return {
    draftId: draft.id,
    date: draft.date,
    mealType: draft.mealType,
    mealTypeLabel: MEAL_TYPE_LABEL[draft.mealType] ?? draft.mealType,
    note: draft.note ?? '',
    items: draft.items ?? [],
    totals: draft.totals ?? totalsOf(draft.items ?? []),
    confidence: draft.confidence ?? 'medium',
    uncertainties: draft.uncertainties ?? [],
    questions: draft.questions ?? [],
    photo: draft.photo ? { fileName: draft.photo.fileName ?? '', mime: draft.photo.mime ?? 'image/jpeg', bytes: draft.photo.bytes ?? 0 } : null,
    createdAt: draft.createdAt,
  };
}

function topItems(meals) {
  const counts = new Map();
  for (const meal of meals) {
    for (const item of meal.items ?? []) {
      const name = flat(item.name, 60);
      if (!name) continue;
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 6)
    .map(([name, count]) => ({ name, count }));
}

/** Summarize a list of meals in [from, to] inclusive. */
export function summarizeMeals(meals, { from, to, days } = {}) {
  const list = (Array.isArray(meals) ? meals : [])
    .filter((meal) => meal && (!from || meal.date >= from) && (!to || meal.date <= to))
    .slice()
    .sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? '')));
  const dayMap = new Map();
  const typeCounts = Object.fromEntries(MEAL_TYPES.map((type) => [type, 0]));
  const totals = { kcalMin: 0, kcalMax: 0, protein: 0, carbs: 0, fat: 0, fiber: 0, sodium: 0, sugar: 0 };
  for (const meal of list) {
    typeCounts[meal.mealType] = (typeCounts[meal.mealType] ?? 0) + 1;
    const sum = meal.totals ?? totalsOf(meal.items ?? []);
    for (const key of Object.keys(totals)) totals[key] += Number(sum[key]) || 0;
    const current = dayMap.get(meal.date) ?? { kcalMid: 0, protein: 0, carbs: 0, fat: 0, fiber: 0, sodium: 0, sugar: 0 };
    current.kcalMid += (Number(sum.kcalMin) + Number(sum.kcalMax)) / 2;
    current.protein += Number(sum.protein) || 0;
    current.carbs += Number(sum.carbs) || 0;
    current.fat += Number(sum.fat) || 0;
    current.fiber += Number(sum.fiber) || 0;
    current.sodium += Number(sum.sodium) || 0;
    current.sugar += Number(sum.sugar) || 0;
    dayMap.set(meal.date, current);
  }
  const recordedDays = dayMap.size;
  const dayAverage = (key) => (recordedDays > 0 ? [...dayMap.values()].reduce((acc, entry) => acc + entry[key], 0) / recordedDays : 0);
  const mealCount = list.length;
  const avg = (key) => (mealCount > 0 ? totals[key] / mealCount : 0);
  const round = (value, digits = 0) => {
    const factor = 10 ** digits;
    return Math.round((Number.isFinite(value) ? value : 0) * factor) / factor;
  };
  const highSodiumCount = list.filter((meal) => Number((meal.totals ?? totalsOf(meal.items ?? [])).sodium) >= 2000).length;
  const highSugarCount = list.filter((meal) => Number((meal.totals ?? totalsOf(meal.items ?? [])).sugar) >= 25).length;
  const lowConfidenceCount = list.filter((meal) => meal.confidence === 'low').length;
  const confidenceCounts = { high: 0, medium: 0, low: 0 };
  for (const meal of list) {
    const key = meal.confidence === 'high' || meal.confidence === 'low' ? meal.confidence : 'medium';
    confidenceCounts[key] += 1;
  }
  return {
    ...(from || to ? { range: { from: from ?? '', to: to ?? '', days: days ?? (from && to ? daysBetween(from, to) + 1 : undefined) } } : {}),
    mealCount,
    recordedDays,
    avgKcalPerDay: round(dayAverage('kcalMid')),
    avgKcalPerMeal: round((avg('kcalMin') + avg('kcalMax')) / 2),
    totals: {
      kcalMin: round(totals.kcalMin),
      kcalMax: round(totals.kcalMax),
      protein: round(totals.protein, 1),
      carbs: round(totals.carbs, 1),
      fat: round(totals.fat, 1),
      fiber: round(totals.fiber, 1),
      sodium: round(totals.sodium),
      sugar: round(totals.sugar, 1),
    },
    averages: {
      perDay: {
        kcal: round(dayAverage('kcalMid')),
        protein: round(dayAverage('protein'), 1),
        carbs: round(dayAverage('carbs'), 1),
        fat: round(dayAverage('fat'), 1),
        fiber: round(dayAverage('fiber'), 1),
        sodium: round(dayAverage('sodium')),
        sugar: round(dayAverage('sugar'), 1),
      },
      perMeal: {
        kcalMin: round(avg('kcalMin')),
        kcalMax: round(avg('kcalMax')),
        protein: round(avg('protein'), 1),
        carbs: round(avg('carbs'), 1),
        fat: round(avg('fat'), 1),
        fiber: round(avg('fiber'), 1),
        sodium: round(avg('sodium')),
        sugar: round(avg('sugar'), 1),
      },
    },
    mealTypeCounts: typeCounts,
    topItems: topItems(list),
    highSodiumCount,
    highSugarCount,
    lowConfidenceCount,
    confidenceCounts,
  };
}

function daysBetween(start, end) {
  const left = new Date(`${start}T00:00:00Z`).getTime();
  const right = new Date(`${end}T00:00:00Z`).getTime();
  if (!Number.isFinite(left) || !Number.isFinite(right)) return 0;
  return Math.max(0, Math.round((right - left) / 86400000));
}

/** Build an optional prompt section describing recent meals for general health advice. */
export function mealPromptContext(profile, week, today) {
  if (!week || week.mealCount === 0) return '';
  const lines = [];
  lines.push(`【最近7天饮食概况（截至 ${today}，仅作生活方式参考，不是诊断）】`);
  lines.push(`已记录 ${week.mealCount} 餐 / ${week.recordedDays} 天；按记录日平均估算热量约 ${week.avgKcalPerDay} kcal/天，平均蛋白质约 ${week.averages.perDay.protein} g/天，平均脂肪约 ${week.averages.perDay.fat} g/天，平均钠约 ${week.averages.perDay.sodium} mg/天。`);
  if (week.highSodiumCount > 0 || week.highSugarCount > 0) {
    lines.push(`其中估算高钠餐次（钠>=2000mg）${week.highSodiumCount} 次，高糖餐次（糖>=25g）${week.highSugarCount} 次。`);
  }
  if (week.topItems.length > 0) lines.push(`出现较多的食物：${week.topItems.map((item) => `${item.name}×${item.count}`).join('、')}。`);
  const profileBits = [];
  if (profile?.allergies?.length) profileBits.push(`过敏：${profile.allergies.join('、')}`);
  if (profile?.restrictions?.length) profileBits.push(`饮食限制：${profile.restrictions.join('、')}`);
  if (profile?.goals?.length) profileBits.push(`目标：${profile.goals.join('、')}`);
  if (profile?.conditions?.length) profileBits.push(`健康状况：${profile.conditions.join('、')}`);
  if (profileBits.length > 0) lines.push(`饮食档案：${profileBits.join('；')}。`);
  lines.push('照片与食物份量为估算，数据可能不完整；请勿据此作诊断或用药调整。');
  return lines.join('\n');
}

export function mealVisitText(summary) {
  if (!summary || typeof summary !== 'object') return '';
  const days = summary.range?.days ?? 30;
  if (!summary.mealCount) return `近${days}天暂无饮食记录。`;
  const lines = [
    `近${days}天已记录 ${summary.mealCount} 餐（${summary.recordedDays} 天），按记录日平均估算热量约 ${summary.avgKcalPerDay} kcal/天，平均蛋白质约 ${summary.averages.perDay.protein} g/天、脂肪约 ${summary.averages.perDay.fat} g/天、钠约 ${summary.averages.perDay.sodium} mg/天。`,
    `估算高钠餐次 ${summary.highSodiumCount} 次，高糖餐次 ${summary.highSugarCount} 次；常见食物：${summary.topItems.slice(0, 5).map((item) => `${item.name}×${item.count}`).join('、') || '暂无'}。`,
  ];
  return lines.join(' ');
}

/** Compact health context used by one-meal advice (abnormal indicators, meds, risks). */
export function buildMealHealthContext({ person, records = [], advice, memoryEvents = [], inference = {} } = {}) {
  const lines = [];
  const age = ageFrom(person?.birthDate);
  const sex = person?.sex === 'female' ? '女' : person?.sex === 'male' ? '男' : '未提供';
  const basic = [`性别：${sex}`];
  if (age !== undefined) basic.push(`年龄：${age} 岁`);
  if (Number.isFinite(Number(person?.heightCm))) basic.push(`身高：${person.heightCm} cm`);
  lines.push(`【成员健康背景】${basic.join('；')}`);
  const comparison = compareIndicators(Array.isArray(records) ? records : []);
  const abnormal = (comparison.items ?? [])
    .filter((item) => item.abnormal || ['high', 'low', 'abnormal'].includes(item.latest?.status))
    .slice(0, 10);
  if (abnormal.length > 0) {
    lines.push(`【当前异常或偏离参考范围的指标】${abnormal.map((item) => {
      const latest = item.latest ?? {};
      const value = latest.value !== undefined ? `${latest.value}${item.unit ? ` ${item.unit}` : ''}` : '未知';
      return `${item.name} ${value}（${latest.status === 'high' ? '偏高' : latest.status === 'low' ? '偏低' : '异常'}${latest.date ? `，${latest.date}` : ''}）`;
    }).join('；')}`);
  }
  if (typeof advice?.summary === 'string' && advice.summary.trim()) {
    lines.push(`【最近一次健康建议摘要】${flat(advice.summary, 300)}`);
  }
  const meds = (Array.isArray(memoryEvents) ? memoryEvents : [])
    .filter((event) => event && event.category === 'medication')
    .slice()
    .sort((a, b) => String(b.date ?? '').localeCompare(String(a.date ?? '')))
    .slice(0, 6);
  if (meds.length > 0) lines.push(`【长期记忆中的用药】${meds.map((event) => flat(event.text, 120)).join('；')}`);
  const alerts = Array.isArray(inference?.alerts) ? inference.alerts.slice(0, 4) : [];
  if (alerts.length > 0) {
    lines.push(`【已记录的提醒】${alerts.map((alert) => flat(typeof alert === 'string' ? alert : alert?.text ?? alert?.summary ?? alert?.title ?? '', 140)).filter(Boolean).join('；')}`);
  }
  const hypotheses = (Array.isArray(inference?.hypotheses) ? inference.hypotheses : [])
    .filter((item) => item && typeof item === 'object' && !['ruled-out', 'dismissed', 'resolved'].includes(item.status))
    .slice(0, 4);
  if (hypotheses.length > 0) {
    lines.push(`【需关注的方向】${hypotheses.map((item) => `${flat(item.label ?? item.title ?? '', 60)}${item.summary ? `：${flat(item.summary, 100)}` : ''}`).join('；')}`);
  }
  return lines.join('\n');
}

export class HealthMeals {
  /**
   * @param {object} options
   * @param {import('./store.js').HealthStore} options.store
   * @param {import('./llm.js').HealthAdvisor} options.advisor
   * @param {() => object} [options.config]
   * @param {(personId: string) => Promise<string>} [options.healthContext]
   */
  constructor({ store, advisor, config, healthContext }) {
    this.store = store;
    this.advisor = advisor;
    this.config = typeof config === 'function' ? config : () => ({});
    this.healthContext = typeof healthContext === 'function' ? healthContext : undefined;
    this.locks = new Map();
  }

  async withLock(personId, task) {
    const previous = this.locks.get(personId) ?? Promise.resolve();
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const tail = previous.then(() => gate);
    this.locks.set(personId, tail);
    await previous.catch(() => {});
    try {
      return await task();
    } finally {
      release();
      if (this.locks.get(personId) === tail) this.locks.delete(personId);
    }
  }

  async requirePerson(personId) {
    if (typeof personId !== 'string' || personId.length === 0) throw fail('缺少成员 ID', 400);
    const person = await this.store.getPerson(personId);
    if (person === undefined) throw fail('成员不存在', 404);
    return person;
  }

  dirs(personId) {
    const base = path.join(this.store.personDir(personId), 'meals');
    return {
      base,
      photos: path.join(base, 'photos'),
      drafts: path.join(base, 'drafts'),
      file: path.join(base, 'meals.json'),
    };
  }

  ensureDirs(personId) {
    const dirs = this.dirs(personId);
    fs.mkdirSync(dirs.photos, { recursive: true });
    fs.mkdirSync(dirs.drafts, { recursive: true });
    return dirs;
  }

  configuredRetention() {
    const settings = this.config() ?? {};
    return sanitizeRetention({
      detailDays: settings.mealDetailRetentionDays,
      photoDays: settings.mealPhotoRetentionDays,
      weeklyWeeks: settings.mealWeeklyRetentionWeeks,
    }, DEFAULT_RETENTION);
  }

  readStateSync(personId) {
    const dirs = this.ensureDirs(personId);
    let data;
    try {
      data = JSON.parse(fs.readFileSync(dirs.file, 'utf8'));
    } catch {
      data = undefined;
    }
    const defaults = sanitizeRetention({}, this.configuredRetention());
    const profile = sanitizeProfile(data?.profile ?? {}, emptyProfile());
    profile.updatedAt = typeof data?.profile?.updatedAt === 'string' ? data.profile.updatedAt : '';
    const state = {
      version: 1,
      profile,
      retention: sanitizeRetention(data?.retention ?? {}, defaults),
      meals: Array.isArray(data?.meals) ? data.meals.filter((meal) => meal && typeof meal === 'object' && typeof meal.id === 'string') : [],
      weeks: Array.isArray(data?.weeks) ? data.weeks.filter((week) => week && typeof week === 'object' && isDateText(week.weekStart)) : [],
      updatedAt: data?.updatedAt ?? '',
    };
    return state;
  }

  writeStateSync(personId, state) {
    const dirs = this.ensureDirs(personId);
    state.updatedAt = localTimestamp();
    const temp = `${dirs.file}.${process.pid}.tmp`;
    fs.writeFileSync(temp, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
    fs.renameSync(temp, dirs.file);
    return state;
  }

  removeFileQuiet(file) {
    try { fs.rmSync(file, { force: true }); } catch {}
  }

  refreshWeeks(state, today) {
    const byWeek = new Map();
    for (const meal of state.meals) {
      const weekStart = startOfWeek(meal.date);
      const list = byWeek.get(weekStart) ?? [];
      list.push(meal);
      byWeek.set(weekStart, list);
    }
    const existing = new Map(state.weeks.map((week) => [week.weekStart, week]));
    for (const [weekStart, meals] of byWeek.entries()) {
      const prev = existing.get(weekStart);
      const computed = summarizeMeals(meals, { from: weekStart, to: addDays(weekStart, 6), days: 7 });
      if (prev && Number(prev.mealCount) > computed.mealCount) {
        // Details may already have expired for that week; keep the fuller snapshot.
        continue;
      }
      existing.set(weekStart, {
        weekStart,
        weekEnd: addDays(weekStart, 6),
        ...computed,
        review: prev?.review ?? null,
        updatedAt: localTimestamp(),
      });
    }
    const currentWeekStart = startOfWeek(today);
    const weeks = state.retention.weeklyWeeks > 0
      ? [...existing.values()]
        .filter((week) => week.weekStart >= addDays(currentWeekStart, -(state.retention.weeklyWeeks - 1) * 7))
        .sort((a, b) => a.weekStart.localeCompare(b.weekStart))
      : [...existing.values()].sort((a, b) => a.weekStart.localeCompare(b.weekStart));
    state.weeks = weeks;
  }

  pruneState(personId, state, today) {
    const { photos, drafts } = this.ensureDirs(personId);
    const retention = state.retention;
    // Photo expiry: remove bytes, keep structured analysis.
    for (const meal of state.meals) {
      if (!meal.photo) continue;
      const uploadedDate = meal.photo.uploadedDate ?? (typeof meal.createdAt === 'string' ? meal.createdAt.slice(0, 10) : '');
      const expired = retention.photoDays > 0 && uploadedDate && uploadedDate < addDays(today, -retention.photoDays);
      if (!expired) continue;
      if (meal.photo.storedName) this.removeFileQuiet(path.join(photos, path.basename(meal.photo.storedName)));
      meal.photo = null;
      meal.photoExpired = true;
      meal.updatedAt = localTimestamp();
    }
    // Detail retention: remove expired meal records (photos are removed too).
    if (retention.detailDays > 0) {
      const cutoff = addDays(today, -(retention.detailDays - 1));
      const kept = [];
      for (const meal of state.meals) {
        if (typeof meal.date === 'string' && meal.date < cutoff) {
          if (meal.photo?.storedName) this.removeFileQuiet(path.join(photos, path.basename(meal.photo.storedName)));
          continue;
        }
        kept.push(meal);
      }
      state.meals = kept;
    }
    // Orphaned photo files cleanup.
    try {
      const referenced = new Set(state.meals.filter((meal) => meal.photo?.storedName).map((meal) => path.basename(meal.photo.storedName)));
      for (const name of fs.readdirSync(photos)) {
        if (!referenced.has(name)) this.removeFileQuiet(path.join(photos, name));
      }
    } catch {}
    // Drafts are staging only and expire after one day.
    try {
      const cutoff = addDays(today, -1);
      for (const name of fs.readdirSync(drafts)) {
        const file = path.join(drafts, name);
        const jsonName = name.endsWith('.json') ? name : `${name}.json`;
        try {
          const draft = JSON.parse(fs.readFileSync(path.join(drafts, jsonName), 'utf8'));
          const created = typeof draft.createdDate === 'string' ? draft.createdDate : typeof draft.createdAt === 'string' ? draft.createdAt.slice(0, 10) : '';
          if (created && created < cutoff) {
            if (draft.photo && typeof draft.photo.storedName === 'string') this.removeFileQuiet(path.join(drafts, path.basename(draft.photo.storedName)));
            this.removeFileQuiet(path.join(drafts, jsonName));
          }
        } catch {
          // Orphan draft photo / draft json: remove when old by mtime.
          try {
            const stats = fs.statSync(file);
            if (stats.mtimeMs < Date.now() - 24 * 3600 * 1000) this.removeFileQuiet(file);
          } catch {}
        }
      }
    } catch {}
  }

  /** Return the public panel state with expiry applied. */
  async state(personId, { today } = {}) {
    return await this.withLock(personId, async () => {
      await this.requirePerson(personId);
      const day = todayText(today);
      const state = this.readStateSync(personId);
      this.refreshWeeks(state, day);
      this.pruneState(personId, state, day);
      this.writeStateSync(personId, state);
      return this.publicState(personId, state, day);
    });
  }

  publicState(personId, state, day) {
    const meals = state.meals
      .slice()
      .sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')))
      .map((meal) => publicMeal(personId, meal));
    const summarize = (days) => {
      const from = addDays(day, -(days - 1));
      return summarizeMeals(state.meals, { from, to: day, days });
    };
    return {
      profile: state.profile,
      retention: state.retention,
      retentionOptions: RETENTION_OPTIONS,
      today: day,
      meals,
      summaries: { 7: summarize(7), 30: summarize(30), 90: summarize(90) },
      weekly: state.weeks.slice().sort((a, b) => a.weekStart.localeCompare(b.weekStart)),
      currentWeekStart: startOfWeek(day),
      mealTypes: MEAL_TYPES.map((key) => ({ key, label: MEAL_TYPE_LABEL[key] })),
    };
  }

  /** Save/update the meal profile and retention policy. */
  async updateProfile(personId, input = {}) {
    return await this.withLock(personId, async () => {
      await this.requirePerson(personId);
      const today = todayText(input.today);
      const state = this.readStateSync(personId);
      if (input.profile !== undefined) state.profile = sanitizeProfile(input.profile, state.profile);
      if (input.retention !== undefined) state.retention = sanitizeRetention(input.retention, state.retention);
      this.refreshWeeks(state, today);
      this.pruneState(personId, state, today);
      this.writeStateSync(personId, state);
      return this.publicState(personId, state, today);
    });
  }

  normalizedDraftPayload(raw) {
    const items = normalizeItems(raw?.items);
    if (items.length === 0) throw fail('未能从照片识别出食物，请重试或手动补录', 422);
    return {
      items,
      totals: totalsOf(items),
      confidence: normalizeConfidence(raw?.confidence),
      uncertainties: sanitizeQuestions(raw?.uncertainties, 6, 200),
      questions: sanitizeQuestions(raw?.questions, 4, 200),
      mealType: normalizeMealType(raw?.mealType, 'other'),
      note: flat(raw?.note ?? '', 500),
    };
  }

  /** Recognize a meal photo into an editable draft without writing the timeline. */
  async analyze(personId, input = {}) {
    await this.requirePerson(personId);
    if (this.advisor === undefined || typeof this.advisor.analyzeMealImage !== 'function') {
      throw fail('饮食照片识别服务未启用', 503);
    }
    const image = input.image !== null && typeof input.image === 'object' ? input.image : input;
    const mediaType = String(image.mediaType ?? image.mime ?? '').toLowerCase();
    if (!PHOTO_TYPES.has(mediaType)) throw fail('仅支持 JPG、PNG 或 WebP 餐食照片', 400);
    const encoded = typeof image.base64 === 'string' ? image.base64 : '';
    let data;
    try { data = Buffer.from(encoded, 'base64'); } catch { throw fail('照片内容无法读取', 400); }
    if (data.length === 0) throw fail('照片为空', 400);
    if (data.length > MAX_PHOTO_BYTES) throw fail('照片过大（上限 8 MB）', 413);
    const day = todayText(input.today);
    const mealType = input.mealType ? normalizeMealType(input.mealType, guessMealType()) : undefined;
    const fileName = flat(image.name ?? 'meal.jpg', 120) || 'meal.jpg';
    const state = this.readStateSync(personId);
    const raw = await this.advisor.analyzeMealImage({
      data,
      mediaType,
      name: fileName,
      profile: state.profile,
      date: day,
      mealType,
      note: flat(input.note ?? '', 500),
      signal: input.signal,
    });
    const normalized = this.normalizedDraftPayload(raw);
    const finalType = mealType ?? normalized.mealType ?? guessMealType();
    return await this.withLock(personId, async () => {
      await this.requirePerson(personId);
      const live = this.readStateSync(personId);
      this.pruneState(personId, live, day);
      const dirs = this.ensureDirs(personId);
      const id = shortId('d');
      const ext = PHOTO_TYPES.get(mediaType);
      const photoName = `${id}.${ext}`;
      fs.writeFileSync(path.join(dirs.drafts, photoName), data);
      const draft = {
        id,
        personId,
        date: day,
        mealType: finalType,
        note: flat(input.note ?? '', 500),
        items: normalized.items,
        totals: normalized.totals,
        confidence: normalized.confidence,
        uncertainties: normalized.uncertainties,
        questions: normalized.questions,
        photo: { fileName, mime: mediaType, bytes: data.length, storedName: photoName, uploadedDate: day },
        createdDate: day,
        createdAt: localTimestamp(),
      };
      fs.writeFileSync(path.join(dirs.drafts, `${id}.json`), `${JSON.stringify(draft, null, 2)}\n`, 'utf8');
      this.writeStateSync(personId, live);
      return publicDraft(draft);
    });
  }

  readDraftSync(personId, draftId) {
    if (!DRAFT_ID_PATTERN.test(String(draftId))) throw fail('无效的识别草稿 ID', 400);
    const dirs = this.ensureDirs(personId);
    try {
      return JSON.parse(fs.readFileSync(path.join(dirs.drafts, `${draftId}.json`), 'utf8'));
    } catch {
      throw fail('识别草稿已过期或不存在，请重新上传照片', 404);
    }
  }

  attachDraftPhoto(personId, draft, mealId, meal) {
    if (!draft?.photo || !draft.photo.storedName) return;
    const dirs = this.ensureDirs(personId);
    const draftPhoto = path.join(dirs.drafts, path.basename(draft.photo.storedName));
    if (!fs.existsSync(draftPhoto)) return;
    const storedName = `${mealId}.${path.extname(draftPhoto).replace('.', '') || 'jpg'}`;
    fs.copyFileSync(draftPhoto, path.join(dirs.photos, storedName));
    meal.photo = {
      fileName: draft.photo.fileName ?? 'meal.jpg',
      mime: draft.photo.mime ?? 'image/jpeg',
      bytes: draft.photo.bytes ?? 0,
      storedName,
      uploadedDate: draft.photo.uploadedDate ?? draft.createdDate ?? meal.date,
    };
  }

  cleanupDraft(personId, draftId) {
    const dirs = this.ensureDirs(personId);
    try {
      const draft = JSON.parse(fs.readFileSync(path.join(dirs.drafts, `${draftId}.json`), 'utf8'));
      if (draft?.photo?.storedName) this.removeFileQuiet(path.join(dirs.drafts, path.basename(draft.photo.storedName)));
    } catch {}
    this.removeFileQuiet(path.join(dirs.drafts, `${draftId}.json`));
  }

  /** Commit a manual or draft meal, then generate one-meal advice unless disabled. */
  async save(personId, input = {}) {
    const saved = await this.withLock(personId, async () => {
      const person = await this.requirePerson(personId);
      const today = todayText(input.today);
      const state = this.readStateSync(personId);
      const draft = input.draftId ? this.readDraftSync(personId, input.draftId) : undefined;
      if (input.draftId && (!draft || draft.personId !== personId)) throw fail('识别草稿已过期或不存在，请重新上传照片', 404);
      const items = normalizeItems(input.items !== undefined ? input.items : draft?.items);
      if (items.length === 0) throw fail('请至少填写一种食物', 400);
      const date = isDateText(input.date) ? input.date : draft?.date ?? today;
      if (date > addDays(today, 1)) throw fail('饮食日期不能晚于明天', 400);
      const mealType = normalizeMealType(input.mealType, draft?.mealType ?? guessMealType());
      const now = localTimestamp();
      const id = shortId('m');
      const meal = {
        id,
        date,
        mealType,
        note: flat(input.note !== undefined ? input.note : draft?.note ?? '', 500),
        items,
        totals: totalsOf(items),
        confidence: normalizeConfidence(input.confidence ?? draft?.confidence),
        uncertainties: sanitizeQuestions(input.uncertainties ?? draft?.uncertainties, 6, 200),
        questions: sanitizeQuestions(input.questions ?? draft?.questions, 4, 200),
        photo: null,
        photoExpired: false,
        advice: null,
        corrected: false,
        createdAt: now,
        updatedAt: now,
      };
      if (draft) {
        this.attachDraftPhoto(personId, draft, id, meal);
        this.cleanupDraft(personId, input.draftId);
      }
      state.meals.push(meal);
      this.refreshWeeks(state, date > today ? today : today);
      this.pruneState(personId, state, today);
      this.writeStateSync(personId, state);
      return { person, mealId: id, date };
    });
    const warnings = [];
    let advice;
    if (input.generateAdvice !== false) {
      try {
        advice = await this.adviseMeal(saved.person.id, saved.mealId, { overrideDate: saved.date });
      } catch (error) {
        warnings.push(`饮食已保存，但单餐建议生成失败：${error instanceof Error ? error.message : String(error)}`);
      }
    }
    const next = await this.state(personId);
    const meal = next.meals.find((entry) => entry.id === saved.mealId) ?? null;
    return { meal, advice: advice ?? meal?.advice ?? null, warnings, state: next };
  }

  /** Edit a saved meal; marks it as manually corrected and refreshes advice. */
  async update(personId, mealId, patch = {}) {
    const saved = await this.withLock(personId, async () => {
      await this.requirePerson(personId);
      if (!MEAL_ID_PATTERN.test(String(mealId))) throw fail('无效的饮食记录 ID', 400);
      const today = todayText(patch.today);
      const state = this.readStateSync(personId);
      const meal = state.meals.find((entry) => entry.id === mealId);
      if (!meal) throw fail('饮食记录不存在或已过期', 404);
      if (patch.items !== undefined) {
        const items = normalizeItems(patch.items);
        if (items.length === 0) throw fail('请至少填写一种食物', 400);
        meal.items = items;
        meal.totals = totalsOf(items);
        meal.corrected = true;
      }
      if (patch.date !== undefined) {
        if (!isDateText(patch.date)) throw fail('日期格式无效', 400);
        if (patch.date > addDays(today, 1)) throw fail('饮食日期不能晚于明天', 400);
        meal.date = patch.date;
      }
      if (patch.mealType !== undefined) meal.mealType = normalizeMealType(patch.mealType, meal.mealType);
      if (patch.note !== undefined) meal.note = flat(patch.note, 500);
      meal.updatedAt = localTimestamp();
      this.refreshWeeks(state, today);
      this.pruneState(personId, state, today);
      this.writeStateSync(personId, state);
      return { personId, mealId, mealDate: meal.date };
    });
    const warnings = [];
    let advice;
    if (patch.generateAdvice !== false) {
      try {
        advice = await this.adviseMeal(saved.personId, saved.mealId, { overrideDate: saved.mealDate });
      } catch (error) {
        warnings.push(`饮食已更新，但单餐建议生成失败：${error instanceof Error ? error.message : String(error)}`);
      }
    }
    const next = await this.state(personId);
    const meal = next.meals.find((entry) => entry.id === saved.mealId) ?? null;
    return { meal, advice: advice ?? meal?.advice ?? null, warnings, state: next };
  }

  async delete(personId, mealId) {
    return await this.withLock(personId, async () => {
      await this.requirePerson(personId);
      if (!MEAL_ID_PATTERN.test(String(mealId))) throw fail('无效的饮食记录 ID', 400);
      const today = todayText();
      const state = this.readStateSync(personId);
      const index = state.meals.findIndex((entry) => entry.id === mealId);
      if (index < 0) throw fail('饮食记录不存在或已过期', 404);
      const [removed] = state.meals.splice(index, 1);
      if (removed.photo?.storedName) this.removeFileQuiet(path.join(this.ensureDirs(personId).photos, path.basename(removed.photo.storedName)));
      this.refreshWeeks(state, today);
      this.pruneState(personId, state, today);
      this.writeStateSync(personId, state);
      return { deleted: true, state: this.publicState(personId, state, today) };
    });
  }

  async resolveHealthContext(personId) {
    if (this.healthContext) {
      try { return await this.healthContext(personId); } catch {}
    }
    try {
      const person = await this.store.getPerson(personId);
      const records = await this.store.listRecords(personId);
      const advice = await this.store.latestAdvice(personId);
      return buildMealHealthContext({ person, records, advice });
    } catch {
      return '';
    }
  }

  /** Generate and persist advice for one saved meal. */
  async adviseMeal(personId, mealId, options = {}) {
    if (this.advisor === undefined || typeof this.advisor.generateMealAdvice !== 'function') {
      throw fail('单餐建议服务未启用', 503);
    }
    const person = await this.requirePerson(personId);
    const before = await this.state(personId, { today: options.overrideDate });
    const meal = before.meals.find((entry) => entry.id === mealId);
    if (!meal) throw fail('饮食记录不存在或已过期', 404);
    const healthContext = await this.resolveHealthContext(personId);
    const raw = await this.advisor.generateMealAdvice({
      meal: {
        date: meal.date,
        mealType: meal.mealTypeLabel ?? meal.mealType,
        note: meal.note,
        items: meal.items,
        totals: meal.totals,
        confidence: meal.confidence,
        uncertainties: meal.uncertainties,
      },
      profile: before.profile,
      healthContext,
      signal: options.signal,
    });
    const hits = allergyHits(meal.items, before.profile?.allergies ?? []);
    const cautions = sanitizeQuestions(raw?.cautions, 8, 240);
    for (const hit of hits) {
      const text = `过敏提醒：档案记录对「${hit.allergy}」过敏，本餐「${hit.item}」可能含有相关成分（${hit.matched}），请勿食用或先与医生/营养师确认。`;
      if (!cautions.includes(text)) cautions.unshift(text);
    }
    const advice = {
      summary: flat(raw?.summary ?? '', 600),
      positives: sanitizeQuestions(raw?.positives, 6, 240),
      cautions: cautions.slice(0, 12),
      suggestions: sanitizeQuestions(raw?.suggestions, 8, 240),
      basis: sanitizeQuestions(raw?.basis, 6, 200),
      allergyHits: hits,
      model: raw?.model ?? '',
      generatedAt: localTimestamp(),
      disclaimer: '本建议基于照片或手工录入的估算及已记录健康资料生成，仅供生活方式参考，不能替代医生或注册营养师的面诊与诊断；如有过敏、慢病或用药情况请遵医嘱。',
    };
    return await this.withLock(personId, async () => {
      const state = this.readStateSync(personId);
      const target = state.meals.find((entry) => entry.id === mealId);
      if (!target) throw fail('饮食记录不存在或已过期', 404);
      target.advice = advice;
      target.updatedAt = localTimestamp();
      this.refreshWeeks(state, options.overrideDate ?? todayText());
      this.writeStateSync(personId, state);
      return advice;
    });
  }

  async advice(personId, mealId) {
    return await this.adviseMeal(personId, mealId, {});
  }

  async summary(personId, { days = 7, today } = {}) {
    const day = todayText(today);
    const data = await this.state(personId, { today: day });
    const windowDays = [7, 30, 90].includes(Number(days)) ? Number(days) : Math.max(1, Math.min(365, Math.trunc(Number(days)) || 7));
    return summarizeMeals(data.meals, { from: addDays(day, -(windowDays - 1)), to: day, days: windowDays });
  }

  async promptContext(personId, { today } = {}) {
    const day = todayText(today);
    const data = await this.state(personId, { today: day });
    return mealPromptContext(data.profile, data.summaries[7], day);
  }

  async readPhoto(personId, mealId) {
    return await this.withLock(personId, async () => {
      await this.requirePerson(personId);
      if (!MEAL_ID_PATTERN.test(String(mealId))) throw fail('无效的饮食记录 ID', 400);
      const today = todayText();
      const state = this.readStateSync(personId);
      this.pruneState(personId, state, today);
      this.writeStateSync(personId, state);
      const meal = state.meals.find((entry) => entry.id === mealId);
      if (!meal || !meal.photo?.storedName) throw fail('饮食照片不存在或已过期', 404);
      const file = path.join(this.ensureDirs(personId).photos, path.basename(meal.photo.storedName));
      let data;
      try { data = fs.readFileSync(file); } catch { throw fail('饮食照片不存在或已过期', 404); }
      return { data, mime: meal.photo.mime ?? 'image/jpeg', fileName: meal.photo.fileName ?? 'meal.jpg' };
    });
  }

  /** Optional AI weekly review stored with the deterministic weekly snapshot. */
  async weeklyReview(personId, { weekStart, today } = {}) {
    if (this.advisor === undefined || typeof this.advisor.generateMealAdvice !== 'function') {
      throw fail('饮食建议服务未启用', 503);
    }
    const day = todayText(today);
    const data = await this.state(personId, { today: day });
    const target = weekStart && isDateText(weekStart) ? startOfWeek(weekStart) : data.currentWeekStart;
    const week = data.weekly.find((entry) => entry.weekStart === target);
    if (!week || !week.mealCount) throw fail('该周暂无饮食记录', 404);
    const healthContext = await this.resolveHealthContext(personId);
    const raw = await this.advisor.generateMealAdvice({
      meal: {
        date: `${week.weekStart} ~ ${week.weekEnd}`,
        mealType: '本周汇总',
        note: '周汇总，不是单餐',
        items: week.topItems.map((item) => ({ name: item.name, portion: `出现${item.count}次` })),
        totals: { kcalMin: week.avgKcalPerMeal, kcalMax: week.avgKcalPerMeal, protein: week.averages.perMeal.protein, carbs: week.averages.perMeal.carbs, fat: week.averages.perMeal.fat, fiber: week.averages.perMeal.fiber, sodium: week.averages.perMeal.sodium, sugar: week.averages.perMeal.sugar },
        confidence: 'medium',
        uncertainties: [],
      },
      profile: data.profile,
      healthContext,
      weekly: week,
      signal: undefined,
    });
    const review = {
      summary: flat(raw?.summary ?? '', 800),
      positives: sanitizeQuestions(raw?.positives, 6, 240),
      cautions: sanitizeQuestions(raw?.cautions, 6, 240),
      suggestions: sanitizeQuestions(raw?.suggestions, 8, 240),
      basis: sanitizeQuestions(raw?.basis, 6, 200),
      model: raw?.model ?? '',
      generatedAt: localTimestamp(),
      disclaimer: '周回顾基于估算的饮食记录生成，仅供生活方式参考，不能替代医生或注册营养师的面诊与诊断。',
    };
    const next = await this.withLock(personId, async () => {
      const state = this.readStateSync(personId);
      const stored = state.weeks.find((entry) => entry.weekStart === target);
      if (!stored) throw fail('该周暂无饮食记录', 404);
      stored.review = review;
      this.writeStateSync(personId, state);
      return this.publicState(personId, state, day);
    });
    return { weekStart: target, review, state: next };
  }
}
