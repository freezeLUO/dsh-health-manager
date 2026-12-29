import { BY_KEY, matchIndicator } from './indicators.js';

const MAX_EVIDENCE = 240;
const MAX_POINTS = 24;
const TEXT_VALUE_MAX = 120;

function normalizedUnit(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/[μµ]/g, 'u')
    .replace(/²/g, '2')
    .replace(/³/g, '3')
    .replace(/×/g, 'x')
    .replace(/\*/g, 'x')
    .replace(/／/g, '/');
}

export function normalizeEvidence(value) {
  if (value === null || value === undefined) return undefined;
  if (typeof value === 'string') {
    const quote = value.trim();
    return quote.length > 0 ? { quote: quote.slice(0, MAX_EVIDENCE) } : undefined;
  }
  if (typeof value !== 'object' || Array.isArray(value)) return undefined;
  const rawQuote = value.quote ?? value.text ?? value.snippet ?? value.evidence;
  const quote = typeof rawQuote === 'string' ? rawQuote.trim() : '';
  if (quote.length === 0) return undefined;
  const evidence = { quote: quote.slice(0, MAX_EVIDENCE) };
  if (typeof value.page === 'number' && Number.isFinite(value.page)) evidence.page = Math.max(1, Math.trunc(value.page));
  if (typeof value.source === 'string' && value.source.trim().length > 0) evidence.source = value.source.trim().slice(0, 80);
  return evidence;
}

export function findEvidenceSnippet(rawText, indicator) {
  const text = String(rawText ?? '');
  if (text.trim().length === 0 || indicator === null || typeof indicator !== 'object') return undefined;
  const name = String(indicator.name ?? '').trim();
  const entry = indicator.key ? BY_KEY.get(indicator.key) : undefined;
  const names = new Set();
  if (name.length >= 2) names.add(name.toLowerCase());
  if (entry !== undefined) {
    for (const alias of [entry.name, ...(entry.aliases ?? [])]) {
      const value = String(alias ?? '').trim();
      if (value.length >= 2) names.add(value.toLowerCase());
    }
  }
  const valueText = indicator.value === undefined || indicator.value === null ? '' : String(indicator.value).trim().toLowerCase();
  const unitText = String(indicator.unit ?? '').trim().toLowerCase();
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter((line) => line.length > 0);
  let best = null;
  for (const line of lines) {
    const lower = line.toLowerCase();
    let score = 0;
    for (const alias of names) {
      if (lower.includes(alias)) { score = Math.max(score, alias.length * 2); break; }
    }
    if (valueText.length >= 1 && lower.includes(valueText)) score += 2;
    if (unitText.length >= 1 && lower.includes(unitText)) score += 1;
    if (score >= 4 && (best === null || score > best.score)) best = { line, score };
  }
  if (best === null) return undefined;
  return best.line.length > MAX_EVIDENCE ? `${best.line.slice(0, MAX_EVIDENCE)}…` : best.line;
}

export function normalizeIndicatorEvidence(indicator, rawText) {
  const explicit = normalizeEvidence(indicator?.evidence);
  if (explicit !== undefined) return explicit;
  const snippet = findEvidenceSnippet(rawText, indicator);
  return snippet === undefined ? undefined : { quote: snippet };
}

/**
 * Assess report/indicator quality. Issues are advisory data-quality hints,
 * never diagnoses; the score is a simple completeness/consistency heuristic.
 */
