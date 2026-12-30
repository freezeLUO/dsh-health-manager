import { localDate } from './store.js';
import { BY_KEY, formatRange, formatValue } from './indicators.js';
import { compareIndicators, normalizeEvidence } from './health-insights.js';

const STATUS_LABEL = {
  normal: '正常',
  high: '偏高',
  low: '偏低',
  abnormal: '异常',
  unknown: '未评估',
};

const URGENCY_LABEL = { high: '高', medium: '中', low: '低', critical: '紧急' };
const HYPOTHESIS_STATUS_LABEL = {
  active: '关注中',
  monitoring: '观察中',
  'doctor-confirmed': '医生已确认',
  'ruled-out': '已排除',
  dismissed: '已忽略',
  resolved: '已缓解',
};
const PRIORITY_LABEL = { high: '高', medium: '中', low: '低' };

function addDays(dateText, days) {
  const date = new Date(`${dateText}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return dateText;
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function ageOn(birthDate, today) {
  if (typeof birthDate !== 'string' || birthDate.length === 0) return undefined;
  const birth = new Date(`${birthDate}T00:00:00Z`);
  const now = new Date(`${today}T00:00:00Z`);
  if (Number.isNaN(birth.getTime()) || Number.isNaN(now.getTime()) || birth > now) return undefined;
  let age = now.getUTCFullYear() - birth.getUTCFullYear();
  const monthDiff = now.getUTCMonth() - birth.getUTCMonth();
  if (monthDiff < 0 || (monthDiff === 0 && now.getUTCDate() < birth.getUTCDate())) age -= 1;
  return age;
}

function flat(text, max) {
  const value = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (value.length <= max) return value;
  return `${value.slice(0, max)}…`;
}

function prettyNumber(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return String(value ?? '');
  if (Number.isInteger(value)) return String(value);
  return String(Number(value.toFixed(2)));
}

function formatIndicator(indicator, entry) {
  if (indicator === null || typeof indicator !== 'object') return '';
  const name = String(indicator.name ?? entry?.name ?? indicator.key ?? '').trim();
  let value = '';
  try {
    value = typeof indicator.value === 'number' && entry !== undefined ? formatValue(indicator) : prettyNumber(indicator.value) || String(indicator.value ?? '');
  } catch {
    value = String(indicator.value ?? '');
  }
  const unit = String(indicator.unit ?? entry?.unit ?? '').trim();
  const range = formatRange(indicator) || (entry !== undefined && typeof entry.ref === 'object' ? `${entry.ref.low ?? ''}–${entry.ref.high ?? ''}` : '');
  const status = STATUS_LABEL[indicator.status] ?? indicator.status ?? '';
  const parts = [`${name} ${value}${unit ? ` ${unit}` : ''}`];
  if (range) parts.push(`参考 ${range}`);
  if (status) parts.push(status);
  return parts.join('，');
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeFileName(name) {
  return String(name ?? '').replace(/[\\/:*?"<>|\r\n]+/g, '_').replace(/\s+/g, ' ').trim().slice(0, 60) || '成员';
}

function medicationLines(events, block) {
  const list = (Array.isArray(events) ? events : [])
    .filter((event) => event && event.category === 'medication')
    .slice()
    .sort((a, b) => String(b.date ?? '').localeCompare(String(a.date ?? '')))
    .slice(0, 10);
  if (list.length === 0) {
    block.items.push('未记录长期用药（请就诊时向医生补充核对）');
    return;
  }
  for (const event of list) {
    const text = flat(event.text ?? event.title ?? '', 240);
    if (!text) continue;
    block.items.push(`${event.date ? `${event.date} ` : ''}${text}`);
  }
}

export function buildVisitSummary({
  person,
  records = [],
  memoryEvents = [],
  inference = {},
  followups = [],
  advice,
  mealSummary = '',
  days = 180,
  today,
} = {}) {
  const generatedAt = typeof today === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(today) ? today : localDate();
  const windowDays = Number.isFinite(Number(days)) ? Math.max(7, Math.min(3650, Math.trunc(Number(days)))) : 180;
  const cutoff = addDays(generatedAt, -windowDays);
  const safeRecords = (Array.isArray(records) ? records : [])
    .filter((record) => record !== null && typeof record === 'object')
    .slice()
    .sort((a, b) => String(a.date ?? '').localeCompare(String(b.date ?? '')) || String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? '')));
  const recent = safeRecords.filter((record) => String(record.date ?? '') >= cutoff);
  const scope = recent.length > 0 ? recent : safeRecords.slice(-10);
  const periodFrom = scope.length > 0 ? String(scope[0].date ?? '') : '';
  const periodTo = scope.length > 0 ? String(scope[scope.length - 1].date ?? '') : '';
  const personName = flat(person?.name ?? '未命名', 40);
  const blocks = [];
  const section = (title) => {
    const block = { title, items: [] };
    blocks.push(block);
    return block;
  };

  const basic = section('基本信息');
  basic.items.push(`姓名：${personName}`);
  const sexLabel = person?.sex === 'female' ? '女' : person?.sex === 'male' ? '男' : '';
  const age = ageOn(person?.birthDate, generatedAt);
  const ageBits = [];
  if (sexLabel) ageBits.push(`性别：${sexLabel}`);
  if (age !== undefined) ageBits.push(`年龄：${age} 岁`);
  if (typeof person?.heightCm === 'number' && Number.isFinite(person.heightCm)) ageBits.push(`身高：${person.heightCm} cm`);
  if (ageBits.length > 0) basic.items.push(ageBits.join('；'));
  basic.items.push(`资料范围：${periodFrom || '无'} 至 ${periodTo || '无'}（共 ${scope.length} 条记录；最近 ${windowDays} 天有记录时按最近 ${windowDays} 天汇总）`);

  const trendBlock = section('近期指标趋势');
  const comparison = compareIndicators(scope);
  const trendItems = comparison.items.filter((item) => item.points.length >= 2).slice(0, 18);
  if (trendItems.length === 0) {
    trendBlock.items.push('资料中暂无可对比的指标序列（同一指标至少需要两次记录）');
  } else {
    for (const item of trendItems) {
      const series = item.points
        .filter((point) => typeof point.value === 'number')
        .map((point) => `${point.date || '日期未知'} ${prettyNumber(point.value)}`)
        .join(' → ');
      if (!series) continue;
      const unit = item.unit ? ` ${item.unit}` : '';
      const delta = typeof item.delta === 'number'
        ? `，较上次 ${item.delta > 0 ? '+' : ''}${prettyNumber(item.delta)}${item.deltaPercent !== undefined ? `（${item.deltaPercent > 0 ? '+' : ''}${prettyNumber(item.deltaPercent)}%）` : ''}`
        : '';
      const latestStatus = STATUS_LABEL[item.latest.status] ?? item.latest.status;
      trendBlock.items.push(`${item.name}：${series}${unit}${delta}，最近状态：${latestStatus}`);
    }
  }

  const abnormalBlock = section('近期异常指标');
  const abnormalEntries = [];
  const seenAbnormal = new Set();
  for (const record of scope) {
    for (const indicator of Array.isArray(record.indicators) ? record.indicators : []) {
      if (indicator === null || typeof indicator !== 'object') continue;
      if (indicator.status !== 'high' && indicator.status !== 'low' && indicator.status !== 'abnormal') continue;
      const key = indicator.key ?? indicator.name;
      if (seenAbnormal.has(key)) continue;
      seenAbnormal.add(key);
      abnormalEntries.push({ record, indicator });
    }
  }
  abnormalEntries.sort((a, b) => String(b.record.date ?? '').localeCompare(String(a.record.date ?? '')));
  if (abnormalEntries.length === 0) {
    abnormalBlock.items.push('汇总范围内未发现标记为偏高、偏低或异常的指标。');
  } else {
    for (const entry of abnormalEntries.slice(0, 20)) {
      const entryInfo = BY_KEY.get(entry.indicator.key);
      const kind = entry.record.kind === 'daily' ? '日常' : '体检';
      abnormalBlock.items.push(`${entry.record.date ?? '日期未知'} ${kind}：${formatIndicator(entry.indicator, entryInfo)}`);
    }
  }
  const latestCheckup = safeRecords.filter((record) => record.kind === 'checkup').at(-1);
  if (latestCheckup === undefined) {
    abnormalBlock.items.push('暂无体检记录。');
  } else {
    const summary = flat(latestCheckup.summary ?? '', 300);
    abnormalBlock.items.push(`最近体检（${latestCheckup.date ?? '日期未知'}）${summary ? `结论：${summary}` : '未填写结论'}`);
  }

  const meds = section('当前用药');
  medicationLines(memoryEvents, meds);

  const mealBlock = section('近期饮食概况');
  const mealText = flat(mealSummary, 1200);
  if (mealText) {
    mealBlock.items.push(mealText);
  } else {
    mealBlock.items.push('暂无已记录的饮食信息。');
  }

  const riskBlock = section('已知风险与提醒');
  const alerts = Array.isArray(inference?.alerts) ? inference.alerts : [];
  for (const alert of alerts.slice(0, 8)) {
    if (alert === null || alert === undefined) continue;
    const text = typeof alert === 'string' ? alert : alert.text ?? alert.summary ?? alert.message ?? alert.title ?? '';
    const urgency = typeof alert === 'object' && alert.urgency ? `[${URGENCY_LABEL[alert.urgency] ?? alert.urgency}] ` : '';
    const line = `${urgency}${flat(text, 220)}`.trim();
    if (line) riskBlock.items.push(line);
  }
  const hypotheses = (Array.isArray(inference?.hypotheses) ? inference.hypotheses : [])
    .filter((item) => item !== null && typeof item === 'object')
    .filter((item) => !['ruled-out', 'dismissed'].includes(item.status));
  for (const hypothesis of hypotheses.slice(0, 10)) {
    const statusLabel = HYPOTHESIS_STATUS_LABEL[hypothesis.status] ?? hypothesis.status ?? '关注中';
    const urgency = hypothesis.urgency ? `${URGENCY_LABEL[hypothesis.urgency] ?? hypothesis.urgency}关注` : '';
    const details = [urgency, statusLabel].filter(Boolean).join('，');
    const summary = flat(hypothesis.summary ?? hypothesis.rationale ?? '', 180);
    const line = `${flat(hypothesis.label ?? hypothesis.title ?? '可能需要注意的方向', 100)}${details ? `（${details}）` : ''}${summary ? `：${summary}` : ''}`;
    if (line.trim()) riskBlock.items.push(line);
  }
  const adviceSummary = flat(advice?.summary ?? '', 320);
  if (adviceSummary) riskBlock.items.push(`最近一次健康建议摘要：${adviceSummary}`);
  if (riskBlock.items.length === 0) riskBlock.items.push('暂无已记录的风险假设或提醒（不代表没有问题，请结合医生判断）。');

  const followBlock = section('复查待办');
  const openFollowups = (Array.isArray(followups) ? followups : [])
    .filter((item) => item && item.status === 'open')
    .slice()
    .sort((a, b) => String(a.dueDate ?? '').localeCompare(String(b.dueDate ?? '')))
    .slice(0, 20);
  if (openFollowups.length === 0) {
    followBlock.items.push('暂无待办复查事项。');
  } else {
    for (const item of openFollowups) {
      const due = String(item.dueDate ?? '');
      let timing = '待安排';
      if (due && due < generatedAt) timing = `已逾期（原定 ${due}）`;
      else if (due === generatedAt) timing = `今天到期（${due}）`;
      else if (due) timing = `计划 ${due} 前`;
      const priority = item.priority ? `，优先级${PRIORITY_LABEL[item.priority] ?? item.priority}` : '';
      const notes = flat(item.notes ?? '', 120);
      followBlock.items.push(`${flat(item.title ?? '复查事项', 100)}：${timing}${priority}${notes ? `；${notes}` : ''}`);
    }
  }

  const recentBlock = section('近期记录摘要');
  const recentRecords = scope.slice(-8).reverse();
  if (recentRecords.length === 0) {
    recentBlock.items.push('暂无健康记录。');
  } else {
    for (const record of recentRecords) {
      const kind = record.kind === 'daily' ? '日常记录' : '体检';
      const summary = flat(record.summary ?? '', 200);
      const abnormal = (Array.isArray(record.indicators) ? record.indicators : [])
        .filter((indicator) => indicator && ['high', 'low', 'abnormal'].includes(indicator.status))
        .map((indicator) => indicator.name ?? indicator.key ?? '')
        .filter(Boolean);
      const abnormalText = abnormal.length > 0 ? `；异常指标：${abnormal.slice(0, 8).join('、')}${abnormal.length > 8 ? ` 等 ${abnormal.length} 项` : ''}` : '';
      recentBlock.items.push(`${record.date ?? '日期未知'} ${kind}${summary ? `：${summary}` : ''}${abnormalText}`);
    }
  }

  const notes = section('说明');
  notes.items.push('本摘要由本地健康管理工具根据已录入资料自动整理，仅供就诊沟通参考，不能替代医生诊断；如发现严重或持续不适，请及时就医。');
  notes.items.push('指标参考范围因年龄、性别、检测方法与实验室而异，请以就诊机构报告和医生判断为准。');

  const meta = `生成日期：${generatedAt}；资料范围：${periodFrom || '无'} 至 ${periodTo || '无'}`;
  const markdownLines = ['# 就医摘要', '', `> ${meta}`, '> 本摘要仅供就诊沟通参考，不能替代医生诊断。'];
  for (const block of blocks) {
    markdownLines.push('', `## ${block.title}`);
    for (const item of block.items) markdownLines.push(`- ${item}`);
  }
  const markdown = `${markdownLines.join('\n')}\n`;

  const htmlBlocks = blocks
    .map((block) => `<section><h2>${escapeHtml(block.title)}</h2><ul>${block.items.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul></section>`)
    .join('\n');
  const html = [
    '<!doctype html>',
    '<html lang="zh-CN">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>就医摘要 - ${escapeHtml(personName)}</title>`,
    '<style>',
    'body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei",sans-serif;color:#1f2328;line-height:1.65;max-width:860px;margin:24px auto;padding:0 20px;}',
    'h1{font-size:26px;margin:0 0 6px;}h2{font-size:18px;margin:22px 0 8px;padding-bottom:4px;border-bottom:1px solid #d0d7de;}',
    '.meta{color:#57606a;font-size:13px;margin-bottom:18px;}ul{margin:0;padding-left:22px;}li{margin:4px 0;}',
    '.toolbar{display:flex;justify-content:flex-end;gap:8px;margin-bottom:12px;}button{font:inherit;padding:6px 12px;border:1px solid #d0d7de;border-radius:6px;background:#f6f8fa;cursor:pointer;}',
    '@media print{.toolbar{display:none;}body{margin:0;padding:0;max-width:none;}@page{margin:16mm;}}',
    '</style>',
    '</head>',
    '<body>',
    '<div class="toolbar"><button type="button" onclick="window.print()">打印 / 另存为 PDF</button></div>',
    `<h1>就医摘要 - ${escapeHtml(personName)}</h1>`,
    `<p class="meta">${escapeHtml(meta)}</p>`,
    htmlBlocks,
    '</body>',
    '</html>',
  ].join('\n');

  const safeName = safeFileName(personName);
  return {
    markdown,
    html,
    filename: `就医摘要_${safeName}_${generatedAt}.md`,
    htmlFilename: `就医摘要_${safeName}_${generatedAt}.html`,
    generatedAt,
    period: { from: periodFrom, to: periodTo, days: windowDays },
    counts: {
      records: scope.length,
      trends: trendItems.length,
      abnormal: abnormalEntries.length,
      medications: (Array.isArray(memoryEvents) ? memoryEvents : []).filter((event) => event && event.category === 'medication').length,
      risks: hypotheses.length + alerts.length,
      followups: openFollowups.length,
    },
  };
}
