/**
 * Self-check for meal photo memory:
 *   - draft-then-save flow (analyze never enters the timeline),
 *   - nutrition normalization/totals/allergy hits/weekly summaries,
 *   - retention pruning (photos first, then detail; weekly snapshots stay),
 *   - API actions, photo route and visit-summary integration.
 */
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { HealthStore, localDate } from '../host/store.js'
import {
  HealthMeals,
  RETENTION_OPTIONS,
  allergyHits,
  buildMealHealthContext,
  mealPromptContext,
  mealVisitText,
  normalizeItems,
  summarizeMeals,
  totalsOf,
} from '../host/meals.js'
import { buildAdvicePayload } from '../host/llm.js'
import { createApiHandler } from '../host/api.js'

const failures = []
const check = (name, ok, detail = '') => {
  if (ok) console.log(`  ok  ${name}`)
  else { failures.push(name); console.log(`FAIL  ${name}${detail ? ` — ${detail}` : ''}`) }
}
const PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
const PNG_BYTES = Buffer.from(PNG_BASE64, 'base64')
const plusDays = (dateText, days) => {
  const date = new Date(`${dateText}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

function testPureFunctions() {
  console.log('pure helpers')
  const items = normalizeItems([
    { name: ' 米饭 ', portion: '1碗', ingredients: '大米', kcalMin: '200', kcalMax: '260', protein: '4.5', carbs: 45, fat: 0.5, sodium: '2', sugar: 0 },
    { name: '煎蛋', portion: '1个', kcalMin: 160, kcalMax: 90, protein: 6, carbs: 1, fat: 7, sodium: 180, sugar: 0 },
    { name: '   ' },
  ])
  check('normalizeItems trims, drops nameless rows and swaps inverted kcal range',
    items.length === 2 && items[0].name === '米饭' && items[0].ingredients[0] === '大米' && items[1].kcalMin === 90 && items[1].kcalMax === 160,
    JSON.stringify(items))
  const totals = totalsOf(items)
  check('totalsOf sums the nutrition fields', totals.kcalMin === 290 && totals.kcalMax === 420 && totals.protein === 10.5 && totals.sodium === 182, JSON.stringify(totals))
  const hits = allergyHits(normalizeItems([
    { name: '花生酱吐司', ingredients: ['面包', '花生酱'], kcalMin: 250, kcalMax: 300 },
    { name: '清炒时蔬', ingredients: ['青菜'], kcalMin: 60, kcalMax: 90 },
  ]), ['花生'])
  check('allergyHits matches food names and ingredient lists', hits.length === 1 && hits[0].item === '花生酱吐司' && hits[0].allergy === '花生', JSON.stringify(hits))
  check('RETENTION_OPTIONS exposes documented choices',
    RETENTION_OPTIONS.detailDays.includes(90) && RETENTION_OPTIONS.photoDays.includes(30) && RETENTION_OPTIONS.weeklyWeeks.includes(12))
  const stats = summarizeMeals([
    { date: '2026-12-28', mealType: 'lunch', items: [{ name: '米饭', kcalMin: 200, kcalMax: 260, protein: 4, carbs: 45, fat: 0.5, fiber: 0, sodium: 2, sugar: 0 }, { name: '咸菜', kcalMin: 20, kcalMax: 30, protein: 1, carbs: 2, fat: 0, fiber: 0, sodium: 2400, sugar: 0 }], totals: { kcalMin: 220, kcalMax: 290, protein: 5, carbs: 47, fat: 0.5, fiber: 0, sodium: 2402, sugar: 0 }, confidence: 'medium' },
    { date: '2026-12-28', mealType: 'snack', items: [{ name: '蛋糕', kcalMin: 300, kcalMax: 360, protein: 4, carbs: 40, fat: 15, fiber: 0, sodium: 100, sugar: 30 }], totals: { kcalMin: 300, kcalMax: 360, protein: 4, carbs: 40, fat: 15, fiber: 0, sodium: 100, sugar: 30 }, confidence: 'low' },
  ], { from: '2026-12-22', to: '2026-12-28', days: 7 })
  check('summarizeMeals counts meals/days, high sodium/sugar and low confidence',
    stats.mealCount === 2 && stats.recordedDays === 1 && stats.highSodiumCount === 1 && stats.highSugarCount === 1 && stats.lowConfidenceCount === 1 && stats.avgKcalPerDay === 585 && stats.avgKcalPerMeal === 293, JSON.stringify(stats))
  check('mealPromptContext carries profile and 7-day summary',
    mealPromptContext({ allergies: ['花生'], restrictions: [], goals: ['减脂'], conditions: [], notes: '' }, stats, '2026-12-28').includes('花生') && mealPromptContext({ allergies: ['花生'] }, stats, '2026-12-28').includes('2 餐'))
  check('mealVisitText renders a compact text block',
    mealVisitText(stats).includes('近7天') && mealVisitText(stats).includes('kcal/天') && mealVisitText(stats).includes('高钠餐次'))
  check('buildMealHealthContext mentions recorded conditions and advice',
    buildMealHealthContext({ person: { name: '测试' }, records: [], advice: { summary: '注意控糖' } }).includes('注意控糖'))
  const payload = buildAdvicePayload({ name: '测试', sex: 'male' }, { date: '2026-12-28', kind: 'checkup', indicators: [] }, [], '【近 7 天饮食】日均 600 kcal')
  check('buildAdvicePayload appends meal context', payload.includes('【近 7 天饮食】'))
}

function createAdvisorStub() {
  const calls = { analyze: 0, mealAdvice: 0, generateAdvice: [] }
  const stub = {
    calls,
    lastMealAdviceInput: null,
    async analyzeMealImage(input) {
      calls.analyze += 1
      check('analyzeMealImage receives profile and image metadata', Boolean(input?.mediaType === 'image/png' && input?.name === 'meal.png' && input?.date), JSON.stringify({ mediaType: input?.mediaType, name: input?.name }))
      return {
        mealType: 'lunch',
        note: '米饭和花生酱吐司',
        items: [
          { name: '米饭', portion: '1碗', ingredients: ['大米'], kcalMin: 200, kcalMax: 260, protein: 4.5, carbs: 45, fat: 0.5, fiber: 0.6, sodium: 2, sugar: 0 },
          { name: '花生酱吐司', portion: '1片', ingredients: ['面包', '花生酱'], kcalMin: 250, kcalMax: 320, protein: 9, carbs: 30, fat: 14, fiber: 2, sodium: 210, sugar: 5 },
        ],
        confidence: 'medium',
        uncertainties: ['份量按常见大小估算'],
        questions: ['吐司是否涂抹了黄油？'],
        model: 'stub/model',
      }
    },
    async generateMealAdvice(input) {
      calls.mealAdvice += 1
      stub.lastMealAdviceInput = input
      return {
        summary: '这一餐碳水较足，注意份量与搭配。',
        positives: ['有主食和蛋白质'],
        cautions: ['钠可能偏高'],
        suggestions: ['下一餐增加蔬菜'],
        basis: ['份量估算'],
        model: 'stub/model',
      }
    },
    async generateAdvice(input) {
      calls.generateAdvice.push(input)
      return { summary: 'stub advice', overallRiskLevel: 'low', systems: [], risks: [], diet: [], fitness: [], monitoring: [], trend: [] }
    },
  }
  return stub
}

async function testMealsCore() {
  console.log('meal draft, save, update, delete, pruning')
  const root = await mkdtemp(join(tmpdir(), 'hm-meals-core-'))
  try {
    const store = new HealthStore(root)
    await store.init()
    const person = await store.createPerson({ name: '饮食测试', sex: 'female', birthDate: '1990-01-01', heightCm: 165 })
    const advisor = createAdvisorStub()
    const meals = new HealthMeals({ store, advisor, config: () => ({}) })
    const today = '2026-12-28'

    const initial = await meals.state(person.id, { today })
    check('state starts with empty timeline and 7/30/90 summaries',
      initial.meals.length === 0 && initial.summaries[7].mealCount === 0 && initial.summaries[30].mealCount === 0 && initial.summaries[90].mealCount === 0)

    const draft = await meals.analyze(person.id, {
      image: { name: 'meal.png', mediaType: 'image/png', base64: PNG_BASE64 },
      date: today, mealType: 'lunch', note: '食堂午餐', today,
    })
    check('analyze returns an editable draft with items, questions and totals',
      typeof draft.draftId === 'string' && draft.items.length === 2 && draft.questions.length === 1 && draft.totals.kcalMin === 450, JSON.stringify(draft))
    const afterDraft = await meals.state(person.id, { today })
    check('analyze does NOT write a meal to the timeline', afterDraft.meals.length === 0)

    await meals.updateProfile(person.id, {
      profile: { allergies: ['花生'], restrictions: ['低糖'], goals: ['减脂'], conditions: ['血糖偏高'], notes: '夜间容易饿' },
      retention: { detailDays: 90, photoDays: 30, weeklyWeeks: 52 },
      today,
    })
    const saved = await meals.save(person.id, {
      draftId: draft.draftId, date: today, mealType: 'lunch', note: '食堂午餐',
      items: draft.items.map((item) => Object.assign({}, item)),
      confidence: draft.confidence, generateAdvice: true, today,
    })
    check('save commits a meal with totals, photo URL and generated advice',
      saved.meal?.id?.startsWith('m_') && saved.meal.items.length === 2 && saved.meal.photoUrl?.includes('/meal/photo/') && saved.advice?.summary?.includes('碳水') && advisor.calls.mealAdvice === 1,
      JSON.stringify(saved).slice(0, 500))
    check('advice injects an explicit allergy caution from the profile',
      saved.advice?.cautions?.some((text) => text.includes('过敏提醒') && text.includes('花生') && text.includes('花生酱吐司')), JSON.stringify(saved.advice))
    check('advisor receives profile and health context when generating meal advice',
      advisor.lastMealAdviceInput?.profile?.allergies?.includes('花生') && typeof advisor.lastMealAdviceInput?.healthContext === 'string' && advisor.lastMealAdviceInput?.meal?.items?.length === 2)

    const photo = await meals.readPhoto(person.id, saved.meal.id)
    check('readPhoto returns the saved PNG bytes', photo.mime === 'image/png' && Buffer.compare(Buffer.from(photo.data), PNG_BYTES) === 0)
    const draftFiles = await readdir(join(store.personDir(person.id), 'meals', 'drafts'))
    check('draft JSON and photo are cleaned up after save', draftFiles.length === 0, JSON.stringify(draftFiles))

    const updated = await meals.update(person.id, saved.meal.id, {
      items: [{ name: '米饭', portion: '半碗', kcalMin: 100, kcalMax: 130, protein: 2, carbs: 22, fat: 0.3, fiber: 0.3, sodium: 1, sugar: 0 }],
      note: '只吃了半碗', generateAdvice: true, today,
    })
    check('update replaces items, marks corrected true and regenerates advice',
      updated.meal?.corrected === true && updated.meal?.items?.length === 1 && updated.meal.totals.kcalMax === 130 && advisor.calls.mealAdvice === 2, JSON.stringify(updated).slice(0, 400))

    const stats = await meals.summary(person.id, { days: 7, today })
    check('summary counts the corrected meal inside the 7-day window',
      stats.mealCount === 1 && stats.avgKcalPerDay === 115 && stats.topItems.some((item) => item.name === '米饭'), JSON.stringify(stats))
    const context = await meals.promptContext(person.id, { today })
    check('promptContext includes profile and weekly intake', context.includes('花生') && context.includes('减脂') && context.includes('1 餐'), context)
    const weekly = await meals.weeklyReview(person.id, { weekStart: '2026-12-28', today })
    check('weeklyReview stores a review on the week snapshot', weekly.review?.summary?.includes('碳水') && weekly.state.weekly.some((week) => week.weekStart === '2026-12-28' && week.review?.summary), JSON.stringify(weekly).slice(0, 400))

    const manual = await meals.save(person.id, {
      date: today, mealType: 'snack', note: '坚果',
      items: [{ name: '花生', portion: '一小把', kcalMin: 160, kcalMax: 200, protein: 7, carbs: 5, fat: 14, fiber: 2, sodium: 1, sugar: 1 }],
      generateAdvice: true, today,
    })
    check('manual save creates a second meal without a photo',
      manual.meal?.photoUrl === null && manual.meal?.mealType === 'snack' && manual.advice?.cautions?.some((text) => text.includes('过敏提醒')), JSON.stringify(manual.meal).slice(0, 300))

    const deleted = await meals.delete(person.id, manual.meal.id)
    check('delete removes the manual meal and updates state', deleted.deleted === true && deleted.state.meals.length === 1)

    const photoExpired = await meals.state(person.id, { today: plusDays(today, 31) })
    const keptAfterPhotoExpiry = photoExpired.meals[0]
    check('after photo retention (30d) the photo is removed but detail is kept and marked photoExpired',
      keptAfterPhotoExpiry?.photoExpired === true && keptAfterPhotoExpiry?.photoUrl === null && keptAfterPhotoExpiry?.items?.length === 1)
    let photoStatus = 0
    try { await meals.readPhoto(person.id, saved.meal.id) } catch (error) { photoStatus = error.statusCode }
    check('readPhoto returns 404 after photo expiry', photoStatus === 404)

    const detailExpired = await meals.state(person.id, { today: plusDays(today, 91) })
    check('after detail retention (90d) the meal timeline is cleared',
      detailExpired.meals.length === 0 && detailExpired.summaries[7].mealCount === 0)
    const snapshots = detailExpired.weekly.filter((week) => week.mealCount > 0)
    check('weekly snapshots survive after detail expiry and keep their stored review',
      snapshots.length >= 1 && snapshots.some((week) => typeof week.review?.summary === 'string' && week.review.summary.includes('碳水')), JSON.stringify(detailExpired.weekly))
    const photoFiles = await readdir(join(store.personDir(person.id), 'meals', 'photos'))
    check('expired photo files are deleted from disk', photoFiles.length === 0, JSON.stringify(photoFiles))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

async function testApiIntegration() {
  console.log('API and visit-summary integration')
  const root = await mkdtemp(join(tmpdir(), 'hm-meals-api-'))
  let server
  try {
    const store = new HealthStore(root)
    await store.init()
    const person = await store.createPerson({ name: '接口测试', sex: 'male', birthDate: '1988-03-02', heightCm: 172 })
    const advisor = createAdvisorStub()
    const meals = new HealthMeals({ store, advisor, config: () => ({}) })
    const handler = createApiHandler({ store, advisor, config: () => ({}), meals })
    server = createServer((request, response) => { void handler(request, response) })
    await new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', resolve)
    })
    const { port } = server.address()
    const base = `http://127.0.0.1:${port}/health-manager/api`
    const post = async (action, payload = {}) => {
      const response = await fetch(base, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action, ...payload }),
      })
      const raw = await response.text()
      let json
      try { json = JSON.parse(raw) } catch { json = undefined }
      return { status: response.status, raw, json }
    }
    const today = localDate()

    const initial = await post('meal.state', { personId: person.id })
    check('meal.state endpoint returns panel state', initial.status === 200 && Array.isArray(initial.json?.data?.meals) && Array.isArray(initial.json.data.mealTypes))
    const invalidPhoto = await post('meal.analyze', { personId: person.id, image: { name: 'x.gif', mediaType: 'image/gif', base64: 'R0lGODlh' }, date: today })
    check('meal.analyze rejects unsupported image types with 400', invalidPhoto.status === 400 && invalidPhoto.json?.ok === false)
    const analyzed = await post('meal.analyze', { personId: person.id, image: { name: 'meal.png', mediaType: 'image/png', base64: PNG_BASE64 }, date: today, mealType: 'lunch', note: '记录' })
    const draft = analyzed.json?.data?.draft
    check('meal.analyze endpoint returns draft only', analyzed.status === 200 && typeof draft?.draftId === 'string' && draft.items.length === 2)
    const beforeSave = await post('meal.state', { personId: person.id })
    check('API draft is not yet in timeline', beforeSave.json?.data?.meals?.length === 0)
    const saved = await post('meal.save', {
      personId: person.id, draftId: draft.draftId, date: today, mealType: 'lunch', note: '记录',
      items: draft.items.map((item) => Object.assign({}, item)), confidence: draft.confidence, generateAdvice: true,
    })
    const mealId = saved.json?.data?.meal?.id
    check('meal.save endpoint persists meal and returns advice/state',
      saved.status === 200 && typeof mealId === 'string' && saved.json.data.meal.photoUrl && saved.json.data.state.meals.length === 1 && saved.json.data.advice?.summary, saved.raw.slice(0, 300))
    const photoResponse = await fetch(`http://127.0.0.1:${port}${saved.json.data.meal.photoUrl}`)
    const photoBytes = Buffer.from(await photoResponse.arrayBuffer())
    check('meal photo route serves the stored image', photoResponse.status === 200 && photoResponse.headers.get('content-type') === 'image/png' && Buffer.compare(photoBytes, PNG_BYTES) === 0)
    const traversal = await fetch(`http://127.0.0.1:${port}/health-manager/api/meal/photo/${person.id}/..%2F..%2Fhealth.json`)
    check('meal photo route rejects invalid meal ids', traversal.status === 400 || traversal.status === 404)
    const profile = await post('meal.profile.update', { personId: person.id, profile: { allergies: ['花生'], goals: ['控糖'] }, retention: { detailDays: 90, photoDays: 30, weeklyWeeks: 12 } })
    check('meal.profile.update persists profile and retention', profile.status === 200 && profile.json?.data?.profile?.allergies?.[0] === '花生' && profile.json.data.retention.detailDays === 90)
    const edited = await post('meal.update', { personId: person.id, mealId, patch: { items: [{ name: '燕麦粥', portion: '1碗', kcalMin: 150, kcalMax: 200, protein: 5, carbs: 30, fat: 2, fiber: 3, sodium: 20, sugar: 1 }], note: '改成了燕麦粥' }, generateAdvice: false })
    check('meal.update supports flat patch items and note', edited.status === 200 && edited.json?.data?.meal?.corrected === true && edited.json.data.meal.note === '改成了燕麦粥', edited.raw.slice(0, 300))
    const summary = await post('meal.summary', { personId: person.id, days: 7 })
    check('meal.summary endpoint returns window stats', summary.status === 200 && summary.json?.data?.mealCount === 1)
    const weekly = await post('meal.weeklyReview', { personId: person.id })
    check('meal.weeklyReview endpoint returns generated review', weekly.status === 200 && typeof weekly.json?.data?.review?.summary === 'string')
    const exported = await post('summary.export', { personId: person.id, days: 30 })
    check('summary.export includes meal section and intake text',
      exported.status === 200 && exported.json?.data?.markdown?.includes('## 近期饮食概况') && exported.json.data.markdown.includes('近 30 天') && exported.json.data.markdown.includes('餐'),
      exported.json?.data?.markdown?.slice(0, 600))
    const added = await post('record.add', { personId: person.id, kind: 'checkup', date: today, generateAdvice: false, indicators: [{ name: '收缩压', value: '150', unit: 'mmHg' }] })
    const advice = await post('advice.generate', { personId: person.id, recordId: added.json?.data?.record?.id })
    const lastAdviceInput = advisor.calls.generateAdvice.at(-1)
    check('record advice generation includes meal context', advice.status === 200 && typeof lastAdviceInput?.mealContext === 'string' && lastAdviceInput.mealContext.includes('餐'), JSON.stringify({ status: advice.status, context: lastAdviceInput?.mealContext }))
    const removed = await post('meal.delete', { personId: person.id, mealId })
    check('meal.delete endpoint removes meal and updates state', removed.status === 200 && removed.json?.data?.deleted === true && removed.json.data.state.meals.length === 0)
  } finally {
    if (server !== undefined) await new Promise((resolve) => server.close(resolve))
    await rm(root, { recursive: true, force: true })
  }
}

async function main() {
  testPureFunctions()
  await testMealsCore()
  await testApiIntegration()
  if (failures.length > 0) {
    console.error(`\nFAILED ${failures.length} checks:`)
    for (const name of failures) console.error(`  - ${name}`)
    process.exit(1)
  }
  console.log('\nALL PASS')
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
