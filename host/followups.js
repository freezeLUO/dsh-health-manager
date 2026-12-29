import { localDate } from './store.js';

function addDays(dateText, days) {
  const date = new Date(`${dateText}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return dateText;
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

const ABNORMAL_STATUSES = new Set(['high', 'low', 'abnormal']);

export function isAbnormalStatus(status) {
  return ABNORMAL_STATUSES.has(status);
}

export function suggestFollowups(record, options = {}) {
  if (!record || record.kind !== 'checkup' || !Array.isArray(record.indicators)) return [];
  const today = options.today || localDate();
  const baseDate = typeof record.date === 'string' && record.date ? record.date : today;
  const result = [];
  for (const indicator of record.indicators) {
    if (!indicator || !isAbnormalStatus(indicator.status)) continue;
    const key = indicator.key || indicator.name;
    if (!key) continue;
    const high = indicator.status === 'high';
    const low = indicator.status === 'low';
    const priority = high ? 'high' : low ? 'medium' : 'medium';
    const days = high ? 30 : 60;
    const resultText = indicator.value === undefined ? '' : String(indicator.value);
    const unitText = indicator.unit ? ' ' + indicator.unit : '';
    const rangeText = indicator.refLow != null || indicator.refHigh != null
      ? `（参考 ${indicator.refLow ?? '—'}–${indicator.refHigh ?? '—'}）`
      : '';
    const notes = `来自 ${baseDate} 体检：${indicator.name || key} ${resultText}${unitText}${rangeText}，状态：${indicator.status}。建议携带本次报告咨询医生，确认复查时间与项目。`;
    result.push({
      sourceRecordId: record.id || '',
      sourceDate: baseDate,
      indicatorKey: key,
      indicatorName: indicator.name || key,
      title: `复查 ${indicator.name || key}`,
      dueDate: addDays(baseDate, days),
      priority,
      notes,
      status: 'open',
    });
  }
  return result;
}

export function followupSummary(followups, today = localDate()) {
  const list = Array.isArray(followups) ? followups : [];
  const open = list.filter((item) => item && item.status === 'open');
  const overdue = open.filter((item) => item.dueDate && item.dueDate < today);
  const dueToday = open.filter((item) => item.dueDate === today);
  const soonLimit = addDays(today, 7);
  const dueSoon = open.filter((item) => item.dueDate && item.dueDate >= today && item.dueDate <= soonLimit);
  const sorted = open.slice().sort((a, b) => String(a.dueDate || '').localeCompare(String(b.dueDate || '')));
  const nextDueDate = sorted.length > 0 ? sorted[0].dueDate || null : null;
  return {
    total: list.length,
    open: open.length,
    done: list.filter((item) => item && item.status === 'done').length,
    cancelled: list.filter((item) => item && item.status === 'cancelled').length,
    overdue: overdue.length,
    dueToday: dueToday.length,
    dueSoon: dueSoon.length,
    nextDueDate,
  };
}
