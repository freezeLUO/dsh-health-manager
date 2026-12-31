/**
 * Catalog of hidden / often-overlooked health directions.
 *
 * Each entry is a "clue pattern", not a diagnosis: deterministic triggers
 * only decide which directions deserve a closer model review. The model still
 * has to verify the evidence and produce the user-facing wording.
 *
 * Keep entries few and high-signal. This file is deliberately data-first so
 * the medical wording and thresholds can be reviewed without touching the
 * inference engine.
 */
import { createHash } from 'node:crypto'

export const CLUE_CATALOG_VERSION = 1

const group = (facts, name) => facts?.groups?.[name] ?? { count: 0, dates: [], spanDays: 0, docs: [] }
const lab = (facts, name) => facts?.labs?.[name] ?? { present: false, docs: [] }
const known = (facts, key) => Array.isArray(facts?.knownConditionKeys) && facts.knownConditionKeys.includes(key)
const docIds = (...lists) => Array.from(new Set(lists.flatMap((list) => (list || []).map((item) => item.id)))).filter(Boolean)

function seed(key, matched, evidenceIds, extra = {}) {
  const entry = CATALOG_BY_KEY.get(key)
  if (entry === undefined) return null
  return {
    key,
    condition: entry.condition,
    title: extra.title || entry.patternTitle || entry.condition,
    priority: extra.priority || entry.priority || 'routine',
    confidence: extra.confidence || 'low',
    source: 'catalog',
    reason: extra.reason || `记录中出现${matched.join('、')}等线索，建议由医生进一步评估。`,
    evidenceIds,
    department: entry.department,
    timeframe: entry.timeframe,
  }
}

/**
 * Catalog entries. `trigger(facts)` returns null or seed metadata.
 */