export function assessReportQuality(indicators, options = {}) {
  const list = Array.isArray(indicators) ? indicators.filter((item) => item !== null && typeof item === 'object') : [];
  const rawText = typeof options.rawText === 'string' ? options.rawText : '';
  const kind = options.kind === 'daily' ? 'daily' : 'checkup';
  const issues = [];
  const add = (severity, code, message, indicator) => {
    issues.push({
      severity,
      code,
      message,
      ...(typeof indicator?.key === 'string' ? { indicatorKey: indicator.key } : {}),
      ...(typeof indicator?.name === 'string' ? { indicatorName: indicator.name } : {}),
    });
  };
  if (list.length === 0) add('error', 'empty_report', '没有可用的结构化指标，报告可能未识别成功');
  let evidenceCount = 0;
  let numericCount = 0;
  let rangedCount = 0;
  const seen = new Map();
  for (const indicator of list) {
    const name = String(indicator.name ?? indicator.key ?? '未命名指标');
    const entry = BY_KEY.get(indicator.key) ?? matchIndicator(name);
    const evidence = normalizeEvidence(indicator.evidence);
    const hasEvidence = evidence !== undefined;
    if (hasEvidence) evidenceCount += 1;
    const isTextEntry = entry?.kind === 'text';
    if (kind === 'checkup') {
      if (!hasEvidence) add('warning', 'missing_evidence', `${name} 缺少原文证据片段，无法逐项核对`, indicator);
      if (entry === undefined || String(indicator.key ?? '').startsWith('custom:')) {
        add('warning', 'custom_indicator', `${name} 未匹配内置指标库，未参与参考范围判断`, indicator);
      }
      if (indicator.unitInferred === true) {
        add('warning', 'missing_unit', `${name} 报告未给出单位，已按内置默认单位显示`, indicator);
      } else if (entry !== undefined && entry.unit && String(indicator.unit ?? '').trim().length === 0) {
        add('warning', 'missing_unit', `${name} 缺少单位`, indicator);
      }
      if (entry !== undefined && entry.unit && indicator.unit && normalizedUnit(indicator.unit) !== normalizedUnit(entry.unit)) {
        add('warning', 'unit_mismatch', `${name} 的单位「${indicator.unit}」与内置单位「${entry.unit}」不一致，请核对数值单位`, indicator);
      }
      if (indicator.rangeInferred === true) {
        add('warning', 'missing_reference', `${name} 报告未给出参考范围，已使用内置参考范围判断`, indicator);
      } else if (entry !== undefined && !isTextEntry && entry.ref === undefined && entry.refBySex === undefined && indicator.refLow === undefined && indicator.refHigh === undefined) {
        add('warning', 'missing_reference', `${name} 缺少参考范围，无法判断异常`, indicator);
      }
      if (isTextEntry && typeof indicator.value === 'number') {
        add('warning', 'text_value_numeric', `${name} 通常是文字结果，请核对识别结果`, indicator);
      }
    }
    if (!isTextEntry && typeof indicator.value !== 'number') {
      if (kind === 'checkup') add('warning', 'value_not_numeric', `${name} 的数值无法解析：${String(indicator.value ?? '')}`, indicator);
    }
    if (typeof indicator.value === 'number') {
      numericCount += 1;
      if (!Number.isFinite(indicator.value)) {
        add('error', 'invalid_value', `${name} 数值无效`, indicator);
      } else {
        if (indicator.value < 0 && (indicator.refLow === undefined || indicator.refLow >= 0)) {
          add('warning', 'suspicious_value', `${name} 出现负值 ${indicator.value}，请核对`, indicator);
        } else if (typeof indicator.refHigh === 'number' && indicator.refHigh > 0 && indicator.value > indicator.refHigh * 50) {
          add('warning', 'suspicious_value', `${name} ${indicator.value} 明显高于参考上限 ${indicator.refHigh}，请核对数值与单位`, indicator);
        }
      }
    }
    const hasRange = Number.isFinite(indicator.refLow) || Number.isFinite(indicator.refHigh)
    if (hasRange) rangedCount += 1;
    if (kind === 'checkup' && Number.isFinite(indicator.refLow) && Number.isFinite(indicator.refHigh) && indicator.refLow > indicator.refHigh) {
      add('error', 'range_conflict', `${name} 的参考下限 ${indicator.refLow} 高于参考上限 ${indicator.refHigh}，请核对`, indicator);
    }
    const dedupeKey = typeof indicator.key === 'string' && indicator.key.length > 0 ? indicator.key : `name:${name.toLowerCase()}`;
    if (seen.has(dedupeKey)) {
      const previous = seen.get(dedupeKey);
      if (String(previous.value) !== String(indicator.value) || normalizedUnit(previous.unit) !== normalizedUnit(indicator.unit)) {
        add('warning', 'duplicate_indicator', `${name} 在报告中重复出现且结果不一致`, indicator);
      }
    } else {
      seen.set(dedupeKey, indicator);
    }
  }
  const errors = issues.filter((issue) => issue.severity === 'error').length;
  const warnings = issues.filter((issue) => issue.severity === 'warning').length;
  const infos = issues.filter((issue) => issue.severity === 'info').length;
  const score = Math.max(0, Math.min(100, 100 - errors * 25 - warnings * 8));
  return {
    score,
    level: errors > 0 ? 'poor' : warnings > 0 ? 'warn' : 'good',
    issueCount: issues.length,
    issues,
    counts: { error: errors, warning: warnings, info: infos },
    total: list.length,
    numericCount,
    rangedCount,
    withEvidence: evidenceCount,
    evidenceCoverage: list.length === 0 ? 0 : Math.round((evidenceCount / list.length) * 100),
  };
}

