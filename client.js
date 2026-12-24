/**
 * Client half of the health-manager bundle: one sidebar entry and one main
 * panel. Plain browser ESM (no build step) that registers through the slot
 * service and talks to the Host route at /health-manager/api.
 *
 * Layout: member list on the left; the selected member's overview, history and
 * latest pushed advice on the right. Report imports are two steps: the model
 * recognizes the report, the panel shows an editable draft, and only an explicit
 * save writes the health JSON and pushes that update's advice.
 */
window.__ModuleLoader__.load({
  id: 'dsh-plugin-health-manager',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useCallback, useRef } = React

    const PANEL_ID = 'health-manager'
    const API = '/health-manager/api'

    // ---------------------------------------------------------------- styles
    const C = {
      bg: 'var(--dsw-alias-bg-base)',
      layer: 'var(--dsw-alias-bg-layer-1)',
      layer2: 'var(--dsw-alias-bg-layer-2)',
      overlay: 'var(--dsw-alias-bg-overlay)',
      border: 'var(--dsw-alias-border-l1)',
      border2: 'var(--dsw-alias-border-l2)',
      text: 'var(--dsw-alias-label-primary)',
      sub: 'var(--dsw-alias-label-secondary)',
      brand: 'var(--dsw-alias-brand-primary)',
      ok: 'var(--dsw-alias-state-success-primary)',
      warn: 'var(--dsw-alias-state-warn-primary)',
      err: 'var(--dsw-alias-state-error-primary)',
      idle: 'var(--dsw-alias-state-idle-primary)',
      sidebar: 'var(--dsw-specific-sidebar-fill)',
    }

    const S = {
      page: { display: 'flex', width: '100%', height: '100%', minWidth: 0, minHeight: 0, overflow: 'hidden', color: C.text, background: C.bg, fontSize: 13, lineHeight: 1.55 },
      aside: { display: 'flex', flexDirection: 'column', width: 240, flexShrink: 0, borderRight: `1px solid ${C.border}`, background: C.sidebar, minHeight: 0 },
      asideHead: { padding: '18px 16px 10px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
      asideTitle: { fontSize: 15, fontWeight: 600 },
      asideList: { flex: 1, minHeight: 0, overflow: 'auto', padding: '0 8px 12px' },
      member: (active) => ({
        display: 'block', width: '100%', textAlign: 'left', cursor: 'pointer', border: '1px solid transparent',
        borderRadius: 8, padding: '8px 10px', marginBottom: 2, background: active ? C.layer2 : 'transparent', color: C.text,
        font: 'inherit', outline: 'none',
      }),
      memberName: { display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, fontSize: 13 },
      memberMeta: { color: C.sub, fontSize: 11, marginTop: 2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
      main: { flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column' },
      header: { padding: '16px 24px 10px', borderBottom: `1px solid ${C.border}`, display: 'flex', alignItems: 'flex-start', gap: 16, flexWrap: 'wrap' },
      h1: { fontSize: 18, fontWeight: 600, margin: 0 },
      metaRow: { display: 'flex', gap: 12, color: C.sub, fontSize: 12, flexWrap: 'wrap' },
      toolbar: { display: 'flex', gap: 8, flexWrap: 'wrap' },
      scroll: { flex: 1, minHeight: 0, overflow: 'auto' },
      content: { maxWidth: 960, margin: '0 auto', padding: '18px 24px 48px' },
      tabs: { display: 'flex', flexWrap: 'wrap', gap: 4, borderBottom: `1px solid ${C.border}`, padding: '0 24px' },
      tab: (active) => ({ padding: '9px 14px', cursor: 'pointer', border: 'none', background: 'transparent', color: active ? C.text : C.sub, font: 'inherit', fontWeight: active ? 600 : 400, borderBottom: active ? `2px solid ${C.brand}` : '2px solid transparent', marginBottom: -1 }),
      card: { border: `1px solid ${C.border}`, borderRadius: 10, background: C.layer, padding: 16, marginBottom: 14 },
      cardHead: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 10 },
      cardTitle: { fontSize: 14, fontWeight: 600 },
      muted: { color: C.sub, fontSize: 12 },
      btn: (kind) => ({
        display: 'inline-flex', alignItems: 'center', gap: 5, padding: '5px 12px', borderRadius: 7, cursor: 'pointer', font: 'inherit', fontSize: 12,
        border: `1px solid ${kind === 'primary' ? 'transparent' : C.border2}`,
        background: kind === 'primary' ? C.brand : kind === 'danger' ? 'transparent' : 'transparent',
        color: kind === 'primary' ? '#fff' : kind === 'danger' ? C.err : C.text,
        opacity: 1,
      }),
      btnSmall: { padding: '2px 8px', fontSize: 11, borderRadius: 6 },
      input: { width: '100%', boxSizing: 'border-box', padding: '6px 9px', borderRadius: 7, border: `1px solid ${C.border2}`, background: C.layer2, color: C.text, font: 'inherit', fontSize: 12, outline: 'none' },
      label: { display: 'block', fontSize: 11, color: C.sub, margin: '8px 0 3px' },
      row: { display: 'flex', gap: 8, alignItems: 'center' },
      grid2: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0 12px' },
      grid3: { display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '0 12px' },
      stats: { display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 10, marginBottom: 14 },
      stat: { border: `1px solid ${C.border}`, borderRadius: 9, background: C.layer, padding: '10px 12px' },
      statLabel: { color: C.sub, fontSize: 11 },
      statValue: { fontSize: 15, fontWeight: 600, marginTop: 2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
      table: { width: '100%', borderCollapse: 'collapse', fontSize: 12 },
      th: { textAlign: 'left', color: C.sub, fontWeight: 500, padding: '6px 8px', borderBottom: `1px solid ${C.border}`, whiteSpace: 'nowrap' },
      td: { padding: '6px 8px', borderBottom: `1px solid ${C.border}`, verticalAlign: 'top' },
      chip: (tone) => ({
        display: 'inline-flex', alignItems: 'center', padding: '1px 7px', borderRadius: 999, fontSize: 11, lineHeight: 1.6,
        background: tone === 'err' ? 'color-mix(in srgb, ' + C.err + ' 14%, transparent)' : tone === 'warn' ? 'color-mix(in srgb, ' + C.warn + ' 16%, transparent)' : tone === 'ok' ? 'color-mix(in srgb, ' + C.ok + ' 14%, transparent)' : tone === 'brand' ? 'color-mix(in srgb, ' + C.brand + ' 14%, transparent)' : C.layer2,
        color: tone === 'err' ? C.err : tone === 'warn' ? C.warn : tone === 'ok' ? C.ok : tone === 'brand' ? C.brand : C.sub,
        border: `1px solid ${tone === 'err' ? 'transparent' : 'transparent'}`,
      }),
      overlay: { position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.38)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 24 },
      dialog: { width: 'min(760px, 100%)', maxHeight: '86vh', overflow: 'auto', background: C.layer, border: `1px solid ${C.border2}`, borderRadius: 12, padding: 20, boxShadow: '0 12px 40px rgba(0,0,0,0.28)' },
      dialogHead: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 12 },
      dialogTitle: { fontSize: 15, fontWeight: 600 },
      close: { border: 'none', background: 'transparent', color: C.sub, cursor: 'pointer', fontSize: 18, lineHeight: 1, padding: 2 },
      notice: (kind) => ({ position: 'fixed', top: 16, left: '50%', transform: 'translateX(-50%)', zIndex: 1200, padding: '8px 16px', borderRadius: 8, fontSize: 12, color: '#fff', background: kind === 'err' ? C.err : C.ok, boxShadow: '0 6px 20px rgba(0,0,0,0.25)', maxWidth: '70vw' }),
      busy: { position: 'fixed', bottom: 22, right: 24, zIndex: 1200, display: 'flex', alignItems: 'center', gap: 8, padding: '8px 14px', borderRadius: 999, background: C.overlay, border: `1px solid ${C.border2}`, color: C.text, fontSize: 12, boxShadow: '0 8px 26px rgba(0,0,0,0.25)' },
      adviceSectionTitle: { fontSize: 12, fontWeight: 600, color: C.sub, margin: '12px 0 6px' },
      listItem: { display: 'flex', gap: 10, alignItems: 'flex-start', padding: '7px 0', borderBottom: `1px solid ${C.border}` },
      dot: (color) => ({ width: 6, height: 6, borderRadius: 6, background: color, marginTop: 6, flexShrink: 0 }),
      empty: { padding: '48px 24px', textAlign: 'center', color: C.sub },
      link: { color: C.brand, cursor: 'pointer', textDecoration: 'none', fontSize: 12 },
      warnBox: { border: `1px solid ${C.warn}`, background: 'color-mix(in srgb, ' + C.warn + ' 8%, transparent)', borderRadius: 8, padding: '8px 10px', fontSize: 12, marginBottom: 10, color: C.text },
    }

    // ------------------------------------------------------------------ api
    async function api(action, payload) {
      const response = await fetch(API, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action, ...(payload || {}) }),
      })
      let body
      try {
        body = await response.json()
      } catch {
        throw new Error(`请求失败（HTTP ${response.status}）`)
      }
      if (!body || body.ok !== true) throw new Error((body && body.error && body.error.message) || `请求失败（HTTP ${response.status}）`)
      return body.data
    }

    async function uploadPdf(personId, file, date) {
      const response = await fetch(`${API}/upload`, {
        method: 'POST',
        headers: {
          'content-type': file.type || 'application/octet-stream',
          'x-hm-person': personId,
          'x-hm-filename': encodeURIComponent(file.name),
          ...(date ? { 'x-hm-date': date } : {}),
        },
        body: file,
      })
      const body = await response.json()
      if (!body || body.ok !== true) throw new Error((body && body.error && body.error.message) || '上传识别失败')
      return body.data
    }

    function readFileText(file) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result || ''))
        reader.onerror = () => reject(new Error('读取文件失败'))
        reader.readAsText(file, 'utf-8')
      })
    }

    /** Downscale a photo to a bounded JPEG so the model request stays small. */
    async function imageForModel(file) {
      const bitmap = await createImageBitmap(file)
      const maxEdge = 1600
      const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height))
      const width = Math.max(1, Math.round(bitmap.width * scale))
      const height = Math.max(1, Math.round(bitmap.height * scale))
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const context = canvas.getContext('2d')
      context.fillStyle = '#ffffff'
      context.fillRect(0, 0, width, height)
      context.drawImage(bitmap, 0, 0, width, height)
      bitmap.close?.()
      const dataUrl = canvas.toDataURL('image/jpeg', 0.82)
      return { name: file.name || 'report.jpg', mediaType: 'image/jpeg', base64: dataUrl.slice(dataUrl.indexOf(',') + 1) }
    }

    // ------------------------------------------------- memory & hypothesis helpers
    const MEMORY_MAX_RECORD_SECONDS = 100
    const MEMORY_TARGET_RATE = 16000
    const MEMORY_TIMELINE_LIMIT = 100
    const MEMORY_CATEGORY_LABELS = {
      symptom: '症状/不适',
      medication: '用药',
      clinician: '医生/就诊',
      test: '检查/指标',
      wearable: '手环/设备',
      lifestyle: '生活/习惯',
      mood: '情绪/睡眠',
      other: '其他',
    }
    const MEMORY_AUDIO_EXTENSIONS = /\.(wav|mp3|m4a|webm|ogg|oga|flac|aac|opus)$/i
    const HYPOTHESIS_FEEDBACK = [
      { value: 'helpful', label: '符合我的情况' },
      { value: 'not-relevant', label: '不太对' },
      { value: 'doctor-confirmed', label: '医生已确认' },
      { value: 'ruled-out', label: '已排除' },
    ]

    /** Normalize an API list field that may be missing or a single value. */
    function asArray(value) {
      if (Array.isArray(value)) return value
      if (value === undefined || value === null || value === '') return []
      return [value]
    }

    /** Coerce one list entry (string or object) to readable text. */
    function itemText(item) {
      if (item === undefined || item === null) return ''
      if (typeof item === 'string') return item
      if (typeof item === 'number' || typeof item === 'boolean') return String(item)
      if (typeof item === 'object') {
        const value = item.text || item.label || item.name || item.title || item.quote || item.detail || item.value
        if (value !== undefined && value !== null && String(value).length > 0) return String(value)
        if (Array.isArray(item.items)) return item.items.map(itemText).filter(Boolean).join('；')
        return ''
      }
      return String(item)
    }

    /** Short local timestamp for labels, without timezone conversion surprises. */
    function formatStamp(value) {
      if (value === undefined || value === null || value === '') return ''
      if (typeof value === 'string') {
        const text = value.trim()
        if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text
        if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(text) && !/(Z|[+-]\d\d:?\d\d)$/.test(text)) return text.replace('T', ' ').slice(0, 19)
        const parsed = Date.parse(text)
        if (Number.isFinite(parsed)) return formatStamp(new Date(parsed))
        return text.slice(0, 40)
      }
      const date = value instanceof Date ? value : new Date(value)
      if (Number.isNaN(date.getTime())) return ''
      const pad = (number) => String(number).padStart(2, '0')
      return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
    }

    function formatClock(seconds) {
      const total = Math.max(0, Math.floor(Number(seconds) || 0))
      return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
    }

    function memoryCategoryLabel(categories, key) {
      const hit = Array.isArray(categories) ? categories.find((item) => item && item.key === key) : undefined
      if (hit && hit.label) return String(hit.label)
      return MEMORY_CATEGORY_LABELS[key] || String(key || '其他')
    }

    function memoryCategoryTone(category) {
      return category === 'symptom' ? 'warn'
        : category === 'mood' ? 'warn'
          : category === 'medication' ? 'brand'
            : category === 'clinician' ? 'brand'
              : (category === 'test' || category === 'lifestyle') ? 'ok'
                : 'idle'
    }

    function sourceKindLabel(kind) {
      return kind === 'voice' ? '语音' : kind === 'image' ? '图片' : kind === 'pdf' ? 'PDF' : kind === 'text' ? '文本' : kind === 'wearable' ? '手环' : '文件'
    }

    function memoryFileUrl(personId, blobId) {
      return `${API}/memory/file/${encodeURIComponent(personId)}/${encodeURIComponent(blobId)}`
    }

    function isAudioFile(file) {
      const name = String((file && file.name) || '')
      const type = String((file && file.type) || '').toLowerCase()
      return type.startsWith('audio/') || MEMORY_AUDIO_EXTENSIONS.test(name)
    }

    /** Best-effort MIME type for a picked file (some browsers leave File.type empty). */
    function memoryFileMime(file) {
      const type = String((file && file.type) || '').toLowerCase()
      if (type.length > 0) return file.type
      const name = String((file && file.name) || '').toLowerCase()
      if (name.endsWith('.pdf')) return 'application/pdf'
      if (name.endsWith('.md')) return 'text/markdown; charset=utf-8'
      if (name.endsWith('.txt')) return 'text/plain; charset=utf-8'
      if (name.endsWith('.csv')) return 'text/csv; charset=utf-8'
      if (name.endsWith('.json')) return 'application/json; charset=utf-8'
      if (name.endsWith('.png')) return 'image/png'
      if (/\.jpe?g$/.test(name)) return 'image/jpeg'
      if (name.endsWith('.webp')) return 'image/webp'
      if (name.endsWith('.gif')) return 'image/gif'
      if (name.endsWith('.bmp')) return 'image/bmp'
      if (name.endsWith('.mp3')) return 'audio/mpeg'
      if (name.endsWith('.m4a')) return 'audio/mp4'
      if (name.endsWith('.webm')) return 'audio/webm'
      if (/\.(ogg|oga)$/.test(name)) return 'audio/ogg'
      if (name.endsWith('.wav')) return 'audio/wav'
      return 'application/octet-stream'
    }

    /** Downmix channels to mono and linearly resample to 16 kHz. */
    function resampleToMono16k(channels, sampleRate, targetRate = MEMORY_TARGET_RATE) {
      const list = Array.isArray(channels) ? channels : channels ? [channels] : []
      if (list.length === 0) return new Float32Array(0)
      let length = Infinity
      for (const channel of list) length = Math.min(length, channel && channel.length ? channel.length : 0)
      if (!Number.isFinite(length) || length <= 0) return new Float32Array(0)
      const mono = new Float32Array(length)
      for (const channel of list) {
        for (let index = 0; index < length; index += 1) mono[index] += channel[index] / list.length
      }
      const rate = Number(sampleRate) > 0 ? Number(sampleRate) : targetRate
      if (rate === targetRate) return mono
      const outputLength = Math.max(1, Math.round((length * targetRate) / rate))
      const output = new Float32Array(outputLength)
      for (let index = 0; index < outputLength; index += 1) {
        const position = (index * rate) / targetRate
        const left = Math.floor(position)
        const fraction = position - left
        const a = mono[Math.min(left, length - 1)] || 0
        const b = mono[Math.min(left + 1, length - 1)] || 0
        output[index] = a + (b - a) * fraction
      }
      return output
    }

    /** Encode mono float samples as a 16-bit PCM WAV with a 44-byte header. */
    function encodeWav16kMono(samples, sampleRate = MEMORY_TARGET_RATE) {
      const frames = samples.length
      const buffer = new ArrayBuffer(44 + frames * 2)
      const view = new DataView(buffer)
      const writeText = (offset, text) => {
        for (let index = 0; index < text.length; index += 1) view.setUint8(offset + index, text.charCodeAt(index))
      }
      writeText(0, 'RIFF')
      view.setUint32(4, 36 + frames * 2, true)
      writeText(8, 'WAVE')
      writeText(12, 'fmt ')
      view.setUint32(16, 16, true)
      view.setUint16(20, 1, true)
      view.setUint16(22, 1, true)
      view.setUint32(24, sampleRate, true)
      view.setUint32(28, sampleRate * 2, true)
      view.setUint16(32, 2, true)
      view.setUint16(34, 16, true)
      writeText(36, 'data')
      view.setUint32(40, frames * 2, true)
      for (let index = 0; index < frames; index += 1) {
        const value = Math.max(-1, Math.min(1, Number(samples[index]) || 0))
        view.setInt16(44 + index * 2, Math.round(value < 0 ? value * 0x8000 : value * 0x7fff), true)
      }
      return new Blob([buffer], { type: 'audio/wav' })
    }

    function blobToArrayBuffer(blob) {
      if (blob && typeof blob.arrayBuffer === 'function') return blob.arrayBuffer()
      return new Promise((resolve, reject) => {
        try {
          const reader = new FileReader()
          reader.onload = () => resolve(reader.result)
          reader.onerror = () => reject(new Error('读取音频数据失败'))
          reader.readAsArrayBuffer(blob)
        } catch (error) {
          reject(error instanceof Error ? error : new Error('读取音频数据失败'))
        }
      })
    }

    /**
     * Decode any browser-supported audio blob, downmix + resample it and
     * return a 16 kHz mono 16-bit PCM WAV blob for the Host speech service.
     * The temporary AudioContext is always closed before returning.
     */
    async function audioBlobToWav(blob) {
      const AudioCtor = (typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext)) || (typeof globalThis !== 'undefined' && (globalThis.AudioContext || globalThis.webkitAudioContext))
      if (typeof AudioCtor !== 'function') throw new Error('当前浏览器不支持音频解码（缺少 AudioContext）')
      const context = new AudioCtor()
      try {
        const bytes = await blobToArrayBuffer(blob)
        const decoded = await new Promise((resolve, reject) => {
          let settled = false
          const done = (value) => { if (!settled) { settled = true; resolve(value) } }
          const fail = (error) => { if (!settled) { settled = true; reject(error instanceof Error ? error : new Error('音频解码失败')) } }
          try {
            const maybe = context.decodeAudioData(bytes, done, fail)
            if (maybe && typeof maybe.then === 'function') maybe.then(done, fail)
          } catch (error) {
            fail(error)
          }
        })
        const channels = []
        for (let index = 0; index < decoded.numberOfChannels; index += 1) channels.push(decoded.getChannelData(index))
        const samples = resampleToMono16k(channels, decoded.sampleRate, MEMORY_TARGET_RATE)
        if (samples.length === 0) throw new Error('音频内容为空')
        return encodeWav16kMono(samples, MEMORY_TARGET_RATE)
      } finally {
        try { if (context && typeof context.close === 'function') await context.close() } catch {}
      }
    }

    /** Upload one binary attachment or converted voice WAV to the memory ingest route. */
    async function uploadMemoryBlob(personId, blob, fileName, mime, kind, date) {
      const headers = {
        'content-type': mime || 'application/octet-stream',
        'x-hm-person': personId,
        'x-hm-kind': kind || 'file',
        'x-hm-filename': encodeURIComponent(fileName || 'attachment'),
        'x-hm-language': 'zh',
      }
      if (date) headers['x-hm-date'] = date
      let response
      try {
        response = await fetch(`${API}/memory/upload`, { method: 'POST', headers, body: blob })
      } catch (failure) {
        throw new Error(`无法连接插件服务：${(failure && failure.message) || '网络错误'}`)
      }
      let body = null
      try {
        body = await response.json()
      } catch {
        throw new Error(`上传失败（HTTP ${response.status}）`)
      }
      if (!body || body.ok !== true) throw new Error((body && body.error && body.error.message) || `上传失败（HTTP ${response.status}）`)
      return body.data || {}
    }

    // ---------------------------------------------- hypothesis display helpers
    function urgencyInfo(urgency) {
      if (urgency === 'emergency') return { label: '立即就医', tone: 'err', color: C.err, rank: 0 }
      if (urgency === 'urgent') return { label: '尽快就医', tone: 'warn', color: C.warn, rank: 1 }
      if (urgency === 'see-doctor') return { label: '建议就诊', tone: 'brand', color: C.brand, rank: 2 }
      if (urgency === 'self-monitor') return { label: '观察记录', tone: 'ok', color: C.ok, rank: 3 }
      if (urgency === 'insufficient') return { label: '信息不足', tone: 'idle', color: C.idle, rank: 4 }
      return { label: '待评估', tone: 'idle', color: C.idle, rank: 5 }
    }

    function confidenceLabel(confidence) {
      return confidence === 'high' ? '高' : confidence === 'moderate' ? '中' : confidence === 'low' ? '低' : '未标注'
    }

    function hypothesisStatusInfo(status) {
      if (status === 'supported') return { label: '有证据支持', tone: 'ok' }
      if (status === 'dismissed') return { label: '已忽略', tone: 'idle' }
      if (status === 'doctor-confirmed') return { label: '医生已确认', tone: 'ok' }
      if (status === 'ruled-out') return { label: '已排除', tone: 'idle' }
      return { label: '新发现', tone: 'brand' }
    }

    function nextStepTypeLabel(type) {
      return type === 'test' ? '建议检查' : type === 'doctor' ? '就医/咨询' : type === 'monitor' ? '监测记录' : type === 'lifestyle' ? '生活方式' : '下一步'
    }

    function feedbackLabel(value) {
      const hit = HYPOTHESIS_FEEDBACK.find((item) => item.value === value)
      return hit ? hit.label : String(value || '')
    }

    function feedbackNoticeText(value) {
      return value === 'helpful' ? '已记录反馈：符合我的情况'
        : value === 'not-relevant' ? '已记录反馈：不太对'
          : value === 'doctor-confirmed' ? '已记录反馈：医生已确认'
            : value === 'ruled-out' ? '已记录反馈：已排除'
              : '已记录反馈'
    }

    /** The API may echo feedback as a string or as an object with a value. */
    function hypothesisFeedbackValue(hypothesis) {
      const raw = hypothesis && hypothesis.feedback
      if (!raw) return ''
      if (typeof raw === 'string') return raw
      if (typeof raw === 'object') {
        const value = raw.value || raw.choice || raw.feedback || raw.kind || ''
        return typeof value === 'string' ? value : ''
      }
      return ''
    }

    function feedbackOptionActive(option, hypothesis, value) {
      if (option === 'helpful') return value === 'helpful'
      if (option === 'not-relevant') return value === 'not-relevant' || ((!value || value === 'not-relevant') && hypothesis && hypothesis.status === 'dismissed')
      if (option === 'doctor-confirmed') return value === 'doctor-confirmed' || ((!value || value === 'doctor-confirmed') && hypothesis && hypothesis.status === 'doctor-confirmed')
      if (option === 'ruled-out') return value === 'ruled-out' || ((!value || value === 'ruled-out') && hypothesis && hypothesis.status === 'ruled-out')
      return false
    }

    function normalizeEvidence(item) {
      if (item === undefined || item === null) return { id: '', quote: '', date: '', label: '', kind: '' }
      if (typeof item === 'string') return { id: '', quote: item, date: '', label: '', kind: '' }
      if (typeof item !== 'object') return { id: '', quote: String(item), date: '', label: '', kind: '' }
      return {
        id: item.id ? String(item.id) : '',
        quote: typeof item.quote === 'string' ? item.quote : typeof item.text === 'string' ? item.text : '',
        date: typeof item.date === 'string' ? item.date : '',
        label: typeof item.label === 'string' ? item.label : typeof item.title === 'string' ? item.title : '',
        kind: item.kind === 'record' ? 'record' : item.kind === 'memory' ? 'memory' : (item.kind ? String(item.kind) : ''),
      }
    }

    function evidenceKindLabel(kind) {
      return kind === 'record' ? '健康记录' : kind === 'memory' ? '长期记忆' : ''
    }

    function sortHypotheses(list) {
      return asArray(list)
        .filter((item) => item && typeof item === 'object')
        .slice()
        .sort((left, right) => urgencyInfo(left.urgency).rank - urgencyInfo(right.urgency).rank)
    }

    function groupEventsByDate(events) {
      const groups = []
      const byDate = new Map()
      for (const event of events || []) {
        const key = String((event && event.date) || '未注明日期')
        let group = byDate.get(key)
        if (!group) {
          group = { date: key, events: [] }
          byDate.set(key, group)
          groups.push(group)
        }
        group.events.push(event)
      }
      return groups
    }

    // -------------------------------------------------------------- helpers
    function sexText(sex) {
      return sex === 'male' ? '男' : sex === 'female' ? '女' : '未设置'
    }
    function ageText(person) {
      return person && person.age !== undefined && person.age !== null ? `${person.age} 岁` : ''
    }
    function kindText(kind) {
      return kind === 'daily' ? '日常' : '体检'
    }
    function levelText(level) {
      return level === 'high' ? '高' : level === 'medium' ? '中' : '低'
    }
    function levelTone(level) {
      return level === 'high' ? 'err' : level === 'medium' ? 'warn' : 'ok'
    }
    function statusText(status) {
      return status === 'high' ? '偏高' : status === 'low' ? '偏低' : status === 'abnormal' ? '异常' : status === 'normal' ? '正常' : '—'
    }
    function statusTone(status) {
      return status === 'high' || status === 'low' ? 'err' : status === 'abnormal' ? 'warn' : 'ok'
    }
    function fmtRange(indicator) {
      if (indicator.refLow !== undefined && indicator.refHigh !== undefined) return `${indicator.refLow}–${indicator.refHigh}`
      if (indicator.refHigh !== undefined) return `≤${indicator.refHigh}`
      if (indicator.refLow !== undefined) return `≥${indicator.refLow}`
      return ''
    }
    function seriesOf(records, key) {
      const points = []
      for (const record of records || []) {
        const indicator = (record.indicators || []).find((item) => item.key === key)
        if (indicator && typeof indicator.value === 'number') points.push({ date: record.date, value: indicator.value })
      }
      points.sort((left, right) => String(left.date).localeCompare(String(right.date)))
      return points
    }
    function abnormalOf(record) {
      return (record && record.indicators ? record.indicators : []).filter((item) => item.status === 'high' || item.status === 'low' || item.status === 'abnormal')
    }
    function sourceLink(personId, record) {
      const source = record && record.source
      if (!source) return null
      const paths = Array.isArray(source.reportPaths) && source.reportPaths.length > 0 ? source.reportPaths : source.reportPath ? [source.reportPath] : []
      if (paths.length === 0) return null
      const path = paths[0]
      return `${API}/file/${encodeURIComponent(personId)}/${String(path).split('/').map(encodeURIComponent).join('/')}`
    }

    // --------------------------------------------------------- report files
    const REPORT_FILE_LIMIT = 6
    const REPORT_IMAGE_EXTENSIONS = /\.(png|jpe?g|webp|gif|bmp)$/i
    const REPORT_TEXT_EXTENSIONS = /\.(txt|md|csv|json)$/i

    /** Classify one picked/dropped report file without trusting the MIME type alone. */
    function reportFileKind(file) {
      const name = String((file && file.name) || '')
      const type = String((file && file.type) || '').toLowerCase()
      if (type === 'application/pdf' || /\.pdf$/i.test(name)) return 'pdf'
      if (type.startsWith('image/') || REPORT_IMAGE_EXTENSIONS.test(name)) return 'image'
      if (type.startsWith('text/') || REPORT_TEXT_EXTENSIONS.test(name)) return 'text'
      return 'unknown'
    }

    /** Short badge text for a selected report file. */
    function reportFileLabel(kind) {
      return kind === 'pdf' ? 'PDF' : kind === 'image' ? '图片' : kind === 'text' ? '文本' : '文件'
    }

    /** Human-readable byte size for the selected-file list. */
    function formatFileSize(bytes) {
      const size = Number(bytes)
      if (!Number.isFinite(size) || size <= 0) return ''
      if (size < 1024) return `${size} B`
      if (size < 1024 * 1024) return `${(size / 1024).toFixed(size < 10240 ? 1 : 0)} KB`
      return `${(size / 1024 / 1024).toFixed(1)} MB`
    }

    /** Whether a drag carries external files (not selected text or an internal DSH drag). */
    function dragHasFiles(event) {
      const types = event && event.dataTransfer ? event.dataTransfer.types : undefined
      if (types === undefined || types === null) return false
      if (typeof types.includes === 'function') return types.includes('Files')
      return Array.prototype.indexOf.call(types, 'Files') >= 0
    }

    /**
     * Claim external file drags for the report dialog while it is open.
     *
     * DSH's page-level attachment intake and full-page drop overlay listen on
     * document/window for the same drops. Capturing and stopping those file
     * drags here keeps them with the modal instead of letting the composer
     * swallow them. Cleanup restores the page-level behaviour when the dialog
     * closes; text drags never match and keep their native behaviour.
     */
    function installReportDropHandlers(targetDocument, targetWindow, onDragState, onFiles) {
      let depth = 0
      let active = false
      const publish = (next) => {
        if (next === active) return
        active = next
        onDragState(next)
      }
      const reset = () => {
        depth = 0
        publish(false)
      }
      const onDragEnter = (event) => {
        if (!dragHasFiles(event)) return
        event.preventDefault()
        event.stopPropagation()
        depth += 1
        publish(true)
      }
      const onDragOver = (event) => {
        if (!dragHasFiles(event)) return
        event.preventDefault()
        event.stopPropagation()
        if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
        publish(true)
      }
      const onDragLeave = (event) => {
        if (!dragHasFiles(event)) return
        event.preventDefault()
        event.stopPropagation()
        depth = Math.max(0, depth - 1)
        if (depth === 0) publish(false)
      }
      const onDrop = (event) => {
        if (!dragHasFiles(event)) return
        event.preventDefault()
        event.stopPropagation()
        reset()
        onFiles(event.dataTransfer ? event.dataTransfer.files : [])
      }
      targetDocument.addEventListener('dragenter', onDragEnter, true)
      targetDocument.addEventListener('dragover', onDragOver, true)
      targetDocument.addEventListener('dragleave', onDragLeave, true)
      targetDocument.addEventListener('drop', onDrop, true)
      targetWindow.addEventListener('dragend', reset, true)
      return () => {
        targetDocument.removeEventListener('dragenter', onDragEnter, true)
        targetDocument.removeEventListener('dragover', onDragOver, true)
        targetDocument.removeEventListener('dragleave', onDragLeave, true)
        targetDocument.removeEventListener('drop', onDrop, true)
        targetWindow.removeEventListener('dragend', reset, true)
      }
    }

    /**
     * Check one picked/dropped selection before it reaches the upload flow.
     * The Host accepts one PDF, up to six images, or one text report.
     */
    function validateReportFiles(list) {
      const files = Array.from(list || [])
      if (files.length === 0) return { files: [], error: '没有收到文件，请重新选择，或把报告文件拖进对话框' }
      const kinds = files.map(reportFileKind)
      const unknown = files.filter((_file, index) => kinds[index] === 'unknown').map((file) => file.name || '未命名文件')
      if (unknown.length > 0) {
        return { files: [], error: `不支持的文件类型：${unknown.join('、')}。请选择 PDF、报告照片/截图（PNG/JPG/WebP 等），或 .txt/.md/.csv/.json 文本文件` }
      }
      if (kinds.includes('pdf')) {
        if (files.length !== 1) {
          return { files: [], error: 'PDF 报告一次只能上传 1 个，请不要和其他文件一起选择；多页 PDF 直接上传一个即可' }
        }
        return { files, error: '' }
      }
      if (kinds.includes('image')) {
        if (!kinds.every((kind) => kind === 'image')) {
          return { files: [], error: '照片/截图可以一次选多张，但请不要和文本文件混在一起' }
        }
        if (files.length > REPORT_FILE_LIMIT) {
          return { files: [], error: `一次最多上传 ${REPORT_FILE_LIMIT} 张报告图片，请分成两批识别` }
        }
        return { files, error: '' }
      }
      if (files.length > 1) return { files: [], error: '文本报告一次只能上传 1 个文件' }
      return { files, error: '' }
    }

    // ------------------------------------------------------------ components
    function Button(props) {
      const style = Object.assign({}, S.btn(props.kind), props.small ? S.btnSmall : {}, props.disabled ? { opacity: 0.55, cursor: 'default' } : {}, props.style || {})
      return h('button', { type: 'button', style, onClick: props.disabled ? undefined : props.onClick, title: props.title }, props.children)
    }

    function Chip(props) {
      return h('span', { style: S.chip(props.tone) }, props.children)
    }

    function Modal(props) {
      useEffect(() => {
        const onKey = (event) => {
          if (event.key === 'Escape') props.onClose?.()
        }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
      }, [props.onClose])
      return h('div', { style: S.overlay, onMouseDown: (event) => { if (event.target === event.currentTarget) props.onClose?.() } },
        h('div', {
          role: 'dialog',
          'aria-modal': 'true',
          'aria-label': typeof props.title === 'string' && props.title.length > 0 ? props.title : undefined,
          style: Object.assign({}, S.dialog, props.width ? { width: props.width } : {}),
        },
          h('div', { style: S.dialogHead },
            h('div', { style: S.dialogTitle }, props.title),
            h('button', { type: 'button', style: S.close, onClick: props.onClose, title: '关闭' }, '×')),
          props.children))
    }

    function Field(props) {
      return h('label', null,
        h('span', { style: S.label }, props.label),
        props.children)
    }

    function TextInput(props) {
      return h('input', {
        style: Object.assign({}, S.input, props.style || {}),
        type: props.type || 'text',
        value: props.value === undefined || props.value === null ? '' : props.value,
        placeholder: props.placeholder,
        min: props.min,
        step: props.step,
        onChange: (event) => props.onChange(event.target.value),
      })
    }

    function TrendChart(props) {
      const points = props.points || []
      const width = 240
      const height = 64
      const pad = 6
      if (points.length < 2) {
        return h('div', { style: { color: C.sub, fontSize: 11, padding: '18px 0' } }, points.length === 1 ? `仅一次记录：${points[0].value}${props.unit || ''}` : '暂无数据')
      }
      const values = points.map((point) => point.value)
      const min = Math.min(...values)
      const max = Math.max(...values)
      const span = max - min || 1
      const stepX = (width - pad * 2) / (points.length - 1)
      const coords = points.map((point, index) => {
        const x = pad + index * stepX
        const y = height - pad - ((point.value - min) / span) * (height - pad * 2)
        return [x, y]
      })
      const polyline = coords.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ')
      const last = points[points.length - 1]
      return h('div', null,
        h('div', { style: { display: 'flex', justifyContent: 'space-between', color: C.sub, fontSize: 11 } },
          h('span', null, props.title),
          h('span', null, `${last.value}${props.unit || ''}（${last.date}）`)),
        h('svg', { viewBox: `0 0 ${width} ${height}`, style: { width: '100%', height: 64, display: 'block', marginTop: 4 } },
          h('polyline', { points: polyline, fill: 'none', stroke: C.brand, strokeWidth: 1.8, strokeLinejoin: 'round', strokeLinecap: 'round' }),
          coords.map(([x, y], index) => h('circle', { key: String(index), cx: x, cy: y, r: index === coords.length - 1 ? 2.6 : 1.6, fill: index === coords.length - 1 ? C.brand : C.idle }))))
    }

    function AdviceCard(props) {
      const advice = props.advice
      if (!advice) return h('div', { style: S.empty }, props.emptyText || '暂无健康建议')
      return h('div', null,
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 6 } },
          h(Chip, { tone: levelTone(advice.overallRiskLevel) }, `总体风险 ${levelText(advice.overallRiskLevel)}`),
          advice.recordDate ? h('span', { style: S.muted }, `基于 ${advice.recordDate} 的记录`) : null,
          advice.model ? h('span', { style: S.muted }, advice.model) : null,
          props.onRegenerate ? h(Button, { small: true, style: { marginLeft: 'auto' }, onClick: props.onRegenerate, disabled: props.busy }, props.busy ? '生成中…' : '重新生成') : null),
        advice.summary ? h('div', { style: { fontSize: 13, margin: '6px 0 2px' } }, advice.summary) : null,
        (advice.systems || []).length > 0 ? h('div', null,
          h('div', { style: S.adviceSectionTitle }, '长寿系统评估'),
          h('div', null, advice.systems.map((system, index) => h('div', { key: String(index), style: S.listItem },
            h('span', { style: S.dot(system.status === '关注' ? C.warn : system.status === '正常' ? C.ok : C.idle) }),
            h('div', null,
              h('div', null, h('strong', null, system.system), ' ', h(Chip, { tone: system.status === '关注' ? 'warn' : system.status === '正常' ? 'ok' : 'idle' }, system.status)),
              system.finding ? h('div', { style: { color: C.sub, fontSize: 12 } }, system.finding) : null,
              system.advice ? h('div', { style: { fontSize: 12 } }, `建议：${system.advice}`) : null))))) : null,
        (advice.risks || []).length > 0 ? h('div', null,
          h('div', { style: S.adviceSectionTitle }, '健康风险提示'),
          h('div', null, advice.risks.map((risk, index) => h('div', { key: String(index), style: S.listItem },
            h('span', { style: S.dot(risk.level === 'high' ? C.err : risk.level === 'medium' ? C.warn : C.ok) }),
            h('div', null,
              h('div', null, h('strong', null, risk.title), ' ', h(Chip, { tone: levelTone(risk.level) }, levelText(risk.level)), risk.system ? h('span', { style: S.muted }, ` · ${risk.system}`) : null),
              h('div', { style: { color: C.sub, fontSize: 12 } }, risk.detail)))))) : null,
        (advice.diet || []).length > 0 ? h('div', null,
          h('div', { style: S.adviceSectionTitle }, '饮食建议'),
          advice.diet.map((item, index) => h('div', { key: String(index), style: { fontSize: 12, marginBottom: 4 } }, h('strong', null, item.title), '：', item.detail))) : null,
        (advice.fitness || []).length > 0 ? h('div', null,
          h('div', { style: S.adviceSectionTitle }, '健身建议'),
          advice.fitness.map((item, index) => h('div', { key: String(index), style: { fontSize: 12, marginBottom: 4 } }, h('strong', null, item.title), '：', item.detail))) : null,
        (advice.monitoring || []).length > 0 ? h('div', null,
          h('div', { style: S.adviceSectionTitle }, '建议补充的监测'),
          advice.monitoring.map((item, index) => h('div', { key: String(index), style: { fontSize: 12, marginBottom: 4 } }, h('strong', null, item.title), '：', item.detail))) : null,
        (advice.trend || []).length > 0 ? h('div', null,
          h('div', { style: S.adviceSectionTitle }, '趋势解读'),
          advice.trend.map((item, index) => h('div', { key: String(index), style: { fontSize: 12, marginBottom: 3 } }, `· ${item}`))) : null,
        h('div', { style: { marginTop: 10, color: C.idle, fontSize: 11 } }, '以上建议基于长寿管理框架自动生成，仅供健康管理参考，不能替代医生诊断。'))
    }

    function PersonForm(props) {
      const initial = props.initial || {}
      const [form, setForm] = useState({
        name: initial.name || '',
        sex: initial.sex || 'unknown',
        birthDate: initial.birthDate || '',
        heightCm: initial.heightCm === undefined ? '' : String(initial.heightCm),
        relation: initial.relation || '',
        notes: initial.notes || '',
      })
      const [error, setError] = useState('')
      const [busy, setBusy] = useState(false)
      const update = (key, value) => setForm((current) => Object.assign({}, current, { [key]: value }))
      const submit = async () => {
        if (form.name.trim().length === 0) {
          setError('请填写姓名')
          return
        }
        setBusy(true)
        setError('')
        try {
          await props.onSubmit({
            ...(initial.id ? { id: initial.id } : {}),
            name: form.name.trim(),
            sex: form.sex,
            birthDate: form.birthDate,
            heightCm: form.heightCm === '' ? undefined : Number(form.heightCm),
            relation: form.relation.trim(),
            notes: form.notes.trim(),
          })
        } catch (failure) {
          setError(failure.message || String(failure))
        } finally {
          setBusy(false)
        }
      }
      return h(Modal, { title: initial.id ? '编辑成员' : '添加成员', onClose: props.onClose },
        h('div', { style: S.grid2 },
          h(Field, { label: '姓名 *' }, h(TextInput, { value: form.name, onChange: (value) => update('name', value), placeholder: '例如：张伟' })),
          h(Field, { label: '性别' }, h('select', { style: S.input, value: form.sex, onChange: (event) => update('sex', event.target.value) },
            h('option', { value: 'unknown' }, '未设置'), h('option', { value: 'male' }, '男'), h('option', { value: 'female' }, '女'))),
          h(Field, { label: '出生日期' }, h(TextInput, { type: 'date', value: form.birthDate, onChange: (value) => update('birthDate', value) })),
          h(Field, { label: '身高（cm）' }, h(TextInput, { type: 'number', value: form.heightCm, onChange: (value) => update('heightCm', value), placeholder: '例如 175' })),
          h(Field, { label: '关系' }, h(TextInput, { value: form.relation, onChange: (value) => update('relation', value), placeholder: '本人 / 父亲 / 母亲' }))),
        h(Field, { label: '备注' }, h('textarea', { style: Object.assign({}, S.input, { minHeight: 60, resize: 'vertical' }), value: form.notes, onChange: (event) => update('notes', event.target.value) })),
        error ? h('div', { style: { color: C.err, fontSize: 12, marginTop: 8 } }, error) : null,
        h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 } },
          h(Button, { onClick: props.onClose, disabled: busy }, '取消'),
          h(Button, { kind: 'primary', onClick: submit, disabled: busy }, busy ? '保存中…' : '保存')))
    }

    const DAILY_FIELDS = [
      { name: '体重', unit: 'kg' },
      { name: '腰围', unit: 'cm' },
      { name: '收缩压', unit: 'mmHg' },
      { name: '舒张压', unit: 'mmHg' },
      { name: '心率', unit: '次/分' },
      { name: '空腹血糖', unit: 'mmol/L' },
      { name: '睡眠时长', unit: '小时' },
      { name: '运动时长', unit: '分钟' },
      { name: '饮水量', unit: 'ml' },
      { name: '步数', unit: '步' },
    ]

    function DailyForm(props) {
      const today = props.today || ''
      const [date, setDate] = useState(today)
      const [values, setValues] = useState({})
      const [custom, setCustom] = useState([])
      const [notes, setNotes] = useState('')
      const [error, setError] = useState('')
      const [busy, setBusy] = useState(false)
      const submit = async () => {
        const items = []
        for (const field of DAILY_FIELDS) {
          const raw = values[field.name]
          if (raw === undefined || String(raw).trim() === '') continue
          const number = Number(raw)
          if (!Number.isFinite(number)) continue
          items.push({ name: field.name, value: number, unit: field.unit })
        }
        for (const row of custom) {
          if (!row.name || String(row.value).trim() === '') continue
          const number = Number(row.value)
          items.push({ name: row.name, value: Number.isFinite(number) ? number : row.value, unit: row.unit || '' })
        }
        if (items.length === 0) {
          setError('至少填写一项日常数据')
          return
        }
        setBusy(true)
        setError('')
        try {
          await props.onSubmit({ date, indicators: items, notes })
        } catch (failure) {
          setError(failure.message || String(failure))
        } finally {
          setBusy(false)
        }
      }
      return h(Modal, { title: '记录日常健康数据', onClose: props.onClose, width: 720 },
        h('div', { style: S.metaRow },
          h(Field, { label: '日期' }, h(TextInput, { type: 'date', value: date, onChange: setDate })),
          h('div', { style: { color: C.sub, fontSize: 12, alignSelf: 'flex-end', paddingBottom: 6 } }, '保存后会基于你最新的健康 JSON 推送一次健康风险与建议。')),
        h('div', { style: S.grid3 },
          DAILY_FIELDS.map((field) => h(Field, { key: field.name, label: `${field.name}（${field.unit}）` },
            h(TextInput, { type: 'number', value: values[field.name], onChange: (value) => setValues((current) => Object.assign({}, current, { [field.name]: value })), placeholder: '不填则忽略' })))),
        h('div', { style: { marginTop: 10 } },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 } },
            h('span', { style: { fontSize: 12, fontWeight: 600 } }, '自定义指标'),
            h(Button, { small: true, onClick: () => setCustom((current) => current.concat([{ name: '', value: '', unit: '' }])) }, '添加一项')),
          custom.map((row, index) => h('div', { key: String(index), style: { display: 'grid', gridTemplateColumns: '2fr 1fr 1fr auto', gap: 8, marginBottom: 6 } },
            h(TextInput, { value: row.name, placeholder: '指标名称', onChange: (value) => setCustom((current) => current.map((entry, position) => position === index ? Object.assign({}, entry, { name: value }) : entry)) }),
            h(TextInput, { value: row.value, placeholder: '数值', onChange: (value) => setCustom((current) => current.map((entry, position) => position === index ? Object.assign({}, entry, { value }) : entry)) }),
            h(TextInput, { value: row.unit, placeholder: '单位', onChange: (value) => setCustom((current) => current.map((entry, position) => position === index ? Object.assign({}, entry, { unit: value }) : entry)) }),
            h(Button, { small: true, kind: 'danger', onClick: () => setCustom((current) => current.filter((_entry, position) => position !== index)) }, '删除'))),
          custom.length === 0 ? null : null),
        h(Field, { label: '备注' }, h(TextInput, { value: notes, onChange: setNotes, placeholder: '例如：今天睡眠不足、运动后血压测量' })),
        error ? h('div', { style: { color: C.err, fontSize: 12, marginTop: 8 } }, error) : null,
        h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 } },
          h(Button, { onClick: props.onClose, disabled: busy }, '取消'),
          h(Button, { kind: 'primary', onClick: submit, disabled: busy }, busy ? '保存并生成建议…' : '保存并生成建议')))
    }

    function ReportDialog(props) {
      const [files, setFiles] = useState([])
      const [text, setText] = useState('')
      const [date, setDate] = useState('')
      const [error, setError] = useState('')
      const [busy, setBusy] = useState(false)
      const [dragOver, setDragOver] = useState(false)
      const fileInputRef = useRef(null)
      const dropHandlerRef = useRef(() => {})
      const closedRef = useRef(false)

      // While this dialog is open, claim external file drags for the report
      // upload. The DSH page also listens for file drops (composer intake and
      // a full-page overlay), so capturing here keeps a drop inside the modal
      // from being swallowed there; the dialog's role="dialog" + aria-modal
      // also tells the page-level handler to leave drops to local handlers.
      useEffect(() => {
        closedRef.current = false
        const cleanup = installReportDropHandlers(document, window, setDragOver, (list) => dropHandlerRef.current(list))
        return () => {
          closedRef.current = true
          cleanup()
        }
      }, [])

      async function analyze(selectedFiles) {
        const picked = Array.isArray(selectedFiles) ? selectedFiles : files
        setBusy(true)
        setError('')
        try {
          const trimmed = text.trim()
          if (picked.length === 0 && trimmed.length < 40) {
            throw new Error('请选择报告文件，或粘贴至少一段报告文字')
          }
          let draft
          if (picked.length === 0) {
            props.onBusy('正在让模型识别报告文字…')
            draft = (await api('report.analyzeText', { personId: props.personId, text: trimmed, ...(date ? { date } : {}) })).draft
          } else if (picked.length === 1 && reportFileKind(picked[0]) === 'pdf') {
            props.onBusy('正在把 PDF 渲染成页面并识别（可能需要一点时间）…')
            draft = (await uploadPdf(props.personId, picked[0], date)).draft
          } else if (picked.every((file) => reportFileKind(file) === 'image')) {
            props.onBusy('正在让多模态模型识别报告图片…')
            const images = []
            for (const file of picked) {
              try {
                images.push(await imageForModel(file))
              } catch (failure) {
                throw new Error(`无法读取图片「${file.name || '未命名图片'}」：${failure && failure.message ? failure.message : String(failure)}。请换成 JPG/PNG 截图，或直接粘贴报告文字。`)
              }
            }
            draft = (await api('report.analyzeImages', { personId: props.personId, images, ...(date ? { date } : {}) })).draft
          } else if (picked.length === 1 && reportFileKind(picked[0]) === 'text') {
            const content = await readFileText(picked[0])
            props.onBusy('正在让模型识别报告文字…')
            draft = (await api('report.analyzeText', { personId: props.personId, text: content, ...(date ? { date } : {}) })).draft
          } else {
            throw new Error('一次请选择同一类型的报告：单个 PDF、多张照片，或单个文本文件')
          }
          if (closedRef.current) return
          props.onDraft(draft)
        } catch (failure) {
          setError(failure && failure.message ? failure.message : String(failure))
        } finally {
          setBusy(false)
          props.onBusy('')
        }
      }

      function acceptFiles(list, autoStart) {
        const checked = validateReportFiles(list)
        if (checked.error.length > 0) {
          setError(checked.error)
          return
        }
        setError('')
        setFiles(checked.files)
        if (autoStart) void analyze(checked.files)
      }

      dropHandlerRef.current = (list) => {
        if (busy) {
          setError('正在识别上一份报告，请稍候…')
          return
        }
        acceptFiles(list, true)
      }

      const pickFiles = (event) => {
        acceptFiles(event.target.files, false)
        event.target.value = ''
      }

      const removeFile = (index) => {
        if (busy) return
        setError('')
        setFiles((current) => current.filter((_file, position) => position !== index))
      }

      const closeDialog = () => {
        if (busy) props.onBusy('')
        props.onClose()
      }

      return h(Modal, { title: '上传体检报告', onClose: closeDialog, width: 720 },
        h('div', { style: S.muted }, '支持 PDF、报告照片/截图（可多张）、文本文件，或直接粘贴报告文字。也可以把文件拖到本对话框，松开后自动开始识别；识别结果会先给你确认，确认后才写入健康 JSON。'),
        h('div', {
          role: 'button',
          tabIndex: busy ? -1 : 0,
          'aria-disabled': busy ? 'true' : undefined,
          style: {
            marginTop: 12, border: `1px ${dragOver ? 'solid' : 'dashed'} ${dragOver ? C.brand : C.border2}`, borderRadius: 10, padding: '22px 16px', textAlign: 'center', color: C.sub, cursor: busy ? 'default' : 'pointer',
            background: dragOver ? 'color-mix(in srgb, ' + C.brand + ' 6%, transparent)' : 'transparent',
            transition: 'border-color 120ms ease, background 120ms ease',
          },
          onClick: () => { if (!busy) fileInputRef.current?.click() },
          onKeyDown: (event) => {
            if (!busy && (event.key === 'Enter' || event.key === ' ')) {
              event.preventDefault()
              fileInputRef.current?.click()
            }
          },
        },
          h('div', { style: { color: dragOver ? C.brand : C.text, fontWeight: dragOver || files.length > 0 ? 600 : 400 } },
            dragOver ? '松开鼠标，立即开始识别' : files.length === 0 ? '点击选择文件，或把文件拖到这里' : `已选择 ${files.length} 个文件（点击可更换）`),
          h('div', { style: { fontSize: 11, marginTop: 4 } }, dragOver ? '把文件拖到对话框任意位置都可以' : 'PDF 会按页转成图片交给模型；照片会自动压缩。')),
        h('input', {
          ref: fileInputRef, type: 'file', multiple: true, style: { display: 'none' },
          accept: '.pdf,image/*,.txt,.md,.csv,.json',
          onChange: pickFiles,
        }),
        files.length > 0 ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 6, marginTop: 8 } },
          files.map((file, index) => h('div', {
            key: `${file.name || 'file'}-${file.size || 0}-${file.lastModified || 0}-${index}`,
            style: { display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, padding: '6px 10px', borderRadius: 8, background: C.layer2, border: `1px solid ${C.border}` },
          },
            h('span', { style: { flexShrink: 0, padding: '1px 7px', borderRadius: 999, fontSize: 11, background: C.layer, border: `1px solid ${C.border}`, color: C.sub } }, reportFileLabel(reportFileKind(file))),
            h('span', { title: file.name || '未命名文件', style: { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: C.text } }, file.name || '未命名文件'),
            h('span', { style: { flexShrink: 0, color: C.sub, fontSize: 11 } }, formatFileSize(file.size)),
            h('button', {
              type: 'button', title: '移除文件', 'aria-label': `移除 ${file.name || '文件'}`, disabled: busy,
              style: { flexShrink: 0, border: 'none', background: 'transparent', color: busy ? C.idle : C.sub, cursor: busy ? 'default' : 'pointer', fontSize: 16, lineHeight: 1, padding: '0 2px' },
              onClick: (event) => { event.stopPropagation(); removeFile(index) },
            }, '×')))) : null,
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 12, marginTop: 12 } },
          h(Field, { label: '体检日期（可选，留空则由模型识别）' }, h(TextInput, { type: 'date', value: date, onChange: setDate }))),
        h(Field, { label: '或者粘贴报告文字' }, h('textarea', {
          style: Object.assign({}, S.input, { minHeight: 120, resize: 'vertical' }),
          value: text, placeholder: '把体检报告文字粘贴到这里（可包含多页）…',
          onChange: (event) => setText(event.target.value),
        })),
        error ? h('div', { style: { color: C.err, fontSize: 12, marginTop: 8, whiteSpace: 'pre-wrap' } }, error) : null,
        h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 } },
          h(Button, { onClick: props.onClose, disabled: busy }, '取消'),
          h(Button, { kind: 'primary', onClick: () => { void analyze(files) }, disabled: busy }, busy ? '识别中…' : '开始识别')))
    }

    function DraftDialog(props) {
      const draft = props.draft
      const [date, setDate] = useState(draft.date || props.today || '')
      const [notes, setNotes] = useState(draft.institution ? `体检机构：${draft.institution}` : '')
      const [summary, setSummary] = useState(draft.summary || '')
      const [rows, setRows] = useState((draft.indicators || []).map((row) => Object.assign({}, row, { value: row.value === undefined || row.value === null ? '' : String(row.value), refLow: row.refLow === undefined ? '' : String(row.refLow), refHigh: row.refHigh === undefined ? '' : String(row.refHigh) })))
      const [error, setError] = useState('')
      const [busy, setBusy] = useState(false)
      const updateRow = (index, key, value) => setRows((current) => current.map((row, position) => position === index ? Object.assign({}, row, { [key]: value }) : row))
      const submit = async () => {
        const indicators = []
        for (const row of rows) {
          if (!row.name || String(row.name).trim().length === 0) continue
          if (String(row.value).trim().length === 0) continue
          const parsed = Number(row.value)
          indicators.push({
            key: row.key,
            name: String(row.name).trim(),
            value: Number.isFinite(parsed) && String(row.value).trim() !== '' ? parsed : row.value,
            unit: row.unit || '',
            ...(row.refLow === '' ? {} : { refLow: Number(row.refLow) }),
            ...(row.refHigh === '' ? {} : { refHigh: Number(row.refHigh) }),
          })
        }
        if (indicators.length === 0) {
          setError('请至少保留一项指标，或手动补充后再保存')
          return
        }
        setBusy(true)
        setError('')
        try {
          await props.onSave({ personId: props.personId, date, notes, summary, indicators, source: draft.source, rawText: draft.rawText })
        } catch (failure) {
          setError(failure.message || String(failure))
        } finally {
          setBusy(false)
        }
      }
      return h(Modal, { title: '确认识别结果', onClose: props.onClose, width: 860 },
        h('div', { style: S.muted, marginBottom: 8 }, '模型已识别出以下内容。请核对、修改或删除不准确的指标，确认无误后保存；保存时会写入健康 JSON 并自动生成、推送本次的健康风险与建议。'),
        (draft.warnings || []).length > 0 ? h('div', { style: S.warnBox }, draft.warnings.map((warning, index) => h('div', { key: String(index) }, `· ${warning}`))) : null,
        h('div', { style: S.grid3 },
          h(Field, { label: '体检日期' }, h(TextInput, { type: 'date', value: date, onChange: setDate })),
          h(Field, { label: '来源' }, h('div', { style: Object.assign({}, S.input, { color: C.sub }) }, draft.source && draft.source.fileName ? draft.source.fileName : '粘贴文字')),
          h(Field, { label: '报告结论/机构备注' }, h(TextInput, { value: notes, onChange: setNotes, placeholder: '可留空' }))),
        h(Field, { label: '本次小结（可修改）' }, h('textarea', { style: Object.assign({}, S.input, { minHeight: 52, resize: 'vertical' }), value: summary, onChange: (event) => setSummary(event.target.value) })),
        h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', margin: '12px 0 4px' } },
          h('span', { style: { fontWeight: 600, fontSize: 12 } }, `指标（${rows.length} 项）`),
          h(Button, { small: true, onClick: () => setRows((current) => current.concat([{ key: `custom:${Date.now()}`, name: '', value: '', unit: '', refLow: '', refHigh: '' }])) }, '添加一项')),
        h('div', { style: { maxHeight: 320, overflow: 'auto', border: `1px solid ${C.border}`, borderRadius: 8 } },
          h('table', { style: S.table },
            h('thead', null, h('tr', null,
              h('th', { style: S.th }, '指标'), h('th', { style: S.th }, '结果'), h('th', { style: S.th }, '单位'),
              h('th', { style: S.th }, '参考下限'), h('th', { style: S.th }, '参考上限'), h('th', { style: S.th }, '状态'), h('th', { style: S.th }, ''))),
            h('tbody', null, rows.map((row, index) => h('tr', { key: String(index) },
              h('td', { style: S.td }, h(TextInput, { value: row.name, onChange: (value) => updateRow(index, 'name', value) })),
              h('td', { style: S.td }, h(TextInput, { value: row.value, onChange: (value) => updateRow(index, 'value', value) })),
              h('td', { style: S.td }, h(TextInput, { value: row.unit, onChange: (value) => updateRow(index, 'unit', value) })),
              h('td', { style: S.td }, h(TextInput, { value: row.refLow, onChange: (value) => updateRow(index, 'refLow', value) })),
              h('td', { style: S.td }, h(TextInput, { value: row.refHigh, onChange: (value) => updateRow(index, 'refHigh', value) })),
              h('td', { style: S.td }, h(Chip, { tone: statusTone(row.status) }, statusText(row.status))),
              h('td', { style: S.td }, h(Button, { small: true, kind: 'danger', onClick: () => setRows((current) => current.filter((_entry, position) => position !== index)) }, '删除'))))))),
        error ? h('div', { style: { color: C.err, fontSize: 12, marginTop: 8, whiteSpace: 'pre-wrap' } }, error) : null,
        h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 } },
          h(Button, { onClick: props.onClose, disabled: busy }, '取消'),
          h(Button, { kind: 'primary', onClick: submit, disabled: busy }, busy ? '保存并生成建议…' : '确认保存并生成建议')))
    }

    function PersonHeader(props) {
      const person = props.detail.person
      return h('div', null,
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' } },
          h('h1', { style: S.h1 }, person.name),
          person.relation ? h(Chip, { tone: 'idle' }, person.relation) : null,
          h('span', { style: S.muted }, [sexText(person.sex), ageText(person), person.heightCm ? `${person.heightCm} cm` : ''].filter(Boolean).join(' · '))),
        h('div', { style: Object.assign({}, S.toolbar, { marginTop: 10 }) },
          h(Button, { kind: 'primary', onClick: props.onReport }, '上传体检报告'),
          h(Button, { onClick: props.onDaily }, '记录日常数据'),
          h(Button, { onClick: props.onEditPerson }, '编辑资料'),
          h(Button, { kind: 'danger', onClick: props.onDeletePerson }, '删除成员')))
    }

    function OverviewTab(props) {
      const detail = props.detail
      const records = detail.records || []
      const advice = props.advice
      const latestCheckup = records.filter((record) => record.kind === 'checkup').at(-1)
      const latestDaily = records.filter((record) => record.kind === 'daily').at(-1)
      const abnormal = latestCheckup ? abnormalOf(latestCheckup) : []

      const statCard = (label, value) => h('div', { style: S.stat },
        h('div', { style: S.statLabel }, label),
        h('div', { style: S.statValue }, value))

      const adviceCard = h('div', { style: S.card },
        h('div', { style: S.cardHead },
          h('div', { style: S.cardTitle }, '本次健康风险与建议'),
          h(Button, { small: true, onClick: () => props.onOpenTab('advice') }, '查看完整建议')),
        advice
          ? h(AdviceCard, { advice })
          : h('div', { style: S.muted }, '还没有生成建议。上传一次体检报告，或记录日常数据后会自动生成并推送。'))

      const abnormalCard = abnormal.length === 0 ? null : h('div', { style: S.card },
        h('div', { style: S.cardHead }, h('div', { style: S.cardTitle }, `最近体检异常指标（${abnormal.length}）`)),
        h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 6 } },
          abnormal.map((indicator, index) => h(Chip, {
            key: String(index), tone: statusTone(indicator.status),
          }, `${indicator.name} ${indicator.value}${indicator.unit || ''} ${statusText(indicator.status)}`))))

      const hasTrend = seriesOf(records, 'weight_kg').length + seriesOf(records, 'sbp').length + seriesOf(records, 'fasting_glucose').length > 0
      const trendCard = hasTrend ? h('div', { style: S.card },
        h('div', { style: S.cardHead }, h('div', { style: S.cardTitle }, '趋势')),
        h('div', { style: S.grid3 },
          h(TrendChart, { title: '体重', unit: ' kg', points: seriesOf(records, 'weight_kg') }),
          h(TrendChart, { title: '收缩压', unit: ' mmHg', points: seriesOf(records, 'sbp') }),
          h(TrendChart, { title: '空腹血糖', unit: ' mmol/L', points: seriesOf(records, 'fasting_glucose') }))) : null

      const recentRows = records.slice(-3).reverse().map((record) => {
        const text = record.summary || (record.notes ? String(record.notes).slice(0, 80) : '') || `${(record.indicators || []).length} 项指标`
        return h('div', { key: record.id, style: S.listItem },
          h('span', { style: S.dot(record.kind === 'checkup' ? C.brand : C.idle) }),
          h('div', null,
            h('div', null,
              h('strong', null, record.date), ' ',
              h(Chip, { tone: record.kind === 'checkup' ? 'ok' : 'idle' }, kindText(record.kind)),
              record.abnormalCount > 0 ? h(Chip, { tone: 'warn' }, `异常 ${record.abnormalCount}`) : null),
            h('div', { style: { color: C.sub, fontSize: 12 } }, text)))
      })

      const recentCard = h('div', { style: S.card },
        h('div', { style: S.cardHead },
          h('div', { style: S.cardTitle }, '最近记录'),
          h(Button, { small: true, onClick: () => props.onOpenTab('history') }, '全部历史')),
        records.length === 0 ? h('div', { style: S.muted }, '暂无记录') : recentRows)

      return h('div', null,
        h('div', { style: S.stats },
          statCard('健康记录', `${records.length} 条`),
          statCard('最近体检', latestCheckup ? latestCheckup.date : '—'),
          statCard('最近日常', latestDaily ? latestDaily.date : '—'),
          statCard('最近建议', advice && advice.recordDate ? advice.recordDate : '—')),
        adviceCard,
        abnormalCard,
        trendCard,
        recentCard)
    }

    function HistoryTab(props) {
      const records = (props.detail.records || []).slice().reverse()
      const [expandedId, setExpandedId] = useState(null)
      const [adviceModal, setAdviceModal] = useState(null)
      const [busyId, setBusyId] = useState('')
      const openAdvice = async (record) => {
        if (!record.adviceId) return
        try {
          const data = await api('advice.get', { personId: props.detail.person.id, adviceId: record.adviceId })
          setAdviceModal(data.advice)
        } catch (error) {
          props.onError(error.message)
        }
      }
      const regenerate = async (record) => {
        setBusyId(record.id)
        props.onBusy('正在重新生成健康风险与建议…')
        try {
          const data = await api('advice.generate', { personId: props.detail.person.id, recordId: record.id })
          props.onRefresh()
          setAdviceModal(data.advice)
        } catch (error) {
          props.onError(error.message)
        } finally {
          setBusyId('')
          props.onBusy('')
        }
      }
      return h('div', null,
        records.length === 0 ? h('div', { style: S.empty }, '暂无健康记录') : records.map((record) => h('div', { key: record.id, style: S.card },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
            h('strong', null, record.date),
            h(Chip, { tone: record.kind === 'checkup' ? 'ok' : 'idle' }, kindText(record.kind)),
            record.abnormalCount > 0 ? h(Chip, { tone: 'warn' }, `异常 ${record.abnormalCount}`) : null,
            (record.systems || []).length > 0 ? h('span', { style: S.muted }, `${record.systems.length} 个系统相关`) : null,
            h('span', { style: { marginLeft: 'auto', display: 'flex', gap: 6 } },
              h(Button, { small: true, onClick: () => setExpandedId(expandedId === record.id ? null : record.id) }, expandedId === record.id ? '收起' : '详情'),
              record.adviceId ? h(Button, { small: true, onClick: () => openAdvice(record) }, '查看建议') : null,
              h(Button, { small: true, onClick: () => regenerate(record), disabled: busyId === record.id }, busyId === record.id ? '生成中…' : '重生成建议'),
              h(Button, { small: true, kind: 'danger', onClick: () => props.onDeleteRecord(record) }, '删除'))),
          expandedId === record.id ? h('div', { style: { marginTop: 10 } },
            record.summary ? h('div', { style: { marginBottom: 6 } }, record.summary) : null,
            record.notes ? h('div', { style: S.muted }, record.notes) : null,
            h('table', { style: Object.assign({}, S.table, { marginTop: 8 }) },
              h('thead', null, h('tr', null, h('th', { style: S.th }, '指标'), h('th', { style: S.th }, '结果'), h('th', { style: S.th }, '参考'), h('th', { style: S.th }, '状态'))),
              h('tbody', null, (record.indicators || []).map((indicator, index) => h('tr', { key: String(index) },
                h('td', { style: S.td }, indicator.name),
                h('td', { style: S.td }, `${indicator.value}${indicator.unit ? ` ${indicator.unit}` : ''}`),
                h('td', { style: S.td }, fmtRange(indicator) || '—'),
                h('td', { style: S.td }, h(Chip, { tone: statusTone(indicator.status) }, statusText(indicator.status))))))),
            (() => {
              const link = sourceLink(props.detail.person.id, record)
              return link ? h('div', { style: { marginTop: 8 } }, h('a', { style: S.link, href: link, target: '_blank', rel: 'noreferrer' }, '查看原始报告文件')) : null
            })()) : null)),
        adviceModal ? h(Modal, { title: '健康建议', onClose: () => setAdviceModal(null), width: 860 },
          h('div', { style: S.muted, marginBottom: 8 }, adviceModal.recordDate ? `基于 ${adviceModal.recordDate} 的记录` : ''),
          h(AdviceCard, { advice: adviceModal })) : null)
    }

    function AdviceTab(props) {
      const advice = props.advice
      return h('div', null,
        h('div', { style: S.card },
          h('div', { style: S.cardHead },
            h('div', { style: S.cardTitle }, '健康风险与建议'),
            h(Button, { small: true, onClick: props.onRegenerate, disabled: props.busy }, props.busy ? '生成中…' : '重新生成')),
          advice ? h(AdviceCard, { advice }) : h('div', { style: S.muted }, '暂无建议。保存一次体检记录或点击上方「重新生成」即可生成。')))
    }

    function MemberList(props) {
      return h('aside', { style: S.aside },
        h('div', { style: S.asideHead },
          h('div', { style: S.asideTitle }, '健康管理'),
          h(Button, { small: true, kind: 'primary', onClick: props.onAdd }, '添加')),
        h('div', { style: S.asideList },
          props.people.length === 0 ? h('div', { style: { padding: '18px 10px', color: C.sub, fontSize: 12 } }, '还没有成员，先添加一个吧。') : props.people.map((person) => h('button', {
            key: person.id, type: 'button', style: S.member(person.id === props.selectedId), onClick: () => props.onSelect(person.id),
          },
          h('span', { style: S.memberName }, person.name,
            person.abnormalLatest > 0 ? h(Chip, { tone: 'warn' }, `异常 ${person.abnormalLatest}`) : null),
          h('span', { style: S.memberMeta }, [sexText(person.sex), ageText(person), person.recordCount ? `${person.recordCount} 条记录` : '暂无记录'].filter(Boolean).join(' · '))))))
    }

    // ------------------------------------------------------ alerts & hypotheses
    /**
     * Prominent emergency/urgent rule alerts. Rendered above every tab and
     * inside the hypotheses tab when it is mounted on its own.
     */
    function AlertsBanner(props) {
      const alerts = asArray(props.alerts)
        .filter((alert) => alert && typeof alert === 'object')
        .slice()
        .sort((left, right) => (left.severity === 'emergency' ? 0 : 1) - (right.severity === 'emergency' ? 0 : 1))
      if (alerts.length === 0) return null
      return h('div', {
        role: 'alert', 'aria-live': 'assertive', 'aria-label': '健康紧急提醒',
        style: Object.assign({ marginBottom: 14, display: 'flex', flexDirection: 'column', gap: 8 }, props.style || {}),
      },
        alerts.map((alert, index) => {
          const emergency = alert.severity === 'emergency'
          const color = emergency ? C.err : C.warn
          const evidence = asArray(alert.evidence).map(normalizeEvidence).filter((item) => item.quote || item.label || item.date).slice(0, 4)
          const heading = emergency ? '紧急提醒：请立即联系急救或前往急诊' : '尽快就医提醒'
          const created = formatStamp(alert.createdAt)
          return h('div', {
            key: alert.id || alert.ruleId || String(index),
            style: {
              border: `1px solid ${color}`, borderLeft: `4px solid ${color}`, borderRadius: 10,
              background: `color-mix(in srgb, ${color} 9%, ${C.layer})`, padding: '11px 13px',
            },
          },
            h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
              h('span', {
                'aria-hidden': true,
                style: { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 20, height: 20, borderRadius: 999, background: color, color: '#fff', fontWeight: 700, fontSize: 13, flexShrink: 0 },
              }, '!'),
              h('strong', { style: { color, fontSize: 14 } }, heading),
              h(Chip, { tone: emergency ? 'err' : 'warn' }, emergency ? '紧急' : '尽快就医'),
              alert.title ? h('span', { style: { color: C.text, fontWeight: 600, flex: '1 1 220px', minWidth: 0 } }, alert.title) : null,
              created ? h('span', { style: S.muted }, created) : null),
            alert.detail ? h('div', { style: { fontSize: 12, marginTop: 6, color: C.text, whiteSpace: 'pre-wrap', wordBreak: 'break-word' } }, alert.detail) : null,
            h('div', { style: { fontSize: 12, marginTop: 6, fontWeight: 600, color: C.text, whiteSpace: 'pre-wrap' } },
              `建议行动：${alert.action || (emergency ? '请立即联系急救（如 120）或前往最近的急诊，不要独自驾车。' : '请尽快联系医生或前往门诊评估。')}`),
            evidence.length > 0 ? h('div', { style: { marginTop: 6, display: 'flex', flexDirection: 'column', gap: 3 } },
              evidence.map((item, position) => h('div', {
                key: item.id || String(position),
                title: item.id ? `证据 ID：${item.id}` : undefined,
                style: { fontSize: 11, color: C.sub, borderLeft: `2px solid ${color}`, paddingLeft: 8, whiteSpace: 'pre-wrap', wordBreak: 'break-word' },
              }, [item.date, item.label, item.quote ? `“${item.quote}”` : ''].filter(Boolean).join(' · ')))) : null,
            emergency ? h('div', { style: { fontSize: 11, marginTop: 6, color: C.sub } },
              '这不是诊断，但请不要等待模型评估或自行观察。如情况紧急或正在加重，请立即拨打急救电话（如 120）或前往最近急诊；不要独自驾车；如手边有用药清单请带上。') : null)
        }))
    }

    function EvidenceItems(props) {
      const items = asArray(props.items).map(normalizeEvidence).filter((item) => item.quote || item.label || item.date)
      if (items.length === 0) return null
      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 5, marginTop: 4 } },
        items.map((item, index) => h('div', {
          key: item.id || String(index),
          title: item.id ? `证据 ID：${item.id}` : undefined,
          style: { fontSize: 12, borderLeft: `2px solid ${props.color || C.border2}`, padding: '4px 8px', background: C.layer2, borderRadius: '0 6px 6px 0' },
        },
          h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', color: C.sub, fontSize: 11, marginBottom: 2 } },
            item.date ? h('span', null, item.date) : null,
            item.kind ? h('span', null, evidenceKindLabel(item.kind)) : null,
            item.label ? h('span', { style: { color: C.text } }, item.label) : null),
          item.quote ? h('div', { style: { color: C.text, whiteSpace: 'pre-wrap', wordBreak: 'break-word' } }, `“${item.quote}”`) : null)))
    }

    function HypothesisCard(props) {
      const hypothesis = props.hypothesis || {}
      const urgency = urgencyInfo(hypothesis.urgency)
      const status = hypothesisStatusInfo(hypothesis.status)
      const feedbackValue = hypothesisFeedbackValue(hypothesis)
      const busy = props.busy === true
      const feedbackBusy = props.feedbackBusy || ''
      const supporting = asArray(hypothesis.supporting)
      const contradicting = asArray(hypothesis.contradicting)
      const missingInfo = asArray(hypothesis.missingInfo).map(itemText).filter(Boolean)
      const nextSteps = asArray(hypothesis.nextSteps).filter((step) => step !== null && step !== undefined && (typeof step !== 'object' || Object.keys(step).length > 0))
      const cannotMiss = asArray(hypothesis.cannotMiss).map(itemText).filter(Boolean)
      const whenToSeekCare = asArray(hypothesis.whenToSeekCare).map(itemText).filter(Boolean)
      const cardBg = hypothesis.urgency === 'emergency' ? `color-mix(in srgb, ${C.err} 6%, ${C.layer})`
        : hypothesis.urgency === 'urgent' ? `color-mix(in srgb, ${C.warn} 5%, ${C.layer})`
          : C.layer
      const list = (items) => h('ul', { style: { margin: 0, paddingLeft: 18, fontSize: 12 } },
        items.map((item, index) => h('li', { key: String(index), style: { marginBottom: 2, wordBreak: 'break-word' } }, item)))
      const careColor = hypothesis.urgency === 'emergency' ? C.err : C.warn
      return h('div', {
        style: { border: `1px solid ${C.border}`, borderLeft: `3px solid ${urgency.color}`, borderRadius: 10, background: cardBg, padding: '12px 14px', marginBottom: 12 },
      },
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginBottom: 6 } },
          h(Chip, { tone: urgency.tone }, urgency.label),
          h('strong', { style: { fontSize: 14, flex: '1 1 200px', minWidth: 0, wordBreak: 'break-word' } }, hypothesis.label || '可能的方向'),
          h(Chip, { tone: status.tone }, status.label),
          h(Chip, { tone: 'idle' }, `置信度：${confidenceLabel(hypothesis.confidence)}`)),
        hypothesis.summary ? h('div', { style: { fontSize: 13, margin: '4px 0 2px', whiteSpace: 'pre-wrap', wordBreak: 'break-word' } }, hypothesis.summary) : null,
        supporting.length > 0 ? h('div', { style: { marginTop: 8 } },
          h('div', { style: { fontSize: 11, fontWeight: 600, color: C.sub, marginBottom: 2 } }, '支持证据'),
          h(EvidenceItems, { items: supporting, color: C.ok })) : null,
        contradicting.length > 0 ? h('div', { style: { marginTop: 8 } },
          h('div', { style: { fontSize: 11, fontWeight: 600, color: C.sub, marginBottom: 2 } }, '反证 / 不一致的线索'),
          h(EvidenceItems, { items: contradicting, color: C.warn })) : null,
        missingInfo.length > 0 ? h('div', { style: { marginTop: 8 } },
          h('div', { style: { fontSize: 11, fontWeight: 600, color: C.sub, marginBottom: 2 } }, '还缺少的信息'),
          list(missingInfo)) : null,
        nextSteps.length > 0 ? h('div', { style: { marginTop: 8 } },
          h('div', { style: { fontSize: 11, fontWeight: 600, color: C.sub, marginBottom: 3 } }, '建议下一步'),
          h('div', { style: { display: 'flex', flexDirection: 'column', gap: 4 } },
            nextSteps.map((step, index) => {
              if (typeof step === 'string') return h('div', { key: String(index), style: { fontSize: 12 } }, `· ${step}`)
              const timeframe = itemText(step.timeframe)
              return h('div', { key: String(index), style: { display: 'flex', alignItems: 'flex-start', gap: 6, flexWrap: 'wrap', fontSize: 12 } },
                h(Chip, { tone: 'brand' }, nextStepTypeLabel(step.type)),
                h('span', { style: { flex: '1 1 180px', minWidth: 0, wordBreak: 'break-word' } }, itemText(step) || '（未填写具体建议）'),
                timeframe ? h('span', { style: { color: C.sub, fontSize: 11, whiteSpace: 'nowrap' } }, `时间：${timeframe}`) : null)
            }))) : null,
        cannotMiss.length > 0 ? h('div', { style: { marginTop: 8 } },
          h('div', { style: { fontSize: 11, fontWeight: 600, color: C.err, marginBottom: 2 } }, '需要医生留意排除的情况（不能漏掉）'),
          list(cannotMiss)) : null,
        whenToSeekCare.length > 0 ? h('div', {
          style: { marginTop: 8, border: `1px solid ${careColor}`, background: `color-mix(in srgb, ${careColor} 7%, transparent)`, borderRadius: 8, padding: '7px 9px' },
        },
          h('div', { style: { fontSize: 11, fontWeight: 600, color: C.text, marginBottom: 2 } }, '何时需要就医'),
          list(whenToSeekCare)) : null,
        h('div', { style: { marginTop: 10, paddingTop: 8, borderTop: `1px solid ${C.border}` } },
          h('div', { style: { fontSize: 11, color: C.sub, marginBottom: 5 } }, '这个方向符合你的情况吗？可以反馈给医生看，也帮助后续评估调整：'),
          h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
            HYPOTHESIS_FEEDBACK.map((option) => {
              const active = feedbackOptionActive(option.value, hypothesis, feedbackValue)
              const pendingThis = feedbackBusy === `${hypothesis.id}:${option.value}`
              return h(Button, {
                key: option.value, small: true,
                disabled: busy || Boolean(feedbackBusy),
                style: active ? { borderColor: C.brand, color: C.brand, background: `color-mix(in srgb, ${C.brand} 10%, transparent)` } : {},
                onClick: () => props.onFeedback?.(hypothesis, option.value),
              }, pendingThis ? '提交中…' : `${active ? '✓ ' : ''}${option.label}`)
            })),
          feedbackValue ? h('div', { style: { color: C.sub, fontSize: 11, marginTop: 5 } }, `已反馈：${feedbackLabel(feedbackValue)}`) : null))
    }

    function HypothesesTab(props) {
      const memory = props.memory
      const [busy, setBusy] = useState(false)
      const [feedbackBusy, setFeedbackBusy] = useState('')
      const [error, setError] = useState('')
      const [feedbackError, setFeedbackError] = useState('')
      const aliveRef = useRef(true)
      const busyRef = useRef(false)
      const feedbackBusyRef = useRef('')

      useEffect(() => {
        aliveRef.current = true
        return () => { aliveRef.current = false }
      }, [])

      const applyState = async (state) => {
        let applied = false
        if (state && typeof props.onState === 'function') applied = props.onState(state) === true
        if (!applied) {
          try { await props.onRefresh?.() } catch {}
        }
      }

      const refresh = async () => {
        if (busyRef.current) return
        busyRef.current = true
        setBusy(true)
        setError('')
        setFeedbackError('')
        try {
          const state = await api('hypotheses.refresh', { personId: props.personId })
          if (!aliveRef.current) return
          await applyState(state)
          if (aliveRef.current) props.showNotice?.('ok', '已重新评估可能的方向')
        } catch (failure) {
          if (!aliveRef.current) return
          const message = failure && failure.message ? failure.message : String(failure)
          setError(`重新评估失败：${message}`)
          props.showNotice?.('err', `重新评估失败：${message}`)
        } finally {
          busyRef.current = false
          if (aliveRef.current) setBusy(false)
        }
      }

      const sendFeedback = async (hypothesis, value) => {
        if (feedbackBusyRef.current || busyRef.current) return
        const id = hypothesis && hypothesis.id ? String(hypothesis.id) : ''
        if (!id) {
          setFeedbackError('这条假设缺少标识，暂时无法提交反馈')
          return
        }
        const token = `${id}:${value}`
        feedbackBusyRef.current = token
        setFeedbackBusy(token)
        setFeedbackError('')
        try {
          const state = await api('hypotheses.feedback', { personId: props.personId, hypothesisId: id, feedback: value })
          if (!aliveRef.current) return
          await applyState(state)
          if (aliveRef.current) props.showNotice?.('ok', feedbackNoticeText(value))
        } catch (failure) {
          if (!aliveRef.current) return
          const message = failure && failure.message ? failure.message : String(failure)
          setFeedbackError(message)
          props.showNotice?.('err', `反馈提交失败：${message}`)
        } finally {
          feedbackBusyRef.current = ''
          if (aliveRef.current) setFeedbackBusy('')
        }
      }

      if (!memory) {
        return h('div', { style: S.card },
          props.memoryError
            ? h('div', null,
              h('div', { role: 'alert', style: { color: C.err, fontSize: 13, marginBottom: 8, whiteSpace: 'pre-wrap' } }, `无法加载可能的问题：${props.memoryError}`),
              h('div', { style: Object.assign({}, S.muted, { marginBottom: 10 }) }, '可能的问题依赖长期记忆与后台评估服务；请确认插件服务已更新并正在运行后重试。'),
              h(Button, { onClick: () => { void props.onRefresh?.() } }, '重新加载'))
            : h('div', { style: S.muted }, '正在加载评估结果…'))
      }

      const analysis = memory.analysis && typeof memory.analysis === 'object' ? memory.analysis : {}
      const status = typeof analysis.status === 'string' ? analysis.status : 'idle'
      const autoBusy = status === 'pending' || status === 'running'
      const hypotheses = sortHypotheses(memory.hypotheses)
      const alerts = asArray(memory.alerts).filter((alert) => alert && typeof alert === 'object')
      const summary = typeof memory.summary === 'string' ? memory.summary.trim() : ''
      const questions = asArray(memory.questions).map(itemText).filter(Boolean)
      const updatedAt = formatStamp(analysis.updatedAt)
      const modelText = typeof analysis.model === 'string' ? analysis.model
        : analysis.model && typeof analysis.model === 'object' ? String(analysis.model.model || analysis.model.name || '') : ''
      const analysisError = analysis.error ? itemText(analysis.error) : ''
      const statusText = status === 'pending' ? '已收到新记录，正在排队评估可能的方向…'
        : status === 'running' ? '正在结合长期记忆评估可能的方向…（可能需要几秒到数十秒，完成后页面会自动更新）'
          : status === 'error' ? '本次评估未完成'
            : status === 'done' ? '评估已完成'
              : '尚未评估'
      const statusColor = autoBusy ? C.brand : status === 'error' ? C.err : C.sub
      return h('div', null,
        props.globalAlerts ? null : h(AlertsBanner, { alerts }),
        h('div', { style: { border: `1px solid ${C.border2}`, borderLeft: `3px solid ${C.warn}`, borderRadius: 10, background: C.layer, padding: '10px 12px', marginBottom: 12, fontSize: 12, color: C.sub } },
          h('strong', { style: { color: C.text } }, '这不是诊断。'),
          '「可能的问题」根据你记录的长期记忆、规则与模型给出健康管理参考方向，不能替代医生面诊，也不能作为自行用药、停药或调整剂量的依据。',
          h('span', { style: { color: C.text, fontWeight: 600 } }, '如出现胸痛、呼吸困难、意识改变、严重过敏等紧急情况，请立即联系急救（如 120）或前往急诊。')),
        props.memoryError ? h('div', { style: Object.assign({}, S.warnBox, { borderColor: C.warn, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }) },
          h('span', { style: { flex: '1 1 200px' } }, `刷新失败：${props.memoryError}。当前显示的是上次加载的结果。`),
          h(Button, { small: true, onClick: () => { void props.onRefresh?.() } }, '重新加载')) : null,
        h('div', { style: S.card },
          h('div', { style: S.cardHead },
            h('div', { style: S.cardTitle }, '可能的问题（风险假设）'),
            h(Button, { small: true, kind: 'primary', onClick: () => { void refresh() }, disabled: busy }, busy ? '正在评估…' : '重新评估')),
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 12, marginBottom: 6 } },
            autoBusy ? h('span', { 'aria-hidden': true, style: { width: 8, height: 8, borderRadius: 8, background: C.brand, display: 'inline-block' } }) : null,
            h('span', { style: { color: statusColor, fontWeight: autoBusy || status === 'error' ? 600 : 400 } }, statusText),
            updatedAt ? h('span', { style: S.muted }, `最近评估：${updatedAt}`) : null,
            modelText ? h('span', { style: S.muted }, `模型：${modelText}`) : null),
          status === 'error' ? h('div', { style: Object.assign({}, S.warnBox, { borderColor: C.err, background: `color-mix(in srgb, ${C.err} 8%, transparent)` }) },
            h('div', { style: { color: C.err, fontWeight: 600, marginBottom: 2 } }, '评估暂未完成'),
            h('div', { style: { whiteSpace: 'pre-wrap', wordBreak: 'break-word' } }, analysisError || '模型或后台评估暂时不可用；规则预警与已有结果不受影响。'),
            h('div', { style: { color: C.sub, fontSize: 11, marginTop: 4 } }, '可以稍后点击右上角「重新评估」重试；如有持续或加重的不适，请直接就医，不要等待评估。')) : null,
          error ? h('div', { role: 'alert', style: { color: C.err, fontSize: 12, marginTop: 6, whiteSpace: 'pre-wrap', wordBreak: 'break-word' } }, error) : null,
          autoBusy ? h('div', { style: { color: C.sub, fontSize: 11, marginTop: 4 } }, '评估完成后页面会自动刷新；如果等了很久仍停在评估中，可以点击「重新评估」。') : null),
        summary || questions.length > 0 ? h('div', { style: S.card },
          summary ? h('div', null,
            h('div', { style: { fontSize: 12, fontWeight: 600, color: C.sub, marginBottom: 4 } }, status === 'done' ? '本次评估摘要' : '最近一次评估摘要'),
            h('div', { style: { fontSize: 13, whiteSpace: 'pre-wrap', wordBreak: 'break-word' } }, summary)) : null,
          questions.length > 0 ? h('div', { style: { marginTop: summary ? 10 : 0 } },
            h('div', { style: { fontSize: 12, fontWeight: 600, color: C.sub, marginBottom: 4 } }, '可以补充或与医生讨论的问题'),
            h('ul', { style: { margin: 0, paddingLeft: 18, fontSize: 12 } },
              questions.map((question, index) => h('li', { key: String(index), style: { marginBottom: 2, wordBreak: 'break-word' } }, question))),
            h('div', { style: { color: C.sub, fontSize: 11, marginTop: 4 } }, '在「长期记忆」里补充这些信息后再重新评估，结果会更有参考价值。')) : null) : null,
        feedbackError ? h('div', { role: 'alert', style: { color: C.err, fontSize: 12, marginBottom: 8, whiteSpace: 'pre-wrap', wordBreak: 'break-word' } }, `反馈提交失败：${feedbackError}`) : null,
        h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', marginBottom: 8 } },
          h('div', { style: { fontSize: 14, fontWeight: 600 } }, `可能的方向（${hypotheses.length}）`),
          h('div', { style: S.muted }, autoBusy ? '评估更新中，以下为已有结果（如有）' : hypotheses.length > 1 ? '按紧急程度排序，仅供与医生沟通时参考' : '仅供与医生沟通时参考')),
        hypotheses.length === 0
          ? h('div', { style: S.card },
            h('div', { style: { fontSize: 13, marginBottom: 4 } },
              status === 'done' ? '这次评估没有发现足够证据支持某个明确方向。'
                : autoBusy ? '正在评估，完成后会在这里列出可能的方向与依据。'
                  : status === 'error' ? '本次评估没有完成，暂时没有新的可能方向；可以点击「重新评估」重试。'
                    : '还没有可展示的评估结果。'),
            h('div', { style: S.muted }, '继续记录症状、用药、检查结果和医生意见，保存后会自动重新评估；如有持续或加重的不适，请及时就医，不要等待评估结果。'))
          : hypotheses.map((hypothesis, index) => h(HypothesisCard, {
            key: hypothesis.id || `hypothesis-${index}`,
            hypothesis, busy, feedbackBusy,
            onFeedback: (item, value) => { void sendFeedback(item, value) },
          })),
        h('div', { style: { color: C.sub, fontSize: 11, marginTop: 4 } },
          '以上「可能的方向」是风险假设，不是诊断，也不代表一定存在某种疾病；请以医生面诊和检查结果为准。'))
    }

    // ------------------------------------------------------------ memory tab
    function MemoryEventCard(props) {
      const event = props.event || {}
      const personId = props.personId
      const categories = props.categories || []
      const [expanded, setExpanded] = useState(false)
      const text = String(event.text || '')
      const collapsible = text.length > 180
      const shownText = collapsible && !expanded ? `${text.slice(0, 150)}…` : text
      const entities = asArray(event.entities).filter((item) => item !== null && item !== undefined)
      const entityNames = entities.map((entity) => (entity && typeof entity === 'object' ? String(entity.name || '') : String(entity)))
      const tags = asArray(event.tags).map(itemText).filter((tag) => tag.length > 0 && !entityNames.includes(tag))
      const measurements = asArray(event.measurements).filter((item) => item && typeof item === 'object')
      const sources = asArray(event.sources).filter((item) => item && typeof item === 'object')
      const title = String(event.title || '').trim() || memoryCategoryLabel(categories, event.category)
      const created = formatStamp(event.createdAt)
      const createdClock = created.length >= 16 ? created.slice(11, 16) : ''
      return h('div', { style: { border: `1px solid ${C.border}`, borderRadius: 9, background: C.layer2, padding: '9px 11px', marginBottom: 8 } },
        h('div', { style: { display: 'flex', alignItems: 'flex-start', gap: 8, flexWrap: 'wrap' } },
          h('div', { style: { flex: '1 1 220px', minWidth: 0 } },
            h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } },
              h(Chip, { tone: memoryCategoryTone(event.category) }, memoryCategoryLabel(categories, event.category)),
              h('strong', { style: { fontSize: 13, wordBreak: 'break-word' } }, title),
              event.kind === 'wearable' ? h(Chip, { tone: 'idle' }, '手环导入') : null,
              createdClock ? h('span', { style: { color: C.sub, fontSize: 11 } }, createdClock) : null),
            shownText.length > 0
              ? h('div', { style: { fontSize: 13, marginTop: 5, whiteSpace: 'pre-wrap', wordBreak: 'break-word', color: C.text } }, shownText)
              : h('div', { style: { fontSize: 12, marginTop: 5, color: C.sub } }, '（仅附件，建议补充一句文字说明，便于以后检索）'),
            collapsible ? h('button', {
              type: 'button',
              style: { border: 'none', background: 'transparent', color: C.brand, cursor: 'pointer', padding: '2px 0', font: 'inherit', fontSize: 12 },
              onClick: () => setExpanded((current) => !current),
            }, expanded ? '收起全文' : '展开全文') : null,
            measurements.length > 0 ? h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 5, marginTop: 6, alignItems: 'center' } },
              h('span', { style: { fontSize: 11, color: C.sub } }, '测量：'),
              measurements.map((item, index) => h('span', { key: `${item.metric || item.label || 'm'}-${index}`, style: S.chip('ok') },
                `${item.label || item.metric || '指标'} ${item.value}${item.unit ? ` ${item.unit}` : ''}`))) : null,
            entities.length > 0 || tags.length > 0 ? h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 5, marginTop: 6 } },
              entities.map((entity, index) => {
                const name = entity && typeof entity === 'object' ? String(entity.name || '') : String(entity)
                const type = entity && typeof entity === 'object' ? String(entity.type || '') : ''
                if (name.length === 0) return null
                return h('span', { key: `e-${index}-${name}`, title: type ? `实体类型：${type}` : undefined, style: S.chip('brand') }, name)
              }),
              tags.map((tag, index) => h('span', { key: `t-${index}-${tag}`, style: S.chip() }, `#${tag}`))) : null,
            sources.length > 0 ? h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 5, marginTop: 6, alignItems: 'center' } },
              h('span', { style: { fontSize: 11, color: C.sub } }, '来源：'),
              sources.map((source, index) => {
                const label = `${sourceKindLabel(source.kind)} · ${source.fileName || '附件'}`
                const titleText = [source.fileName || '附件', source.mime || '', formatFileSize(source.bytes)].filter(Boolean).join(' · ')
                if (source.blobId) {
                  return h('a', {
                    key: source.blobId || String(index),
                    href: memoryFileUrl(personId, source.blobId),
                    target: '_blank', rel: 'noreferrer',
                    title: `${titleText}（在新窗口打开原始附件）`,
                    style: Object.assign({}, S.chip('brand'), { textDecoration: 'none' }),
                  }, label)
                }
                return h('span', { key: String(index), title: titleText || undefined, style: S.chip() }, label)
              })) : null),
          h('div', { style: { display: 'flex', gap: 5, flexShrink: 0 } },
            h(Button, { small: true, disabled: props.busy, onClick: () => props.onEdit?.(event) }, '编辑'),
            h(Button, { small: true, kind: 'danger', disabled: props.busy, onClick: () => props.onDelete?.(event) }, '删除'))))
    }

    function MemoryEditDialog(props) {
      const event = props.event || {}
      const [text, setText] = useState(event.text || '')
      const [date, setDate] = useState(event.date || '')
      const [category, setCategory] = useState(event.category || 'other')
      const [error, setError] = useState('')
      const [busy, setBusy] = useState(false)
      const categories = Array.isArray(props.categories) && props.categories.length > 0
        ? props.categories
        : Object.keys(MEMORY_CATEGORY_LABELS).map((key) => ({ key, label: MEMORY_CATEGORY_LABELS[key] }))
      const hasSources = asArray(event.sources).length > 0
      const submit = async () => {
        if (busy) return
        const cleaned = text.trim()
        if (cleaned.length === 0 && !hasSources) {
          setError('记忆内容不能为空')
          return
        }
        setBusy(true)
        setError('')
        try {
          await props.onSave({ text: cleaned, date, category })
        } catch (failure) {
          setError(failure && failure.message ? failure.message : String(failure))
        } finally {
          setBusy(false)
        }
      }
      return h(Modal, { title: '编辑记忆', onClose: props.onClose, width: 700 },
        h('div', { style: Object.assign({}, S.muted, { marginBottom: 8 }) }, '修改后会重新抽取实体与测量值，并触发「可能的问题」重新评估。'),
        h(Field, { label: '内容' }, h('textarea', {
          style: Object.assign({}, S.input, { minHeight: 130, resize: 'vertical', lineHeight: 1.6 }),
          value: text, placeholder: '记录内容…',
          onChange: (changeEvent) => setText(changeEvent.target.value),
        })),
        h('div', { style: S.grid2 },
          h(Field, { label: '日期' }, h(TextInput, { type: 'date', value: date, onChange: setDate })),
          h(Field, { label: '类型' }, h('select', { style: S.input, value: category, onChange: (changeEvent) => setCategory(changeEvent.target.value) },
            categories.map((item) => h('option', { key: item.key, value: item.key }, item.label || MEMORY_CATEGORY_LABELS[item.key] || item.key))))),
        hasSources ? h('div', { style: Object.assign({}, S.muted, { marginTop: 6 }) }, `这条记忆保留了 ${asArray(event.sources).length} 个附件；编辑文字或分类不会移除附件。`) : null,
        error ? h('div', { role: 'alert', style: { color: C.err, fontSize: 12, marginTop: 8, whiteSpace: 'pre-wrap' } }, error) : null,
        h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 } },
          h(Button, { onClick: props.onClose, disabled: busy }, '取消'),
          h(Button, { kind: 'primary', onClick: () => { void submit() }, disabled: busy }, busy ? '保存中…' : '保存修改')))
    }

    function MemoryTab(props) {
      const { personId, memory, memoryError, showNotice } = props
      const initialToday = props.today || (memory && memory.today) || ''
      const [text, setText] = useState('')
      const [date, setDate] = useState(initialToday)
      const [sources, setSources] = useState([])
      const [uploadNotes, setUploadNotes] = useState([])
      const [uploading, setUploading] = useState(false)
      const [voiceBusy, setVoiceBusy] = useState(false)
      const [saving, setSaving] = useState(false)
      const [error, setError] = useState('')
      const [dragOver, setDragOver] = useState(false)
      const [recording, setRecording] = useState(false)
      const [starting, setStarting] = useState(false)
      const [stopping, setStopping] = useState(false)
      const [recSeconds, setRecSeconds] = useState(0)
      const [recHint, setRecHint] = useState('')
      const [query, setQuery] = useState('')
      const [category, setCategory] = useState('')
      const [results, setResults] = useState(null)
      const [searching, setSearching] = useState(false)
      const [searchError, setSearchError] = useState('')
      const [refreshing, setRefreshing] = useState(false)
      const [editEvent, setEditEvent] = useState(null)
      const [deleteTarget, setDeleteTarget] = useState(null)
      const [deleteBusy, setDeleteBusy] = useState(false)
      const [deleteError, setDeleteError] = useState('')
      const [exporting, setExporting] = useState(false)

      const aliveRef = useRef(true)
      const fileInputRef = useRef(null)
      const dateRef = useRef(date)
      const dateTouchedRef = useRef(false)
      const uploadingRef = useRef(false)
      const voiceBusyRef = useRef(false)
      const savingRef = useRef(false)
      const startingRef = useRef(false)
      const recordingRef = useRef(false)
      const stoppingRef = useRef(false)
      const recorderRef = useRef(null)
      const streamRef = useRef(null)
      const chunksRef = useRef([])
      const recordTimerRef = useRef(null)
      const recordStartedRef = useRef(0)
      const dragDepthRef = useRef(0)
      const searchSeqRef = useRef(0)
      const deleteBusyRef = useRef(false)

      useEffect(() => {
        aliveRef.current = true
        return () => {
          aliveRef.current = false
          searchSeqRef.current += 1
          stopRecordingResources()
        }
      }, [])

      useEffect(() => {
        dateRef.current = date
      }, [date])

      useEffect(() => {
        if (!dateTouchedRef.current && !date && initialToday) {
          dateRef.current = initialToday
          setDate(initialToday)
        }
      }, [initialToday, date])

      // ------------------------------------------------------ recording helpers
      function clearRecordTimer() {
        if (recordTimerRef.current !== null && recordTimerRef.current !== undefined) {
          clearInterval(recordTimerRef.current)
          recordTimerRef.current = null
        }
      }

      function stopStreamTracks() {
        const stream = streamRef.current
        streamRef.current = null
        if (stream && typeof stream.getTracks === 'function') {
          for (const track of stream.getTracks()) {
            try { track.stop() } catch {}
          }
        }
      }

      /** Release timer, MediaRecorder handlers, MediaStream tracks and pending chunks. */
      function stopRecordingResources() {
        clearRecordTimer()
        startingRef.current = false
        recordingRef.current = false
        stoppingRef.current = false
        const recorder = recorderRef.current
        recorderRef.current = null
        if (recorder) {
          recorder.ondataavailable = null
          recorder.onstop = null
          recorder.onerror = null
          try { if (recorder.state !== 'inactive' && typeof recorder.stop === 'function') recorder.stop() } catch {}
        }
        chunksRef.current = []
        stopStreamTracks()
      }

      // ---------------------------------------------------------- upload helpers
      function applyUploadResult(data) {
        if (!data || typeof data !== 'object') return
        const piece = typeof data.text === 'string' ? data.text.trim() : ''
        if (piece.length > 0) {
          setText((current) => {
            const trimmed = String(current || '').replace(/\s+$/, '')
            return trimmed.length === 0 ? piece : `${trimmed}\n${piece}`
          })
        }
        if (data.source && typeof data.source === 'object') {
          const source = data.source
          setSources((current) => {
            const exists = source.blobId && current.some((item) => item && item.blobId === source.blobId && item.kind === source.kind)
            return exists ? current : current.concat([source])
          })
        }
        const warnings = asArray(data.warnings).map(itemText).filter(Boolean)
        if (warnings.length > 0) {
          setUploadNotes((current) => current.concat(warnings))
          showNotice?.('err', warnings.join('；'))
        }
      }

      async function handleFiles(fileList) {
        const files = Array.from(fileList || []).filter(Boolean)
        if (files.length === 0 || !aliveRef.current) return
        if (uploadingRef.current || voiceBusyRef.current) {
          showNotice?.('err', '正在解析上一批文件，请稍候…')
          return
        }
        if (savingRef.current) {
          showNotice?.('err', '正在保存，请稍候…')
          return
        }
        if (recordingRef.current || startingRef.current || stoppingRef.current) {
          showNotice?.('err', '正在录音，请先停止录音再添加文件')
          return
        }
        uploadingRef.current = true
        setUploading(true)
        setError('')
        setUploadNotes([])
        const targetDate = dateRef.current
        const failures = []
        try {
          for (const file of files) {
            if (!aliveRef.current) break
            try {
              let data
              if (isAudioFile(file)) {
                let wav
                try {
                  wav = await audioBlobToWav(file)
                } catch (decodeFailure) {
                  throw new Error(`音频解码失败（${(decodeFailure && decodeFailure.message) || '格式不受支持'}）`)
                }
                if (!aliveRef.current) break
                const baseName = String(file.name || 'audio').replace(/\.[^.]+$/, '') || 'audio'
                data = await uploadMemoryBlob(personId, wav, `${baseName}.wav`, 'audio/wav', 'voice', targetDate)
              } else {
                data = await uploadMemoryBlob(personId, file, file.name || 'attachment', memoryFileMime(file), 'file', targetDate)
              }
              if (!aliveRef.current) break
              applyUploadResult(data)
            } catch (failure) {
              const message = failure && failure.message ? failure.message : String(failure)
              failures.push(`「${file.name || '未命名文件'}」：${message}`)
            }
          }
        } finally {
          uploadingRef.current = false
          if (aliveRef.current) {
            setUploading(false)
            if (failures.length > 0) {
              const summary = failures.join('；')
              setError(`部分文件处理失败：${summary}`)
              showNotice?.('err', summary)
            }
          }
        }
      }

      async function startRecording() {
        if (startingRef.current || recordingRef.current || stoppingRef.current || voiceBusyRef.current || uploadingRef.current || savingRef.current) return
        setError('')
        setUploadNotes([])
        if (typeof navigator === 'undefined' || !navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
          setError('当前浏览器不支持麦克风录音。请改用「添加文件」上传音频文件，或直接输入文字记录。')
          showNotice?.('err', '当前浏览器不支持麦克风录音')
          return
        }
        if (typeof MediaRecorder === 'undefined') {
          setError('当前浏览器不支持录音（缺少 MediaRecorder）。请改用「添加文件」上传音频文件，或直接输入文字记录。')
          showNotice?.('err', '当前浏览器不支持录音')
          return
        }
        startingRef.current = true
        setStarting(true)
        setRecHint('正在准备麦克风…')
        let stream
        try {
          stream = await navigator.mediaDevices.getUserMedia({ audio: true })
        } catch (failure) {
          startingRef.current = false
          if (!aliveRef.current) return
          setStarting(false)
          setRecHint('')
          const name = failure && (failure.name || failure.code) ? String(failure.name || failure.code) : ''
          let message
          if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') message = '没有麦克风权限，无法录音。请在浏览器地址栏允许本页使用麦克风后重试；也可以改用「添加文件」上传音频，或直接输入文字。'
          else if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError') message = '没有检测到可用的麦克风。请连接麦克风后重试，或改用「添加文件」上传音频/直接输入文字。'
          else if (name === 'NotReadableError' || name === 'TrackStartError') message = '麦克风正被其他程序占用，暂时无法录音。请关闭占用麦克风的程序后重试，或直接输入文字。'
          else message = `无法开始录音：${(failure && failure.message) || '未知错误'}。可以改用「添加文件」上传音频，或直接输入文字。`
          setError(message)
          showNotice?.('err', '无法开始录音')
          return
        }
        if (!aliveRef.current) {
          startingRef.current = false
          if (stream && typeof stream.getTracks === 'function') {
            for (const track of stream.getTracks()) { try { track.stop() } catch {} }
          }
          return
        }
        const releaseStream = () => {
          if (stream && typeof stream.getTracks === 'function') {
            for (const track of stream.getTracks()) { try { track.stop() } catch {} }
          }
          if (streamRef.current === stream) streamRef.current = null
        }
        let recorder
        try {
          const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4']
          let mimeType = ''
          if (typeof MediaRecorder.isTypeSupported === 'function') {
            for (const candidate of candidates) {
              if (MediaRecorder.isTypeSupported(candidate)) { mimeType = candidate; break }
            }
          }
          recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream)
        } catch (failure) {
          startingRef.current = false
          releaseStream()
          if (!aliveRef.current) return
          setStarting(false)
          setRecHint('')
          setError(`无法开始录音：${(failure && failure.message) || '麦克风初始化失败'}。请改用「添加文件」上传音频，或直接输入文字。`)
          showNotice?.('err', '无法开始录音')
          return
        }
        streamRef.current = stream
        recorderRef.current = recorder
        chunksRef.current = []
        const recorderMime = recorder.mimeType || 'audio/webm'
        recorder.ondataavailable = (event) => {
          if (event && event.data && event.data.size > 0) chunksRef.current.push(event.data)
        }
        recorder.onerror = (event) => {
          clearRecordTimer()
          recordingRef.current = false
          startingRef.current = false
          stoppingRef.current = false
          releaseStream()
          recorderRef.current = null
          chunksRef.current = []
          if (!aliveRef.current) return
          setRecording(false)
          setStarting(false)
          setStopping(false)
          setRecHint('')
          setRecSeconds(0)
          const reason = event && event.error && event.error.message ? event.error.message : '录音过程出错'
          setError(`录音中断：${reason}。请重试，或直接输入文字记录。`)
          showNotice?.('err', '录音中断')
        }
        recorder.onstop = () => {
          clearRecordTimer()
          recordingRef.current = false
          stoppingRef.current = false
          releaseStream()
          if (recorderRef.current === recorder) recorderRef.current = null
          const chunks = chunksRef.current.slice()
          chunksRef.current = []
          if (aliveRef.current) {
            setRecording(false)
            setStopping(false)
            setRecHint('')
          }
          void finishRecording(chunks, recorderMime)
        }
        try {
          recorder.start()
        } catch (failure) {
          startingRef.current = false
          releaseStream()
          recorderRef.current = null
          chunksRef.current = []
          if (!aliveRef.current) return
          setStarting(false)
          setRecHint('')
          setError(`无法开始录音：${(failure && failure.message) || '录音启动失败'}。请改用「添加文件」上传音频，或直接输入文字。`)
          showNotice?.('err', '无法开始录音')
          return
        }
        startingRef.current = false
        recordingRef.current = true
        recordStartedRef.current = Date.now()
        setStarting(false)
        setRecording(true)
        setRecSeconds(0)
        setRecHint('正在录音…再次点击「停止录音」结束（最长 100 秒）')
        recordTimerRef.current = setInterval(() => {
          if (!aliveRef.current || !recordingRef.current) return
          const elapsed = (Date.now() - recordStartedRef.current) / 1000
          setRecSeconds(Math.min(MEMORY_MAX_RECORD_SECONDS, Math.floor(elapsed)))
          if (elapsed >= MEMORY_MAX_RECORD_SECONDS) stopRecording()
        }, 250)
      }

      function stopRecording() {
        clearRecordTimer()
        if (!recordingRef.current) return
        recordingRef.current = false
        stoppingRef.current = true
        const elapsed = recordStartedRef.current > 0 ? Math.min(MEMORY_MAX_RECORD_SECONDS, Math.floor((Date.now() - recordStartedRef.current) / 1000)) : 0
        setRecording(false)
        setStopping(true)
        setRecSeconds(elapsed)
        setRecHint('正在处理录音…')
        const recorder = recorderRef.current
        if (recorder && recorder.state !== 'inactive') {
          try {
            recorder.stop()
          } catch (failure) {
            stoppingRef.current = false
            stopStreamTracks()
            recorderRef.current = null
            chunksRef.current = []
            setStopping(false)
            setRecHint('')
            if (aliveRef.current) {
              setError(`停止录音失败：${(failure && failure.message) || '未知错误'}。请重试或直接输入文字。`)
              showNotice?.('err', '停止录音失败')
            }
          }
        } else {
          stoppingRef.current = false
          stopStreamTracks()
          recorderRef.current = null
          chunksRef.current = []
          setStopping(false)
          setRecHint('')
        }
      }

      async function finishRecording(chunks, mimeType) {
        if (!aliveRef.current) return
        if (!chunks || chunks.length === 0) {
          setRecHint('')
          setError('没有录到声音，请检查麦克风是否被静音后重试，或直接输入文字记录。')
          showNotice?.('err', '没有录到声音')
          return
        }
        if (voiceBusyRef.current || uploadingRef.current) {
          setRecHint('')
          setError('上一段语音或文件还在解析，请稍候再试。')
          return
        }
        voiceBusyRef.current = true
        setVoiceBusy(true)
        setRecHint('正在转写语音…')
        setError('')
        setUploadNotes([])
        const targetDate = dateRef.current
        try {
          const recordedBlob = new Blob(chunks, { type: mimeType || 'audio/webm' })
          if (recordedBlob.size === 0) throw new Error('没有录到声音')
          const wav = await audioBlobToWav(recordedBlob)
          if (!aliveRef.current) return
          const uploadData = await uploadMemoryBlob(personId, wav, `voice-${targetDate || 'note'}-${Date.now()}.wav`, 'audio/wav', 'voice', targetDate)
          if (!aliveRef.current) return
          applyUploadResult(uploadData)
          setRecHint('')
          setRecSeconds(0)
        } catch (failure) {
          if (!aliveRef.current) return
          const message = failure && failure.message ? failure.message : String(failure)
          setRecHint('')
          setError(`语音转写失败：${message}。录音没有保存；可以重试，或直接在文本框里输入。`)
          showNotice?.('err', `语音转写失败：${message}`)
        } finally {
          voiceBusyRef.current = false
          if (aliveRef.current) setVoiceBusy(false)
        }
      }

      function handleVoiceClick() {
        if (recordingRef.current) { stopRecording(); return }
        if (startingRef.current || stoppingRef.current) return
        void startRecording()
      }

      // ---------------------------------------------------------- note helpers
      function handleDateChange(value) {
        dateTouchedRef.current = true
        dateRef.current = value
        setDate(value)
      }

      function removeSource(index) {
        if (savingRef.current || uploadingRef.current || voiceBusyRef.current || recordingRef.current || stoppingRef.current) return
        setSources((current) => current.filter((_item, position) => position !== index))
      }

      async function applyMutationState(state) {
        let applied = false
        if (state && typeof props.onState === 'function') applied = props.onState(state) === true
        if (!applied) {
          try { await props.onRefresh?.() } catch {}
        }
      }

      async function saveMemory() {
        if (savingRef.current) return
        if (uploadingRef.current || voiceBusyRef.current) {
          showNotice?.('err', '请等待文件解析或语音转写完成后再保存')
          return
        }
        if (recordingRef.current || startingRef.current || stoppingRef.current) {
          showNotice?.('err', '请先停止录音，等待转写完成后再保存')
          return
        }
        const cleaned = text.trim()
        if (cleaned.length === 0 && sources.length === 0) {
          setError('请先写下要记录的内容，或添加文件/录音后再保存')
          return
        }
        savingRef.current = true
        setSaving(true)
        setError('')
        const payload = { personId, text: cleaned, sources, ...(date ? { date } : {}) }
        try {
          const data = await api('memory.capture', payload)
          if (!aliveRef.current) return
          setText('')
          setSources([])
          setUploadNotes([])
          setError('')
          searchSeqRef.current += 1
          setQuery('')
          setCategory('')
          setResults(null)
          setSearching(false)
          setSearchError('')
          showNotice?.('ok', '已记入长期记忆')
          await applyMutationState(data && data.state)
        } catch (failure) {
          if (!aliveRef.current) return
          const message = failure && failure.message ? failure.message : String(failure)
          setError(`保存失败：${message}`)
          showNotice?.('err', `保存失败：${message}`)
        } finally {
          savingRef.current = false
          if (aliveRef.current) setSaving(false)
        }
      }

      // --------------------------------------------------------- search helpers
      async function runSearch(nextQuery, nextCategory) {
        const q = String(nextQuery === undefined ? '' : nextQuery).trim()
        const cat = String(nextCategory === undefined ? '' : nextCategory)
        const seq = searchSeqRef.current + 1
        searchSeqRef.current = seq
        if (q.length === 0 && cat.length === 0) {
          setSearching(false)
          setSearchError('')
          setResults(null)
          return
        }
        setSearching(true)
        setSearchError('')
        try {
          const payload = { personId, query: q, ...(cat ? { category: cat } : {}) }
          const data = await api('memory.search', payload)
          if (!aliveRef.current || seq !== searchSeqRef.current) return
          const events = asArray(data && data.events)
          const total = Number(data && data.total)
          setResults({ events, total: Number.isFinite(total) ? total : events.length, query: (data && data.query) || q, category: cat })
        } catch (failure) {
          if (!aliveRef.current || seq !== searchSeqRef.current) return
          const message = failure && failure.message ? failure.message : String(failure)
          setSearchError(message)
          showNotice?.('err', `搜索失败：${message}`)
        } finally {
          if (aliveRef.current && seq === searchSeqRef.current) setSearching(false)
        }
      }

      function handleSearchSubmit(event) {
        event.preventDefault()
        void runSearch(query, category)
      }

      function clearSearch() {
        searchSeqRef.current += 1
        setQuery('')
        setCategory('')
        setSearchError('')
        setSearching(false)
        setResults(null)
      }

      async function refreshTimeline() {
        if (refreshing) return
        setRefreshing(true)
        try {
          try { await props.onRefresh?.() } catch {}
          if (results !== null && aliveRef.current) await runSearch(query, category)
        } finally {
          if (aliveRef.current) setRefreshing(false)
        }
      }

      // --------------------------------------------------- edit / delete / export
      async function saveEdit(patch) {
        const target = editEvent
        if (!target) return
        const data = await api('memory.update', { personId, eventId: target.id, patch })
        if (!aliveRef.current) return
        setEditEvent(null)
        showNotice?.('ok', '记忆已更新')
        await applyMutationState(data && data.state)
        if (results !== null && aliveRef.current) await runSearch(query, category)
      }

      function askDelete(event) {
        setDeleteError('')
        setDeleteTarget(event)
      }

      async function confirmDelete() {
        const target = deleteTarget
        if (!target || deleteBusyRef.current) return
        deleteBusyRef.current = true
        setDeleteBusy(true)
        setDeleteError('')
        try {
          const data = await api('memory.delete', { personId, eventId: target.id })
          if (!aliveRef.current) return
          setDeleteTarget(null)
          showNotice?.('ok', '记忆已删除')
          await applyMutationState(data && data.state)
          if (results !== null && aliveRef.current) await runSearch(query, category)
        } catch (failure) {
          if (!aliveRef.current) return
          const message = failure && failure.message ? failure.message : String(failure)
          setDeleteError(message)
          showNotice?.('err', `删除失败：${message}`)
        } finally {
          deleteBusyRef.current = false
          if (aliveRef.current) setDeleteBusy(false)
        }
      }

      async function exportMemory() {
        if (exporting) return
        setExporting(true)
        try {
          const data = await api('memory.export', { personId })
          const markdown = data && typeof data.markdown === 'string' ? data.markdown : ''
          if (markdown.length === 0) throw new Error('导出内容为空')
          if (typeof document === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
            throw new Error('当前环境不支持文件下载')
          }
          const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' })
          const url = URL.createObjectURL(blob)
          const anchor = document.createElement('a')
          anchor.href = url
          anchor.download = `health-memory-${personId}.md`
          anchor.style.display = 'none'
          document.body.appendChild(anchor)
          anchor.click()
          anchor.remove()
          setTimeout(() => { try { URL.revokeObjectURL(url) } catch {} }, 2000)
          showNotice?.('ok', '已导出长期记忆 Markdown')
        } catch (failure) {
          if (!aliveRef.current) return
          const message = failure && failure.message ? failure.message : String(failure)
          showNotice?.('err', `导出失败：${message}`)
        } finally {
          if (aliveRef.current) setExporting(false)
        }
      }

      // ------------------------------------------------------------ drag & drop
      function handleDragEnter(event) {
        if (!dragHasFiles(event)) return
        event.preventDefault()
        event.stopPropagation()
        dragDepthRef.current += 1
        setDragOver(true)
      }

      function handleDragOver(event) {
        if (!dragHasFiles(event)) return
        event.preventDefault()
        event.stopPropagation()
        if (event.dataTransfer) {
          try { event.dataTransfer.dropEffect = 'copy' } catch {}
        }
        setDragOver(true)
      }

      function handleDragLeave(event) {
        if (!dragHasFiles(event)) return
        event.preventDefault()
        event.stopPropagation()
        dragDepthRef.current = Math.max(0, dragDepthRef.current - 1)
        if (dragDepthRef.current === 0) setDragOver(false)
      }

      function handleDrop(event) {
        if (!dragHasFiles(event)) return
        event.preventDefault()
        event.stopPropagation()
        dragDepthRef.current = 0
        setDragOver(false)
        const files = event.dataTransfer && event.dataTransfer.files ? Array.from(event.dataTransfer.files) : []
        if (files.length > 0) void handleFiles(files)
      }

      function resetDrag() {
        dragDepthRef.current = 0
        setDragOver(false)
      }

      if (!memory) {
        return h('div', { style: S.card },
          memoryError
            ? h('div', null,
              h('div', { role: 'alert', style: { color: C.err, fontSize: 13, marginBottom: 8, whiteSpace: 'pre-wrap' } }, `长期记忆加载失败：${memoryError}`),
              h('div', { style: Object.assign({}, S.muted, { marginBottom: 10 }) }, '请确认插件服务已更新并正在运行；如果刚保存过记录，可以稍后重试。'),
              h(Button, { onClick: () => { void props.onRefresh?.() } }, '重新加载'))
            : h('div', { style: S.muted }, '正在加载长期记忆…'))
      }

      const categories = Array.isArray(memory.categories) && memory.categories.length > 0
        ? memory.categories
        : Object.keys(MEMORY_CATEGORY_LABELS).map((key) => ({ key, label: MEMORY_CATEGORY_LABELS[key] }))
      const stats = memory.stats && typeof memory.stats === 'object' ? memory.stats : {}
      const timelineEvents = asArray(memory.events)
      const activeEvents = results !== null ? asArray(results.events) : timelineEvents
      const shownEvents = activeEvents.slice(0, MEMORY_TIMELINE_LIMIT)
      const groups = groupEventsByDate(shownEvents)
      const searchingFirst = searching && results === null
      const listEvents = searchingFirst ? [] : shownEvents
      const listGroups = searchingFirst ? [] : groups
      const timelineTotal = Number.isFinite(Number(stats.total)) ? Number(stats.total) : timelineEvents.length
      const displayTotal = results !== null ? results.total : timelineTotal
      const hasFilter = query.trim().length > 0 || category.length > 0
      const busyForActions = saving || uploading || voiceBusy
      const voiceStatus = starting ? '正在准备麦克风…'
        : stopping ? '正在处理录音…'
          : recording ? `正在录音 ${formatClock(recSeconds)} / ${MEMORY_MAX_RECORD_SECONDS} 秒（再次点击「停止录音」结束）`
            : voiceBusy ? (recHint || '正在转写语音…')
              : recHint
      const voiceLabel = starting ? '准备麦克风…' : stopping ? '处理录音…' : recording ? `停止录音 ${formatClock(recSeconds)}` : voiceBusy ? '正在转写…' : '语音记录'
      const countText = searching ? '搜索中…' : results !== null ? `找到 ${displayTotal} 条` : `共 ${displayTotal} 条记忆`

      return h('div', null,
        memoryError ? h('div', { style: Object.assign({}, S.warnBox, { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }) },
          h('span', { style: { flex: '1 1 200px' } }, `刷新失败：${memoryError}。当前显示的是上次加载的结果。`),
          h(Button, { small: true, onClick: () => { void props.onRefresh?.() } }, '重新加载')) : null,
        h('div', {
          style: Object.assign({}, S.card, {
            border: `1px ${dragOver ? 'solid' : 'dashed'} ${dragOver ? C.brand : C.border}`,
            background: dragOver ? `color-mix(in srgb, ${C.brand} 7%, ${C.layer})` : C.layer,
            transition: 'border-color 120ms ease, background 120ms ease',
          }),
          onDragEnter: handleDragEnter,
          onDragOver: handleDragOver,
          onDragLeave: handleDragLeave,
          onDrop: handleDrop,
          onDragEnd: resetDrag,
        },
          h('div', { style: S.cardHead },
            h('div', { style: S.cardTitle }, '记一笔'),
            h('span', { style: S.muted }, '记录症状、用药、医生的话、检查或手环数据；保存后立即进入长期记忆')),
          h('textarea', {
            style: Object.assign({}, S.input, { minHeight: 96, resize: 'vertical', lineHeight: 1.6 }),
            value: text,
            placeholder: '今天哪里不舒服？吃了什么药？医生说了什么？…',
            'aria-label': '快速记录内容',
            disabled: saving,
            onChange: (event) => setText(event.target.value),
          }),
          dragOver
            ? h('div', { style: { marginTop: 6, fontSize: 12, color: C.brand, fontWeight: 600 } }, '松开即可添加到记忆（PDF、图片、文本或音频；音频会转成文字后加入）')
            : h('div', { style: { marginTop: 6, fontSize: 11, color: C.sub } }, '也可以把 PDF、图片、文本或音频文件拖到这张卡片，或点击「添加文件」；音频会转写为文字并保留原始文件。'),
          sources.length > 0 ? h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8, alignItems: 'center' } },
            h('span', { style: { fontSize: 11, color: C.sub } }, `已添加附件（${sources.length}）：`),
            sources.map((source, index) => {
              const label = `${sourceKindLabel(source.kind)} · ${source.fileName || '附件'}`
              const link = source.blobId
                ? h('a', {
                  href: memoryFileUrl(personId, source.blobId), target: '_blank', rel: 'noreferrer',
                  title: `${source.fileName || '附件'}（在新窗口打开原始附件）`,
                  style: { color: 'inherit', textDecoration: 'none', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 260 },
                }, label)
                : h('span', { title: label, style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 260 } }, label)
              return h('span', { key: source.blobId || `${source.kind || 's'}-${index}`, style: Object.assign({}, S.chip('brand'), { gap: 4, paddingRight: 3 }) },
                link,
                h('button', {
                  type: 'button', title: '移除这个附件', 'aria-label': `移除附件 ${source.fileName || ''}`,
                  disabled: busyForActions || recording || starting || stopping,
                  style: { border: 'none', background: 'transparent', color: 'inherit', cursor: busyForActions || recording || starting || stopping ? 'default' : 'pointer', padding: '0 2px', font: 'inherit', fontSize: 13, lineHeight: 1 },
                  onClick: () => removeSource(index),
                }, '×'))
            })) : null,
          uploadNotes.length > 0 ? h('div', { style: Object.assign({}, S.warnBox, { marginTop: 8, marginBottom: 0 }) },
            h('div', { style: { fontWeight: 600, marginBottom: 2 } }, '附件解析提示'),
            uploadNotes.map((note, index) => h('div', { key: String(index), style: { whiteSpace: 'pre-wrap', wordBreak: 'break-word' } }, `· ${note}`))) : null,
          h('div', { style: { display: 'flex', alignItems: 'flex-end', gap: 8, flexWrap: 'wrap', marginTop: 10 } },
            h('div', { style: { width: 154 } }, h(Field, { label: '日期' }, h(TextInput, { type: 'date', value: date, onChange: handleDateChange }))),
            h(Button, { onClick: () => { if (!busyForActions && !recording && !starting && !stopping) fileInputRef.current?.click() }, disabled: busyForActions || recording || starting || stopping }, uploading ? '正在解析…' : '添加文件'),
            h(Button, { onClick: handleVoiceClick, disabled: starting || stopping || voiceBusy || uploading || saving }, voiceLabel),
            h('div', { style: { flex: 1, minWidth: 8 } }),
            h(Button, { kind: 'primary', onClick: () => { void saveMemory() }, disabled: saving || uploading || voiceBusy || recording || starting || stopping || (!text.trim() && sources.length === 0) }, saving ? '保存中…' : '保存到记忆库')),
          h('input', {
            ref: fileInputRef, type: 'file', multiple: true,
            accept: '.pdf,image/*,.txt,.md,.csv,.json,audio/*,.wav,.mp3,.m4a,.webm,.ogg,.flac',
            style: { display: 'none' },
            onChange: (event) => {
              const picked = event.target.files ? Array.from(event.target.files) : []
              event.target.value = ''
              if (picked.length > 0) void handleFiles(picked)
            },
          }),
          voiceStatus ? h('div', { role: 'status', 'aria-live': 'polite', style: { display: 'flex', alignItems: 'center', gap: 6, marginTop: 8, fontSize: 12, color: recording ? C.err : C.sub, flexWrap: 'wrap' } },
            recording ? h('span', { 'aria-hidden': true, style: { width: 8, height: 8, borderRadius: 8, background: C.err, display: 'inline-block' } }) : null,
            h('span', null, voiceStatus)) : null,
          uploading ? h('div', { role: 'status', style: { marginTop: 8, fontSize: 12, color: C.sub } }, '正在解析文件，请稍候…（较大的 PDF/图片/语音可能需要一点时间）') : null,
          error ? h('div', { role: 'alert', style: { color: C.err, fontSize: 12, marginTop: 8, whiteSpace: 'pre-wrap', wordBreak: 'break-word' } }, error) : null),
        h('div', { style: S.card },
          h('div', { style: S.cardHead },
            h('div', null,
              h('div', { style: S.cardTitle }, '记忆时间线'),
              h('div', { style: S.muted }, [countText, stats.lastEventDate ? `最近记录 ${stats.lastEventDate}` : '', Number(stats.blobCount) > 0 ? `附件 ${stats.blobCount} 个` : ''].filter(Boolean).join(' · '))),
            h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
              h(Button, { small: true, onClick: () => { void refreshTimeline() }, disabled: refreshing || saving || deleteBusy }, refreshing ? '刷新中…' : '刷新'),
              h(Button, { small: true, onClick: () => { void exportMemory() }, disabled: exporting }, exporting ? '导出中…' : '导出 Markdown'))),
          h('form', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 8 }, onSubmit: handleSearchSubmit },
            h('input', {
              style: Object.assign({}, S.input, { flex: '1 1 200px', minWidth: 140 }),
              type: 'search', value: query, 'aria-label': '搜索长期记忆',
              placeholder: '搜索记忆，例如「头痛」「二甲双胍」「医生说过什么」',
              onChange: (event) => setQuery(event.target.value),
            }),
            h('select', {
              style: Object.assign({}, S.input, { width: 'auto', minWidth: 118 }),
              value: category, 'aria-label': '按类型筛选',
              onChange: (event) => {
                const value = event.target.value
                setCategory(value)
                void runSearch(query, value)
              },
            },
              h('option', { value: '' }, '全部类型'),
              categories.map((item) => h('option', { key: item.key, value: item.key }, item.label || MEMORY_CATEGORY_LABELS[item.key] || item.key))),
            h(Button, { kind: 'primary', small: true, onClick: () => { void runSearch(query, category) }, disabled: searching }, searching ? '搜索中…' : '搜索'),
            hasFilter || results !== null ? h(Button, { small: true, onClick: clearSearch, disabled: searching }, '清空') : null),
          searchError ? h('div', { role: 'alert', style: { color: C.err, fontSize: 12, marginBottom: 8, whiteSpace: 'pre-wrap', wordBreak: 'break-word' } }, `搜索失败：${searchError}`) : null,
          listEvents.length === 0
            ? (searchingFirst
              ? h('div', { style: { padding: '28px 12px', textAlign: 'center', color: C.sub, fontSize: 12 } }, '正在搜索…')
              : results !== null
                ? h('div', { style: S.empty },
                  h('div', null, `没有找到${results.query ? `与「${results.query}」相关的` : '符合条件的'}记忆。`),
                  h('div', { style: { marginTop: 6 } }, '试试换个关键词、放宽类型筛选，或清空筛选查看全部时间线。'))
                : h('div', { style: S.empty },
                  h('div', null, '还没有长期记忆记录。'),
                  h('div', { style: { marginTop: 6 } }, '在上方记下今天的症状、用药或医生的话，也可以把体检报告、截图或一段语音拖进来；保存后会出现在这里，并自动用于评估可能的方向。')))
            : listGroups.map((group) => h('div', { key: group.date },
              h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, margin: '12px 0 6px' } },
                h('strong', { style: { fontSize: 13 } }, group.date),
                h('span', { style: S.muted }, `${group.events.length} 条`),
                h('span', { 'aria-hidden': true, style: { flex: 1, height: 1, background: C.border, minWidth: 12 } })),
              group.events.map((event) => h(MemoryEventCard, {
                key: event.id || `${group.date}-${event.createdAt || ''}-${event.title || ''}`,
                event, personId, categories,
                busy: saving || deleteBusy,
                onEdit: (item) => setEditEvent(item),
                onDelete: (item) => askDelete(item),
              })))),
          !searchingFirst && listEvents.length > 0 && listEvents.length < displayTotal
            ? h('div', { style: Object.assign({}, S.muted, { marginTop: 8 }) }, `仅显示前 ${listEvents.length} 条，共 ${displayTotal} 条；可用搜索或类型筛选查找更早的记录。`)
            : null),
        editEvent ? h(MemoryEditDialog, {
          event: editEvent,
          categories,
          onClose: () => setEditEvent(null),
          onSave: saveEdit,
        }) : null,
        deleteTarget ? h(Modal, {
          title: '删除记忆',
          onClose: () => { if (!deleteBusyRef.current) { setDeleteTarget(null); setDeleteError('') } },
        },
          h('div', { style: { fontSize: 13, marginBottom: 8, wordBreak: 'break-word' } }, `确定删除 ${deleteTarget.date || ''} 的这条记忆「${deleteTarget.title || '未命名'}」吗？`),
          h('div', { style: Object.assign({}, S.muted, { marginBottom: 8 }) }, '删除后会从时间线和检索中移除，相关附件也不再关联；该操作不可恢复。删除后后台会基于剩余记录重新评估可能的方向。'),
          deleteError ? h('div', { role: 'alert', style: { color: C.err, fontSize: 12, marginBottom: 8, whiteSpace: 'pre-wrap', wordBreak: 'break-word' } }, `删除失败：${deleteError}`) : null,
          h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 8 } },
            h(Button, { onClick: () => { if (!deleteBusyRef.current) { setDeleteTarget(null); setDeleteError('') } }, disabled: deleteBusy }, '取消'),
            h(Button, { kind: 'danger', onClick: () => { void confirmDelete() }, disabled: deleteBusy }, deleteBusy ? '删除中…' : '确认删除'))) : null)
    }

    function HealthPanel() {
      const [view, setView] = useState({ status: 'loading', people: [], dataDir: '', today: '', model: undefined, error: '' })
      const [selectedId, setSelectedId] = useState(null)
      const [detail, setDetail] = useState(null)
      const [tab, setTab] = useState('overview')
      const [notice, setNotice] = useState(null)
      const [busyText, setBusyText] = useState('')
      const [dialog, setDialog] = useState(null)
      const [draft, setDraft] = useState(null)
      const [confirm, setConfirm] = useState(null)
      const [memory, setMemory] = useState(null)
      const [memoryError, setMemoryError] = useState('')
      const noticeTimer = useRef(null)
      const memoryRequestRef = useRef(0)

      const showNotice = useCallback((kind, text) => {
        setNotice({ kind, text })
        if (noticeTimer.current) clearTimeout(noticeTimer.current)
        noticeTimer.current = setTimeout(() => setNotice(null), 5000)
      }, [])

      const loadState = useCallback(async () => {
        try {
          const data = await api('state')
          setView({ status: 'ready', people: data.people || [], dataDir: data.dataDir || '', today: data.today || '', model: data.model, error: '' })
          return data
        } catch (error) {
          setView((current) => Object.assign({}, current, { status: 'ready', error: error.message }))
          throw error
        }
      }, [])

      const loadDetail = useCallback(async (personId) => {
        if (!personId) {
          setDetail(null)
          return
        }
        try {
          const data = await api('person.get', { id: personId })
          setDetail(data)
        } catch (error) {
          showNotice('err', error.message)
          setDetail(null)
        }
      }, [showNotice])

      // Long-term memory is isolated per member: every response is checked
      // against the latest request so a slow reply for an earlier member can
      // never write into the newly selected member's panel.
      const loadMemory = useCallback(async (personId) => {
        if (!personId) {
          memoryRequestRef.current += 1
          setMemory(null)
          setMemoryError('')
          return null
        }
        const seq = memoryRequestRef.current + 1
        memoryRequestRef.current = seq
        try {
          const data = await api('memory.state', { personId })
          if (seq !== memoryRequestRef.current) return null
          setMemory(data || null)
          setMemoryError('')
          return data
        } catch (error) {
          if (seq !== memoryRequestRef.current) return null
          setMemoryError((error && error.message) || String(error))
          return null
        }
      }, [])

      /** Apply a state returned by a mutation (capture/update/delete/refresh/feedback) directly. */
      const applyMemoryState = useCallback((nextState, personId) => {
        if (!nextState || typeof nextState !== 'object' || !personId) return false
        if (nextState.personId && nextState.personId !== personId) return false
        memoryRequestRef.current += 1
        setMemory(nextState)
        setMemoryError('')
        return true
      }, [])

      useEffect(() => {
        loadState().then((data) => {
          setSelectedId((current) => current || (data && data.people.length > 0 ? data.people[0].id : null))
        }).catch(() => {})
        return () => { if (noticeTimer.current) clearTimeout(noticeTimer.current) }
      }, [])

      useEffect(() => {
        loadDetail(selectedId)
      }, [selectedId, loadDetail])

      useEffect(() => {
        memoryRequestRef.current += 1
        setMemory(null)
        setMemoryError('')
        if (!selectedId) return
        void loadMemory(selectedId)
      }, [selectedId, loadMemory])

      // Poll while a background evaluation is queued/running. The interval is
      // recreated only when the status or member changes; an in-flight flag
      // keeps consecutive ticks from overlapping and the cleanup stops it when
      // the member switches or the panel unmounts.
      const memoryOwner = memory && (!memory.personId || memory.personId === selectedId) ? memory : null
      const analysisStatus = memoryOwner && memoryOwner.analysis && typeof memoryOwner.analysis === 'object' ? memoryOwner.analysis.status : ''
      useEffect(() => {
        if (!selectedId || (analysisStatus !== 'pending' && analysisStatus !== 'running')) return
        let cancelled = false
        let inFlight = false
        const timer = setInterval(() => {
          if (cancelled || inFlight) return
          inFlight = true
          Promise.resolve(loadMemory(selectedId)).catch(() => {}).finally(() => { inFlight = false })
        }, 1500)
        return () => {
          cancelled = true
          clearInterval(timer)
        }
      }, [selectedId, analysisStatus, loadMemory])

      const refreshAll = useCallback(async () => {
        const data = await loadState()
        if (selectedId) await Promise.all([loadDetail(selectedId), loadMemory(selectedId)])
        return data
      }, [loadState, loadDetail, loadMemory, selectedId])

      const createPerson = async (form) => {
        const data = await api('person.create', form)
        setDialog(null)
        await loadState()
        setSelectedId(data.person.id)
        showNotice('ok', `已添加成员「${data.person.name}」`)
      }

      const updatePerson = async (form) => {
        await api('person.update', form)
        setDialog(null)
        await refreshAll()
        showNotice('ok', '成员资料已更新')
      }

      const deletePerson = async () => {
        if (!detail) return
        setConfirm(null)
        await api('person.delete', { id: detail.person.id })
        setSelectedId(null)
        setDetail(null)
        await loadState()
        showNotice('ok', '成员及其健康数据已删除')
      }

      const saveDaily = async (payload) => {
        setBusyText('正在保存并生成健康建议…')
        try {
          const data = await api('record.add', { personId: detail.person.id, kind: 'daily', ...payload })
          setDialog(null)
          await refreshAll()
          if (data.warnings && data.warnings.length > 0) showNotice('err', data.warnings.join('；'))
          else showNotice('ok', '已保存日常数据，并推送本次健康风险与建议')
          setTab('advice')
        } finally {
          setBusyText('')
        }
      }

      const confirmDraft = async (payload) => {
        setBusyText('正在保存并生成健康风险与建议…')
        try {
          const data = await api('record.confirm', payload)
          setDraft(null)
          setDialog(null)
          await refreshAll()
          if (data.warnings && data.warnings.length > 0) showNotice('err', data.warnings.join('；'))
          else showNotice('ok', '体检记录已保存，本次健康风险与建议已推送')
          setTab('advice')
        } finally {
          setBusyText('')
        }
      }

      const deleteRecord = (record) => {
        setConfirm({
          title: '删除记录',
          text: `确定删除 ${record.date} 的这条${kindText(record.kind)}记录吗？该记录对应的建议也会一起删除。`,
          onConfirm: async () => {
            setConfirm(null)
            try {
              await api('record.delete', { personId: detail.person.id, recordId: record.id })
              await refreshAll()
              showNotice('ok', '记录已删除')
            } catch (error) {
              showNotice('err', error.message)
            }
          },
        })
      }

      const regenerate = async () => {
        if (!detail) return
        const records = detail.records || []
        const target = records.filter((record) => record.kind === 'checkup').at(-1) || records.at(-1)
        if (!target) {
          showNotice('err', '还没有任何记录，先保存一次体检记录')
          return
        }
        setBusyText('正在基于长寿管理框架生成健康风险与建议…')
        try {
          await api('advice.generate', { personId: detail.person.id, recordId: target.id })
          await refreshAll()
          showNotice('ok', '已重新生成并推送健康风险与建议')
          setTab('advice')
        } catch (error) {
          showNotice('err', error.message)
        } finally {
          setBusyText('')
        }
      }

      const person = detail && detail.person
      const advice = detail && detail.advice
      const modelText = view.model && view.model.model ? `${view.model.provider} / ${view.model.model}${view.model.imageSupported === false ? '（不支持图片）' : ''}` : view.model && view.model.error ? view.model.error : '—'
      const scopedMemory = memory && (!memory.personId || memory.personId === (person && person.id)) ? memory : null
      const visibleAlerts = scopedMemory ? asArray(scopedMemory.alerts).filter((alert) => alert && typeof alert === 'object') : []
      const tabs = [
        ['overview', '概览'],
        ['memory', '长期记忆'],
        ['hypotheses', '可能的问题'],
        ['history', '历史记录'],
        ['advice', '健康建议'],
      ]

      return h('div', { style: S.page },
        h(MemberList, {
          people: view.people,
          selectedId,
          onSelect: (id) => { setSelectedId(id); setTab('overview') },
          onAdd: () => setDialog('person-create'),
        }),
        h('div', { style: S.main },
          h('div', { style: S.header },
            h('div', { style: { flex: 1, minWidth: 220 } },
              person ? h(PersonHeader, {
                detail, onReport: () => setDialog('report'), onDaily: () => setDialog('daily'),
                onEditPerson: () => setDialog('person-edit'), onDeletePerson: () => setConfirm({
                  title: '删除成员',
                  text: `确定删除「${person.name}」及其全部健康数据（health.json 与报告文件）吗？此操作不可恢复。`,
                  onConfirm: deletePerson,
                }),
              }) : h('div', null,
                h('h1', { style: S.h1 }, '健康管理'),
                h('div', { style: S.muted }, '管理多人的体检报告与日常健康数据，每次更新后基于《长寿管理》框架推送健康风险与建议。')),
              h('div', { style: Object.assign({}, S.metaRow, { marginTop: 8 }) },
                h('span', null, `模型：${modelText}`),
                h('span', null, `数据目录：${view.dataDir || '—'}`))),
            h('div', { style: S.toolbar },
              h(Button, { small: true, onClick: () => { refreshAll().then(() => showNotice('ok', '已刷新')).catch((error) => showNotice('err', error.message)) } }, '刷新'))),
          view.error ? h('div', { style: Object.assign({}, S.warnBox, { margin: '10px 24px 0' }) }, `无法连接插件服务：${view.error}`) : null,
          person ? h('div', { style: S.tabs },
            tabs.map(([key, label]) => h('button', { key, type: 'button', style: S.tab(tab === key), onClick: () => setTab(key) }, label))) : null,
          h('div', { style: S.scroll },
            h('div', { style: S.content },
              !person ? h('div', { style: S.empty }, view.status === 'loading' ? '加载中…' : '先在左侧添加一个成员，或选择已有成员。')
                : h(React.Fragment, null,
                  visibleAlerts.length > 0 ? h(AlertsBanner, { alerts: visibleAlerts }) : null,
                  tab === 'overview' ? h(OverviewTab, { detail, advice, onOpenTab: setTab })
                    : tab === 'memory' ? h(MemoryTab, {
                      key: person.id,
                      personId: person.id,
                      memory: scopedMemory,
                      memoryError,
                      today: view.today || '',
                      onRefresh: () => loadMemory(person.id),
                      onState: (state) => applyMemoryState(state, person.id),
                      showNotice,
                    })
                      : tab === 'hypotheses' ? h(HypothesesTab, {
                        key: person.id,
                        personId: person.id,
                        memory: scopedMemory,
                        memoryError,
                        onRefresh: () => loadMemory(person.id),
                        onState: (state) => applyMemoryState(state, person.id),
                        showNotice,
                        globalAlerts: true,
                      })
                        : tab === 'history' ? h(HistoryTab, { detail, onRefresh: refreshAll, onDeleteRecord: deleteRecord, onBusy: setBusyText, onError: (text) => showNotice('err', text) })
                          : h(AdviceTab, { advice, onRegenerate: regenerate, busy: busyText.length > 0 }))))),
        dialog === 'person-create' ? h(PersonForm, { onClose: () => setDialog(null), onSubmit: createPerson }) : null,
        dialog === 'person-edit' && person ? h(PersonForm, { initial: person, onClose: () => setDialog(null), onSubmit: updatePerson }) : null,
        dialog === 'daily' && person ? h(DailyForm, { today: view.today, onClose: () => setDialog(null), onSubmit: saveDaily }) : null,
        dialog === 'report' && person ? h(ReportDialog, {
          personId: person.id,
          onClose: () => setDialog(null),
          onBusy: setBusyText,
          onDraft: (nextDraft) => { setDialog(null); setDraft(nextDraft) },
        }) : null,
        draft ? h(DraftDialog, { draft, personId: person ? person.id : draft.personId, today: view.today, onClose: () => setDraft(null), onSave: confirmDraft }) : null,
        confirm ? h(Modal, { title: confirm.title, onClose: () => setConfirm(null) },
          h('div', { style: { fontSize: 13, marginBottom: 16 } }, confirm.text),
          h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 8 } },
            h(Button, { onClick: () => setConfirm(null) }, '取消'),
            h(Button, { kind: 'danger', onClick: confirm.onConfirm }, '确认删除'))) : null,
        notice ? h('div', { style: S.notice(notice.kind) }, notice.text) : null,
        busyText ? h('div', { style: S.busy }, h('span', { style: { width: 8, height: 8, borderRadius: 8, background: C.brand, display: 'inline-block' } }), busyText) : null)
    }

    function PanelIcon(props) {
      const size = props && props.size ? props.size : 18
      const active = props && props.active
      return h('svg', {
        viewBox: '0 0 24 24', width: size, height: size, 'aria-hidden': true,
        style: { display: 'block', color: active ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-label-secondary)' },
      },
      h('path', {
        d: 'M12 20.5s-7.5-4.7-7.5-10.2A4.3 4.3 0 0 1 12 7.2a4.3 4.3 0 0 1 7.5 3.1c0 5.5-7.5 10.2-7.5 10.2z',
        fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinejoin: 'round',
      }),
      h('path', { d: 'M8.5 12.5h2l1.1-2.4 1.7 4.6 1.2-2.2h2.2', fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round' }))
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: PANEL_ID }, HealthPanel))
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist', id: PANEL_ID, order: 6, label: () => '健康管理',
        }, PanelIcon))
      },
    }
  },
})