export const CLUE_CATALOG = [
  {
    key: 'axial-spondyloarthritis',
    condition: '脊柱关节炎（含强直性脊柱炎）',
    patternTitle: '反复腰背痛，需留意炎性腰背痛特点',
    department: '风湿免疫科',
    timeframe: '1–3 个月内',
    priority: 'routine',
    searchTerms: ['腰背痛', '腰痛', '晨僵', '夜间痛', '骶髂', 'HLA-B27', '强直性脊柱炎', '脊柱关节炎'],
    prompt: '关注炎性腰背痛组合：反复腰背痛/臀区痛、晨僵、活动后改善、夜间痛、家族史、CRP/ESR 或 HLA-B27/骶髂关节影像。',
    trigger(facts) {
      if (known(facts, this.key)) return null
      const pain = group(facts, 'backPain')
      const stiffness = group(facts, 'morningStiffness')
      const better = group(facts, 'activityBetter')
      const night = group(facts, 'nightPain')
      const crp = lab(facts, 'inflammatoryMarkers')
      const hla = lab(facts, 'hlaB27')
      const family = group(facts, 'familyAxial')
      const inflammatory = stiffness.count >= 2 || better.count >= 2 || night.count >= 2 || hla.present
      const enough = (pain.count >= 3 && (pain.spanDays >= 30 || inflammatory)) || (pain.count >= 2 && (crp.present || family.count >= 1))
      if (!pain.count || !enough || !inflammatory) return null
      return seed(this.key, ['反复腰背痛', '炎性腰背痛特点'], docIds(
        pain.docs.slice(-8), stiffness.docs.slice(-4), better.docs.slice(-3), night.docs.slice(-3),
        family.docs.slice(-2), crp.docs.slice(-2), hla.docs.slice(-2),
      ), { reason: '记录中有多次腰背痛及晨僵/活动后减轻/夜间痛等炎性特点，建议风湿免疫科评估是否需要进一步检查。' })
    },
  },
  {
    key: 'obstructive-sleep-apnea',
    condition: '阻塞性睡眠呼吸暂停',
    patternTitle: '打鼾并白天嗜睡，需留意睡眠呼吸暂停',
    department: '呼吸科 / 睡眠门诊',
    timeframe: '1–3 个月内',
    priority: 'routine',
    searchTerms: ['打鼾', '打呼噜', '呼吸暂停', '憋醒', '嗜睡', '晨起头痛', '睡眠'],
    prompt: '关注打鼾/呼吸暂停/夜间憋醒与白天嗜睡、晨起头痛、难控血压、体重偏高的组合；单纯打鼾不构成线索。',
    trigger(facts) {
      if (known(facts, this.key)) return null
      const snore = group(facts, 'snoring')
      const sleepy = group(facts, 'daytimeSleepiness')
      const headache = group(facts, 'morningHeadache')
      if (snore.count < 2 || (sleepy.count < 1 && headache.count < 1)) return null
      return seed(this.key, ['长期打鼾', '白天嗜睡或晨起头痛'], docIds(snore.docs.slice(-5), sleepy.docs.slice(-3), headache.docs.slice(-2)), {
        reason: '多次记录提到打鼾，并伴有白天嗜睡或晨起头痛，建议到呼吸科/睡眠门诊评估睡眠呼吸暂停。',
      })
    },
  },
  {
    key: 'thyroid-dysfunction',
    condition: '甲状腺功能异常',
    patternTitle: '乏力伴怕冷/体重变化等，需留意甲状腺功能',
    department: '内分泌科',
    timeframe: '1–3 个月内',
    priority: 'routine',
    searchTerms: ['甲状腺', 'TSH', '甲减', '甲亢', '怕冷', '怕热', '心悸', '体重'],
    prompt: '关注甲减/甲亢的跨系统组合：乏力、怕冷或怕热、体重变化、便秘、心悸、多汗、手抖、甲状腺肿大或 TSH/FT3/FT4 异常；不因单项乏力提示。',
    trigger(facts) {
      if (known(facts, this.key)) return null
      const cold = group(facts, 'coldIntolerance')
      const heat = group(facts, 'heatIntolerance')
      const fatigue = group(facts, 'fatigue')
      const weightGain = group(facts, 'weightGain')
      const weightLoss = group(facts, 'weightLoss')
      const palpitations = group(facts, 'palpitations')
      const constipation = group(facts, 'constipation')
      const tremor = group(facts, 'tremor')
      const neck = group(facts, 'neckSwelling')
      const thyroidLab = lab(facts, 'thyroidLab')
      const hypo = (cold.count >= 1 && weightGain.count >= 1 && (fatigue.count >= 1 || constipation.count >= 1))
        || (cold.count >= 1 && fatigue.count >= 2)
      const hyper = (heat.count >= 1 && (weightLoss.count >= 1 || palpitations.count >= 1 || tremor.count >= 1))
        || (palpitations.count >= 2 && weightLoss.count >= 1)
      if (!hypo && !hyper && !(thyroidLab.present && (fatigue.count >= 1 || palpitations.count >= 1 || weightLoss.count >= 1 || weightGain.count >= 1))) return null
      if (neck.count >= 1 && (fatigue.count >= 1 || palpitations.count >= 1)) {
        // neck swelling is a useful supporting clue, not necessary.
      }
      return seed(this.key, [hypo ? '怕冷/体重增加等甲减样表现' : hyper ? '怕热/心悸/体重下降等甲亢样表现' : '甲状腺检查异常'], docIds(
        cold.docs.slice(-3), heat.docs.slice(-3), fatigue.docs.slice(-5), weightGain.docs.slice(-3), weightLoss.docs.slice(-3),
        palpitations.docs.slice(-3), constipation.docs.slice(-2), tremor.docs.slice(-2), neck.docs.slice(-2), thyroidLab.docs.slice(-3),
      ), { reason: '乏力、体重变化、怕冷/怕热或心悸等线索组合在一起，建议查甲状腺功能明确是否需要处理。' })
    },
  },
  {
    key: 'iron-deficiency-anemia',
    condition: '缺铁性贫血',
    patternTitle: '反复乏力伴苍白/失血线索，需排查贫血',
    department: '全科 / 血液科',
    timeframe: '1–3 个月内',
    priority: 'routine',
    searchTerms: ['乏力', '疲劳', '苍白', '月经量多', '黑便', '贫血', '血红蛋白', '铁蛋白'],
    prompt: '关注缺铁性贫血的组合：反复乏力、面色苍白、头晕、活动后气短、月经量多、黑便/便血，以及血红蛋白或铁蛋白偏低；不把单项乏力当贫血。',
    trigger(facts) {
      if (known(facts, this.key)) return null
      const fatigue = group(facts, 'fatigue')
      const pallor = group(facts, 'pallor')
      const heavy = group(facts, 'heavyMenses')
      const blackStool = group(facts, 'blackStool')
      const lowHb = lab(facts, 'lowHemoglobin')
      const lowFerritin = lab(facts, 'lowFerritin')
      const combo = fatigue.count >= 2 && (pallor.count >= 1 || heavy.count >= 1 || blackStool.count >= 1 || lowHb.present)
        || (lowHb.present && (pallor.count >= 1 || heavy.count >= 1 || blackStool.count >= 1 || lowFerritin.present))
        || (lowFerritin.present && (fatigue.count >= 1 || pallor.count >= 1 || heavy.count >= 1))
      if (!combo) return null
      return seed(this.key, ['反复乏力', '苍白或失血/贫血检查线索'], docIds(
        fatigue.docs.slice(-5), pallor.docs.slice(-3), heavy.docs.slice(-3), blackStool.docs.slice(-2), lowHb.docs.slice(-3), lowFerritin.docs.slice(-2),
      ), { reason: '多次乏力并伴有面色苍白、月经量多或血红蛋白偏低等线索，建议查血常规和铁代谢，并由医生寻找原因。' })
    },
  },
  {
    key: 'hyperglycemia-diabetes',
    condition: '糖代谢异常 / 糖尿病',
    patternTitle: '多饮多尿或体重下降，需排查血糖问题',
    department: '内分泌科',
    timeframe: '1–3 个月内',
    priority: 'routine',
    searchTerms: ['多饮', '口渴', '多尿', '尿多', '血糖', 'HbA1c', '糖化血红蛋白', '糖尿病'],
    prompt: '关注高血糖组合：多饮、多尿、口渴、不明原因体重下降、视物模糊、反复感染，以及空腹血糖/HbA1c 偏高；不把单次血糖偏高直接当糖尿病。',
    trigger(facts) {
      if (known(facts, this.key)) return null
      const thirst = group(facts, 'thirst')
      const polyuria = group(facts, 'polyuria')
      const weightLoss = group(facts, 'weightLoss')
      const blurred = group(facts, 'blurredVision')
      const glucose = lab(facts, 'highGlucose')
      const classic = thirst.count >= 1 && polyuria.count >= 1 && (weightLoss.count >= 1 || blurred.count >= 1 || glucose.present)
      const labPlus = glucose.present && (classic || thirst.count >= 1 || polyuria.count >= 1 || weightLoss.count >= 1)
      if (!classic && !labPlus) return null
      return seed(this.key, ['多饮/多尿', '血糖检查异常'], docIds(
        thirst.docs.slice(-3), polyuria.docs.slice(-3), weightLoss.docs.slice(-3), blurred.docs.slice(-2), glucose.docs.slice(-3),
      ), { reason: '记录中有口渴/多尿、体重下降或血糖偏高等线索，建议复查空腹血糖和糖化血红蛋白并由医生判断。' })
    },
  },
  {
    key: 'chronic-kidney-disease',
    condition: '慢性肾脏病',
    patternTitle: '泡沫尿/水肿伴血压或血糖异常，需留意肾脏',
    department: '肾内科',
    timeframe: '1–3 个月内',
    priority: 'routine',
    searchTerms: ['泡沫尿', '水肿', '浮肿', '肌酐', 'eGFR', '尿蛋白', '蛋白尿', '肾脏'],
    prompt: '关注慢性肾病组合：持续泡沫尿、眼睑/下肢水肿、夜尿增多，伴高血压、糖尿病，或肌酐/eGFR/尿蛋白异常；不把单次尿检异常直接当肾病。',
    trigger(facts) {
      if (known(facts, this.key)) return null
      const foamy = group(facts, 'foamyUrine')
      const edema = group(facts, 'edema')
      const kidneyLab = lab(facts, 'kidneyLab')
      const bp = lab(facts, 'highBloodPressure')
      const glucose = lab(facts, 'highGlucose')
      const symptom = foamy.count >= 1 || edema.count >= 1
      const combo = (symptom && (kidneyLab.present || bp.present || glucose.present)) || (kidneyLab.present && (foamy.count >= 1 || edema.count >= 1))
      if (!combo) return null
      return seed(this.key, ['泡沫尿或水肿', '血压/血糖或肾脏检查异常'], docIds(
        foamy.docs.slice(-3), edema.docs.slice(-3), kidneyLab.docs.slice(-3), bp.docs.slice(-2), glucose.docs.slice(-2),
      ), { reason: '泡沫尿/水肿与血压、血糖或肾功能检查异常同时出现，建议到肾内科复查尿常规、尿蛋白和肾功能。' })
    },
  },
  {
    key: 'depression-anxiety',
    condition: '抑郁 / 焦虑等情绪问题',
    patternTitle: '情绪低落伴睡眠或兴趣改变，持续存在需关注',
    department: '精神心理科 / 心理咨询',
    timeframe: '2 周内可先与全科或心理门诊聊聊',
    priority: 'watch',
    searchTerms: ['情绪低落', '兴趣减退', '焦虑', '抑郁', '失眠', '早醒', '心情'],
    prompt: '关注持续的情绪低落/兴趣减退/焦虑与睡眠、食欲、精力改变；单次心情不好不算。若提到自伤/自杀念头，按紧急情况处理。',
    trigger(facts) {
      if (known(facts, this.key)) return null
      const low = group(facts, 'lowMood')
      const anhedonia = group(facts, 'anhedonia')
      const sleep = group(facts, 'sleepIssues')
      const anxiety = group(facts, 'anxiety')
      const persistent = (low.count >= 2 && (anhedonia.count >= 1 || sleep.count >= 2 || anxiety.count >= 1))
        || (anhedonia.count >= 1 && low.count >= 1 && low.spanDays >= 14)
        || (low.spanDays >= 14 && sleep.count >= 2 && low.count >= 1)
      if (!persistent) return null
      return seed(this.key, ['持续情绪低落/兴趣减退', '睡眠或焦虑改变'], docIds(low.docs.slice(-4), anhedonia.docs.slice(-3), sleep.docs.slice(-3), anxiety.docs.slice(-3)), {
        priority: 'watch',
        reason: '情绪低落、兴趣减退或睡眠问题在多个日期反复出现，建议和全科医生或心理门诊聊聊，不必等到影响生活才求助。',
      })
    },
  },
  {
    key: 'inflammatory-bowel-disease',
    condition: '炎症性肠病（克罗恩病 / 溃疡性结肠炎）',
    patternTitle: '反复腹泻腹痛伴体重下降，需留意肠道慢性炎症',
    department: '消化内科',
    timeframe: '1–3 个月内',
    priority: 'routine',
    searchTerms: ['腹泻', '腹痛', '便血', '黏液便', '克罗恩', '溃疡性结肠炎', '体重下降', '贫血'],
    prompt: '关注炎症性肠病组合：反复腹泻/腹痛（尤其夜间或伴黏液血便）、体重下降、贫血、肛周病变、不明原因发热，或 CRP 升高；不把单次吃坏肚子当线索。',
    trigger(facts) {
      if (known(facts, this.key)) return null
      const diarrhea = group(facts, 'diarrhea')
      const pain = group(facts, 'abdominalPain')
      const blood = group(facts, 'bloodyStool')
      const weightLoss = group(facts, 'weightLoss')
      const anemia = lab(facts, 'lowHemoglobin')
      const crp = lab(facts, 'inflammatoryMarkers')
      const combo = diarrhea.count >= 2 && (pain.count >= 1 || blood.count >= 1 || weightLoss.count >= 1 || anemia.present || crp.present)
      if (!combo) return null
      return seed(this.key, ['反复腹泻/腹痛', '体重下降或炎症/贫血线索'], docIds(
        diarrhea.docs.slice(-4), pain.docs.slice(-3), blood.docs.slice(-2), weightLoss.docs.slice(-2), anemia.docs.slice(-2), crp.docs.slice(-2),
      ), { reason: '多次腹泻/腹痛并伴有体重下降、贫血或炎症指标线索，建议消化内科评估，不要只当普通肠胃不适。' })
    },
  },
]