export function compareIndicators(records) {
  const ordered = (Array.isArray(records) ? records : [])
    .filter((record) => record !== null && typeof record === 'object' && Array.isArray(record.indicators))
    .slice()
    .sort((a, b) => String(a.date ?? '').localeCompare(String(b.date ?? '')) || String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? '')));
  const groups = new Map();
  for (const record of ordered) {
    for (const indicator of record.indicators) {
      if (indicator === null || typeof indicator !== 'object') continue;
      const name = String(indicator.name ?? '').trim();
      const key = String(indicator.key ?? '').trim() || `custom:${name || '未命名指标'}`;
      const entry = BY_KEY.get(key);
      const point = {
        recordId: record.id ?? '',
        date: String(record.date ?? ''),
        kind: record.kind === 'daily' ? 'daily' : 'checkup',
        value: indicator.value,
        unit: String(indicator.unit ?? ''),
        status: String(indicator.status ?? 'unknown'),
        ...(Number.isFinite(indicator.refLow) ? { refLow: indicator.refLow } : {}),
        ...(Number.isFinite(indicator.refHigh) ? { refHigh: indicator.refHigh } : {}),
      };
      if (!groups.has(key)) groups.set(key, { key, name: entry?.name ?? (name || key), unit: point.unit, points: [] });
      const group = groups.get(key);
      group.points.push(point);
      if (point.unit) group.unit = point.unit;
      else if (entry?.unit) group.unit = entry.unit;
    }
  }
  const items = [];
  for (const group of groups.values()) {
    const points = group.points.slice().sort((a, b) => String(a.date).localeCompare(String(b.date)));
    if (points.length === 0) continue;
    const latest = points[points.length - 1];
    const previous = points.length >= 2 ? points[points.length - 2] : null;
    let delta;
    let deltaPercent;
    let trend = 'none';
    if (previous !== null) {
      if (typeof latest.value === 'number' && typeof previous.value === 'number') {
        delta = latest.value - previous.value;
        deltaPercent = previous.value === 0 ? undefined : (delta / Math.abs(previous.value)) * 100;
        const tolerance = Math.abs(previous.value) * 0.01 + 1e-9;
        trend = Math.abs(delta) <= tolerance ? 'stable' : delta > 0 ? 'up' : 'down';
      } else {
        const same = String(latest.value) === String(previous.value);
        trend = same ? 'stable' : 'changed';
      }
    }
    const statusChanged = previous !== null && latest.status !== previous.status;
    const changed = previous !== null && (trend === 'up' || trend === 'down' || trend === 'changed' || statusChanged);
    const abnormal = latest.status === 'high' || latest.status === 'low' || latest.status === 'abnormal';
    items.push({
      key: group.key,
      name: group.name,
      unit: group.unit,
      latest,
      previous,
      delta,
      deltaPercent,
      trend,
      statusChanged,
      changed,
      abnormal,
      points: points.slice(-MAX_POINTS),
    });
  }
  const rank = (item) => (item.abnormal ? 0 : item.changed ? 1 : 2);
  items.sort((a, b) => rank(a) - rank(b) || String(b.latest.date).localeCompare(String(a.latest.date)) || a.name.localeCompare(b.name, 'zh-Hans-CN'));
  return {
    items,
    trackedCount: items.length,
    comparedCount: items.filter((item) => item.points.length >= 2).length,
    changedCount: items.filter((item) => item.changed).length,
    abnormalCount: items.filter((item) => item.abnormal).length,
  };
}