export const CATALOG_BY_KEY = new Map(CLUE_CATALOG.map((entry) => [entry.key, entry]))

const ALIASES = new Map([
  ['axial-spondyloarthritis', ['axial-spondyloarthritis', 'ankylosing-spondylitis', 'spondyloarthritis', '强直性脊柱炎', '脊柱关节炎', '中轴型脊柱关节炎', '中轴性脊柱关节炎', '骶髂关节炎']],
  ['obstructive-sleep-apnea', ['obstructive-sleep-apnea', 'sleep-apnea', 'osa', '睡眠呼吸暂停', '阻塞性睡眠呼吸暂停', '打鼾']],
  ['thyroid-dysfunction', ['thyroid-dysfunction', 'hypothyroidism', 'hyperthyroidism', '甲状腺功能异常', '甲状腺功能减退', '甲减', '甲亢', '甲状腺']],
  ['iron-deficiency-anemia', ['iron-deficiency-anemia', 'anemia', '缺铁性贫血', '贫血', '铁缺乏']],
  ['hyperglycemia-diabetes', ['hyperglycemia-diabetes', 'diabetes', 'prediabetes', '糖尿病', '糖尿病前期', '糖代谢异常', '血糖异常']],
  ['chronic-kidney-disease', ['chronic-kidney-disease', 'ckd', '慢性肾脏病', '慢性肾病', '肾功能异常', '肾病']],
  ['depression-anxiety', ['depression-anxiety', 'depression', 'anxiety', '抑郁', '焦虑', '抑郁焦虑', '情绪障碍']],
  ['inflammatory-bowel-disease', ['inflammatory-bowel-disease', 'ibd', '炎症性肠病', '克罗恩病', '克罗恩', '溃疡性结肠炎']],
])

const ALIAS_TO_KEY = new Map()
for (const [key, aliases] of ALIASES) {
  for (const alias of aliases) ALIAS_TO_KEY.set(String(alias).toLowerCase(), key)
}

function slug(value) {
  return String(value ?? '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48)
}

/**
 * Normalize a model/legacy clue identity to a stable key. Catalog conditions
 * collapse synonyms (including Chinese names) so a reworded hypothesis does
 * not bypass a user's dismissal.
 * @param {unknown} rawKey
 * @param {unknown} [title]
 * @param {unknown} [condition]
 * @returns {string}
 */
export function resolveClueKey(rawKey, title = '', condition = '') {
  const raw = String(rawKey ?? '').trim().toLowerCase()
  if (raw.length > 0) {
    const exact = ALIAS_TO_KEY.get(raw)
    if (exact !== undefined) return exact
    if (raw.startsWith('other:') || raw.startsWith('deep:')) {
      const body = raw.slice(raw.indexOf(':') + 1)
      const normalized = slug(body)
      if (normalized.length >= 2) return `${raw.slice(0, raw.indexOf(':') + 1)}${normalized}`
    }
    const slugged = slug(raw)
    if (slugged.length >= 2 && !/[\u3400-\u9fff]/.test(raw)) {
      // Unknown English key: still try matching it as a full alias string below.
      const matched = matchText(raw)
      if (matched !== undefined) return matched
      return `other:${slugged}`
    }
  }
  const fromText = matchText(`${String(title ?? '')} ${String(condition ?? '')}`)
  if (fromText !== undefined) return fromText
  const source = String(rawKey || `${title} ${condition}`).trim() || 'unknown'
  return `other:${createHash('sha1').update(source).digest('hex').slice(0, 10)}`
}

function matchText(text) {
  const value = String(text ?? '').toLowerCase()
  if (value.length === 0) return undefined
  for (const entry of CLUE_CATALOG) {
    const aliases = ALIASES.get(entry.key) || []
    if (aliases.some((alias) => value.includes(String(alias).toLowerCase()))) return entry.key
  }
  return undefined
}

/** Resolve the catalog entry (if any) for a clue key. */
export function catalogFor(key) {
  return CATALOG_BY_KEY.get(key)
}

/**
 * Deterministically propose candidate directions from the fact profile.
 * @param {object} facts
 * @returns {object[]} candidate seeds with evidence ids
 */
export function triggerCatalog(facts) {
  const seeds = []
  for (const entry of CLUE_CATALOG) {
    try {
      const candidate = entry.trigger(facts)
      if (candidate === null || candidate === undefined) continue
      if (!Array.isArray(candidate.evidenceIds) || candidate.evidenceIds.length === 0) continue
      seeds.push({
        ...candidate,
        condition: entry.condition,
        department: entry.department,
        timeframe: entry.timeframe,
        prompt: entry.prompt,
        searchTerms: entry.searchTerms,
      })
    } catch {
      // A malformed fact profile must never break background inference.
    }
  }
  return seeds
}
