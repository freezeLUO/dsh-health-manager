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
      border: 'var(--dsw-alias-border-l1)',
      border2: 'var(--dsw-alias-border-l2)',
      text: 'var(--dsw-alias-label-primary)',
      sub: 'var(--dsw-alias-label-secondary)',
      brand: 'var(--dsw-alias-brand-primary)',
      primary: 'var(--dsw-alias-button-primary-fill)',
      primaryHover: 'var(--dsw-alias-button-primary-hover)',
      onPrimary: 'var(--dsw-alias-label-primary-foreground)',
      hover: 'var(--dsw-alias-interactive-bg-hover)',
      hoverDanger: 'var(--dsw-alias-interactive-bg-hover-danger)',
      mask: 'var(--dsw-alias-bg-mask-1)',
      elevationPanel: 'var(--dsw-elevation-panel)',
      elevationProminent: 'var(--dsw-elevation-prominent)',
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
        font: 'inherit',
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
        background: kind === 'primary' ? C.primary : 'transparent',
        color: kind === 'primary' ? C.onPrimary : kind === 'danger' ? C.err : C.text,
        opacity: 1,
      }),
      btnSmall: { padding: '2px 8px', fontSize: 11, borderRadius: 6 },
      input: { width: '100%', boxSizing: 'border-box', padding: '6px 9px', borderRadius: 7, border: `1px solid ${C.border2}`, background: C.layer2, color: C.text, font: 'inherit', fontSize: 12 },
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
      overlay: { position: 'fixed', inset: 0, background: C.mask, display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 24 },
      dialog: { width: 'min(760px, 100%)', maxHeight: '86vh', overflow: 'auto', background: C.layer, border: `1px solid ${C.border2}`, borderRadius: 12, padding: 20, boxShadow: C.elevationProminent },
      dialogHead: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 12 },
      dialogTitle: { fontSize: 15, fontWeight: 600 },
      close: { border: 'none', background: 'transparent', color: C.sub, cursor: 'pointer', fontSize: 18, lineHeight: 1, padding: 2 },
      notice: (kind) => ({
        position: 'fixed', top: 16, left: '50%', transform: 'translateX(-50%)', zIndex: 1200, padding: '8px 16px', borderRadius: 8,
        fontSize: 12, color: C.text, background: C.layer, boxShadow: C.elevationProminent, maxWidth: '70vw',
        border: `1px solid color-mix(in srgb, ${kind === 'err' ? C.err : C.ok} 45%, ${C.border2})`,
      }),
      busy: { position: 'fixed', bottom: 22, right: 24, zIndex: 1200, display: 'flex', alignItems: 'center', gap: 8, padding: '8px 14px', borderRadius: 999, background: C.layer2, border: `1px solid ${C.border2}`, color: C.text, fontSize: 12, boxShadow: C.elevationProminent },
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
            : value === 'ruled-out' ? '已记录：已就医排除'
              : value === 'dismissed' ? '已记录：不像我的情况'
                : value === 'confirmed' ? '已记录：医生已确认'
                  : value === 'restore' ? '已恢复这条线索'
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

    // ------------------------------------------ clue & decision display helpers
    // 「健康线索」v2：活跃线索（clues）与用户决定（decisions）分离。旧的
    // hypotheses/urgency/nextSteps/cannotMiss 字段仍作为兼容兜底。
    const CLUE_PRIORITY_LEVELS = [
      { key: 'soon', label: '建议尽快门诊', tone: 'err', color: C.err, rank: 0 },
      { key: 'routine', label: '建议近期门诊', tone: 'warn', color: C.warn, rank: 1 },
      { key: 'watch', label: '继续观察', tone: 'ok', color: C.ok, rank: 2 },
    ]

    /** Priority is one of soon / routine / watch; legacy urgency maps onto it. */
    function cluePriorityInfo(priority) {
      const value = priority && typeof priority === 'object'
        ? String(priority.key || priority.label || '').trim()
        : String(priority || '').trim()
      const direct = CLUE_PRIORITY_LEVELS.find((item) => item.key === value)
      if (direct) return direct
      if (value === 'emergency' || value === 'urgent') return CLUE_PRIORITY_LEVELS[0]
      if (value === 'see-doctor') return CLUE_PRIORITY_LEVELS[1]
      return CLUE_PRIORITY_LEVELS[2]
    }

    function clueDecisionLabel(value) {
      return value === 'dismissed' ? '不像我的情况'
        : value === 'ruled-out' ? '已就医排除'
          : value === 'confirmed' ? '医生已确认'
            : value === 'restore' ? '已恢复'
              : String(value || '')
    }

    function clueSourceLabel(source) {
      const value = String(source || '').trim()
      if (!value) return ''
      if (value === 'rule') return '规则'
      if (value === 'catalog+llm') return '线索目录 + 模型'
      if (value === 'catalog') return '线索目录'
      if (value === 'llm') return '模型'
      if (value === 'deep') return '深度复核'
      if (value === 'legacy') return '旧数据'
      return value
    }

    /** Map a legacy hypothesis status/feedback value onto a v2 decision value. */
    function legacyDecisionValue(hypothesis) {
      if (!hypothesis || typeof hypothesis !== 'object') return ''
      const raw = hypothesisFeedbackValue(hypothesis) || (typeof hypothesis.status === 'string' ? hypothesis.status : '')
      if (raw === 'dismissed' || raw === 'not-relevant') return 'dismissed'
      if (raw === 'ruled-out') return 'ruled-out'
      if (raw === 'doctor-confirmed' || raw === 'confirmed') return 'confirmed'
      return ''
    }

    /** Normalize one active clue, falling back to the legacy hypothesis shape. */
    function normalizeClue(raw) {
      if (!raw || typeof raw !== 'object') return null
      const id = raw.id !== undefined && raw.id !== null && String(raw.id).length > 0 ? String(raw.id)
        : raw.key !== undefined && raw.key !== null ? String(raw.key) : ''
      if (!id) return null
      const title = itemText(raw.title) || itemText(raw.observedPattern) || itemText(raw.label)
        || itemText(raw.condition) || itemText(raw.conditionDirection) || '需要留意的健康线索'
      const condition = itemText(raw.condition) || itemText(raw.conditionDirection) || ''
      const nextSteps = asArray(raw.nextSteps).filter((step) => step !== null && step !== undefined && (typeof step !== 'object' || Object.keys(step).length > 0))
      let action = null
      if (raw.action && typeof raw.action === 'object') {
        action = {
          type: raw.action.type ? String(raw.action.type) : '',
          department: itemText(raw.action.department || raw.action.specialty),
          text: itemText(raw.action),
          timeframe: itemText(raw.action.timeframe || raw.action.when),
        }
      } else if (typeof raw.action === 'string' && raw.action.trim()) {
        action = { type: '', department: '', text: raw.action.trim(), timeframe: '' }
      } else {
        const first = nextSteps[0]
        if (first && typeof first === 'object') {
          action = {
            type: first.type ? String(first.type) : '',
            department: itemText(first.department || first.specialty),
            text: itemText(first),
            timeframe: itemText(first.timeframe || first.when),
          }
        } else if (typeof first === 'string' && first.trim()) {
          action = { type: '', department: '', text: first.trim(), timeframe: '' }
        }
      }
      if (action && !action.type && !action.department && !action.text && !action.timeframe) action = null
      const evidence = asArray(raw.evidence).filter((item) => item && typeof item === 'object')
      const supporting = raw.supporting !== undefined
        ? asArray(raw.supporting)
        : evidence.filter((item) => !item.role || item.role === 'support')
      const contradicting = raw.contradicting !== undefined
        ? asArray(raw.contradicting)
        : evidence.filter((item) => item.role === 'contradict' || item.role === 'contradicting')
      const missingRaw = raw.missingInfo !== undefined ? raw.missingInfo : raw.missing
      const redFlagsRaw = raw.redFlags !== undefined ? raw.redFlags : raw.cannotMiss
      const redFlags = asArray(redFlagsRaw).map(itemText).filter(Boolean)
      // The backend mirrors redFlags into whenToSeekCare for compatibility;
      // don't render the same lines twice in the details drawer.
      const whenToSeekCare = asArray(raw.whenToSeekCare).map(itemText)
        .filter((item) => item && !redFlags.includes(item))
      // Idempotent: an already-normalized clue carries priority as an object.
      const priorityRaw = raw.priority && typeof raw.priority === 'object'
        ? raw.priority.key || raw.priority.label || ''
        : raw.priority
      const priorityValue = priorityRaw || raw.urgency || ''
      return {
        id,
        key: raw.key !== undefined && raw.key !== null ? String(raw.key) : '',
        stage: raw.stage ? String(raw.stage) : '',
        title,
        condition,
        priorityKey: priorityRaw ? String(priorityRaw) : raw.urgency ? String(raw.urgency) : '',
        priority: cluePriorityInfo(priorityValue),
        confidence: raw.confidence ? String(raw.confidence) : '',
        summary: typeof raw.summary === 'string' && raw.summary.trim() ? raw.summary.trim()
          : typeof raw.reason === 'string' ? raw.reason.trim() : '',
        action,
        supporting,
        contradicting,
        missingInfo: asArray(missingRaw).map(itemText).filter(Boolean),
        redFlags,
        whenToSeekCare,
        nextSteps,
        source: raw.source ? String(raw.source) : '',
        firstSeenAt: raw.firstSeenAt || raw.generatedAt || raw.createdAt || '',
        lastConfirmedAt: raw.lastConfirmedAt || raw.updatedAt || raw.generatedAt || '',
        generatedAt: raw.generatedAt || raw.updatedAt || '',
      }
    }

    /**
     * Decisions keyed by clue key. v1 state had no `decisions`: derive them from
     * legacy hypothesis status/feedback so excluded items stay in history.
     */
    function normalizeDecisions(memory) {
      const state = memory && typeof memory === 'object' ? memory : {}
      const raw = state.decisions
      let entries = []
      if (Array.isArray(raw)) entries = raw
      else if (raw && typeof raw === 'object') {
        entries = Object.keys(raw).map((key) => {
          const value = raw[key]
          if (!value || typeof value !== 'object') return null
          return Object.assign({ key }, value)
        })
      }
      const toDecision = (item) => ({
        key: item.key !== undefined && item.key !== null ? String(item.key) : '',
        clueId: item.clueId !== undefined && item.clueId !== null ? String(item.clueId) : '',
        value: String(item.value || ''),
        reason: typeof item.reason === 'string' ? item.reason.trim() : '',
        at: item.at || item.updatedAt || item.createdAt || '',
        titleSnapshot: typeof item.titleSnapshot === 'string' ? item.titleSnapshot : '',
        conditionSnapshot: typeof item.conditionSnapshot === 'string' ? item.conditionSnapshot : '',
      })
      let decisions = entries
        .filter((item) => item && typeof item === 'object' && item.value)
        .map(toDecision)
        .filter((item) => item.value === 'dismissed' || item.value === 'ruled-out' || item.value === 'confirmed')
      if (decisions.length === 0) {
        decisions = asArray(state.hypotheses)
          .filter((item) => item && typeof item === 'object')
          .map((item) => {
            const value = legacyDecisionValue(item)
            if (!value) return null
            return toDecision({
              key: item.key,
              clueId: item.id,
              value,
              at: item.feedbackAt || item.updatedAt || item.generatedAt || item.lastConfirmedAt || '',
              titleSnapshot: itemText(item.title) || itemText(item.label) || '',
              conditionSnapshot: itemText(item.condition) || '',
            })
          })
          .filter(Boolean)
      }
      return decisions.sort((left, right) => String(right.at || '').localeCompare(String(left.at || '')))
    }

    /**
     * Active clues sorted by priority. Uses `clues` when the backend provides
     * it (even when empty) and otherwise derives them from legacy hypotheses.
     * Decided directions never come back as active.
     */
    function deriveClues(memory, decisions) {
      const state = memory && typeof memory === 'object' ? memory : {}
      const decisionList = decisions === undefined ? normalizeDecisions(state) : asArray(decisions)
      const decidedKeys = new Set()
      const decidedIds = new Set()
      for (const decision of decisionList) {
        if (decision.key) decidedKeys.add(decision.key)
        if (decision.clueId) decidedIds.add(decision.clueId)
      }
      const source = Array.isArray(state.clues) ? state.clues : asArray(state.hypotheses)
      return source
        .filter((item) => item && typeof item === 'object')
        .filter((item) => !item.stage || item.stage === 'active')
        .map(normalizeClue)
        .filter((clue) => clue && !(clue.key && decidedKeys.has(clue.key)) && !decidedIds.has(clue.id))
        .sort((left, right) => left.priority.rank - right.priority.rank
          || String(right.lastConfirmedAt || '').localeCompare(String(left.lastConfirmedAt || '')))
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
      const kind = props.kind || 'default'
      const custom = props.style || {}
      const baseBackground = kind === 'primary' ? C.primary : 'transparent'
      const defaultHover = kind === 'primary' ? C.primaryHover : kind === 'danger' ? C.hoverDanger : C.hover
      const style = Object.assign(
        {},
        S.btn(props.kind),
        props.small ? S.btnSmall : {},
        props.disabled ? { opacity: 0.55, cursor: 'default' } : {},
        {
          '--hm-btn-bg': custom.background || baseBackground,
          '--hm-btn-hover-bg': custom['--hm-btn-hover-bg'] || custom.background || defaultHover,
        },
        custom,
      )
      delete style.background
      const kindClass = kind === 'primary' ? 'hm-btn-primary' : kind === 'danger' ? 'hm-btn-danger' : 'hm-btn-default'
      return h('button', {
        type: 'button', className: `hm-btn ${kindClass}`, disabled: props.disabled || undefined, style,
        onClick: props.disabled ? undefined : props.onClick, title: props.title,
        'aria-label': props['aria-label'], 'aria-pressed': props['aria-pressed'], 'aria-expanded': props['aria-expanded'],
        'aria-controls': props['aria-controls'], 'aria-busy': props['aria-busy'], 'aria-current': props['aria-current'],
        'data-deep-focus': props['data-deep-focus'], 'data-deep-history-trigger': props['data-deep-history-trigger'],
      }, props.children)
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
        className: 'hm-input',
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

    function adviceLevelRank(level) {
      return level === 'high' ? 0 : level === 'medium' ? 1 : level === 'low' ? 2 : 3
    }

    function advicePreview(text, max) {
      const value = String(text === undefined || text === null ? '' : text).replace(/\s+/g, ' ').trim()
      const limit = max || 120
      return value.length > limit ? value.slice(0, limit).replace(/\s+$/, '') + '…' : value
    }

    function ExpandableText(props) {
      const [expanded, setExpanded] = useState(false)
      const text = String(props.text === undefined || props.text === null ? '' : props.text).trim()
      if (!text) return null
      const limit = Number(props.limit) > 0 ? Number(props.limit) : 160
      const long = text.length > limit
      const shown = expanded || !long ? text : text.slice(0, limit).replace(/\s+$/, '') + '…'
      return h('div', null,
        h('div', { style: Object.assign({ fontSize: 13, lineHeight: 1.65, whiteSpace: 'pre-wrap', wordBreak: 'break-word', color: C.text }, props.style || {}) }, shown),
        long ? h('div', { style: { marginTop: 4 } },
          h(Button, { small: true, onClick: () => setExpanded((value) => !value), 'aria-expanded': expanded ? 'true' : 'false', 'aria-label': expanded ? '收起摘要' : '展开摘要' }, expanded ? '收起摘要' : '展开摘要')) : null)
    }

    function AdviceDisclosure(props) {
      const [open, setOpen] = useState(props.defaultOpen === true)
      return h('div', { style: { marginTop: props.first ? 0 : 10 } },
        h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' } },
          h('div', { style: { fontSize: 12, fontWeight: 600, color: C.sub } },
            props.count !== undefined && props.count !== null ? `${props.title}（${props.count}）` : props.title),
          h(Button, {
            small: true, onClick: () => setOpen((value) => !value),
            'aria-expanded': open ? 'true' : 'false', 'aria-controls': props.id,
            'aria-label': (open ? '收起' : '展开') + String(props.title || '详情'),
          }, open ? '收起' : '展开查看')),
        open ? h('div', { id: props.id, style: { marginTop: 6, paddingTop: 6, borderTop: `1px dashed ${C.border}` } }, props.children) : null)
    }

    function AdviceCard(props) {
      const advice = props.advice
      if (!advice) return h('div', { style: S.empty }, props.emptyText || '暂无健康建议')
      const systems = asArray(advice.systems).filter((item) => item && typeof item === 'object')
      const risks = asArray(advice.risks).filter((item) => item && typeof item === 'object')
      const diet = asArray(advice.diet).filter((item) => item && typeof item === 'object')
      const fitness = asArray(advice.fitness).filter((item) => item && typeof item === 'object')
      const monitoring = asArray(advice.monitoring).filter((item) => item && typeof item === 'object')
      const trend = asArray(advice.trend).map(itemText).filter(Boolean)
      const priorities = []
      risks.slice().sort((left, right) => adviceLevelRank(left.level) - adviceLevelRank(right.level)).forEach((risk) => {
        if (priorities.length >= 3) return
        priorities.push({ kind: '风险', tone: levelTone(risk.level), title: itemText(risk.title) || '风险提示', detail: itemText(risk.detail) })
      })
      if (priorities.length < 3) {
        systems.forEach((system) => {
          if (priorities.length >= 3 || system.status !== '关注') return
          priorities.push({ kind: '系统', tone: 'warn', title: itemText(system.system) || '需要关注的系统', detail: itemText(system.finding || system.advice) })
        })
      }
      if (priorities.length < 3) {
        diet.forEach((item) => {
          if (priorities.length >= 3) return
          priorities.push({ kind: '饮食', tone: 'brand', title: itemText(item.title) || '饮食建议', detail: itemText(item.detail) })
        })
      }
      const idBase = 'hm-advice-' + String(advice.id || advice.recordId || advice.recordDate || 'current').replace(/[^a-zA-Z0-9_-]/g, '') + '-'
      const itemRows = (list, render) => list.map((item, index) => h('div', { key: String(index), style: S.listItem }, render(item, index)))
      return h('div', null,
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 6 } },
          h(Chip, { tone: levelTone(advice.overallRiskLevel) }, `总体风险 ${levelText(advice.overallRiskLevel)}`),
          advice.recordDate ? h('span', { style: S.muted }, `基于 ${advice.recordDate} 的记录`) : null,
          advice.model ? h('span', { style: S.muted }, advice.model) : null,
          props.onRegenerate ? h(Button, { small: true, style: { marginLeft: 'auto' }, onClick: props.onRegenerate, disabled: props.busy }, props.busy ? '生成中…' : '重新生成') : null),
        advice.summary ? h('div', { style: { margin: '6px 0 2px' } },
          h('div', { style: { fontSize: 11, fontWeight: 600, color: C.sub, marginBottom: 2 } }, '重点摘要'),
          h(ExpandableText, { text: advice.summary, limit: 160 })) : null,
        priorities.length > 0 ? h('div', { style: { marginTop: 8, padding: '8px 10px', borderRadius: 8, background: C.layer2 } },
          h('div', { style: { fontSize: 12, fontWeight: 600, color: C.text, marginBottom: 4 } }, '优先关注'),
          priorities.map((item, index) => h('div', { key: String(index), style: { display: 'flex', alignItems: 'flex-start', gap: 6, padding: '4px 0', borderTop: index > 0 ? `1px solid ${C.border}` : 'none' } },
            h(Chip, { tone: item.tone }, item.kind),
            h('div', { style: { flex: 1, minWidth: 0 } },
              h('div', { style: { fontSize: 12, fontWeight: 600, wordBreak: 'break-word' } }, item.title),
              item.detail ? h('div', { style: { color: C.sub, fontSize: 12, wordBreak: 'break-word', lineHeight: 1.55 } }, advicePreview(item.detail, 90)) : null)))) : null,
        h('div', { style: { marginTop: 8 } },
          systems.length > 0 ? h(AdviceDisclosure, { id: idBase + 'systems', title: '长寿系统评估', count: systems.length },
            itemRows(systems, (system) => h(React.Fragment, null,
              h('span', { style: S.dot(system.status === '关注' ? C.warn : system.status === '正常' ? C.ok : C.idle) }),
              h('div', null,
                h('div', null, h('strong', null, system.system), ' ', h(Chip, { tone: system.status === '关注' ? 'warn' : system.status === '正常' ? 'ok' : 'idle' }, system.status)),
                system.finding ? h('div', { style: { color: C.sub, fontSize: 12 } }, system.finding) : null,
                system.advice ? h('div', { style: { fontSize: 12 } }, `建议：${system.advice}`) : null)))) : null,
          risks.length > 0 ? h(AdviceDisclosure, { id: idBase + 'risks', title: '健康风险提示', count: risks.length },
            itemRows(risks, (risk) => h(React.Fragment, null,
              h('span', { style: S.dot(risk.level === 'high' ? C.err : risk.level === 'medium' ? C.warn : C.ok) }),
              h('div', null,
                h('div', null, h('strong', null, risk.title), ' ', h(Chip, { tone: levelTone(risk.level) }, levelText(risk.level)), risk.system ? h('span', { style: S.muted }, ` · ${risk.system}`) : null),
                h('div', { style: { color: C.sub, fontSize: 12 } }, risk.detail))))) : null,
          diet.length > 0 ? h(AdviceDisclosure, { id: idBase + 'diet', title: '饮食建议', count: diet.length },
            diet.map((item, index) => h('div', { key: String(index), style: { fontSize: 12, marginBottom: 4, wordBreak: 'break-word' } }, h('strong', null, itemText(item.title)), '：', itemText(item.detail)))) : null,
          fitness.length > 0 ? h(AdviceDisclosure, { id: idBase + 'fitness', title: '健身建议', count: fitness.length },
            fitness.map((item, index) => h('div', { key: String(index), style: { fontSize: 12, marginBottom: 4, wordBreak: 'break-word' } }, h('strong', null, itemText(item.title)), '：', itemText(item.detail)))) : null,
          monitoring.length > 0 ? h(AdviceDisclosure, { id: idBase + 'monitoring', title: '建议补充的监测', count: monitoring.length },
            monitoring.map((item, index) => h('div', { key: String(index), style: { fontSize: 12, marginBottom: 4, wordBreak: 'break-word' } }, h('strong', null, itemText(item.title)), '：', itemText(item.detail)))) : null,
          trend.length > 0 ? h(AdviceDisclosure, { id: idBase + 'trend', title: '趋势解读', count: trend.length },
            trend.map((item, index) => h('div', { key: String(index), style: { fontSize: 12, marginBottom: 3, wordBreak: 'break-word' } }, `· ${item}`))) : null),
        h('div', { style: { marginTop: 10, color: C.sub, fontSize: 11 } }, '以上建议基于长寿管理框架自动生成，仅供健康管理参考，不能替代医生诊断。'))
    }

    function MealAdviceCard(props) {
      const advice = props.advice
      if (!advice) return null
      const positives = asArray(advice.positives).map(itemText).filter(Boolean)
      const cautions = asArray(advice.cautions).map(itemText).filter(Boolean)
      const suggestions = asArray(advice.suggestions).map(itemText).filter(Boolean)
      const basis = asArray(advice.basis).map(itemText).filter(Boolean)
      const keyPoints = []
      cautions.slice(0, 2).forEach((text) => keyPoints.push({ label: '需要注意', tone: 'warn', text }))
      suggestions.slice(0, 2).forEach((text) => { if (keyPoints.length < 4) keyPoints.push({ label: '可以调整', tone: 'brand', text }) })
      if (keyPoints.length === 0) positives.slice(0, 2).forEach((text) => keyPoints.push({ label: '做得不错', tone: 'ok', text }))
      const details = [
        { title: '做得好的方面', items: positives },
        { title: '需要注意', items: cautions },
        { title: '可以这样调整', items: suggestions },
        { title: '依据', items: basis },
      ].filter((group) => group.items.length > 0)
      const detailId = 'hm-meal-advice-' + String(props.idPrefix || advice.id || 'meal').replace(/[^a-zA-Z0-9_-]/g, '') + '-detail'
      return h('div', { style: { marginTop: 8, padding: '10px 12px', borderRadius: 8, background: C.layer2 } },
        advice.summary ? h(ExpandableText, { text: advice.summary, limit: 140, style: { fontWeight: 600 } }) : null,
        keyPoints.length > 0 ? h('div', { style: { marginTop: 6 } },
          h('div', { style: { fontSize: 11, fontWeight: 600, color: C.sub, marginBottom: 3 } }, '优先关注'),
          keyPoints.map((point, index) => h('div', { key: String(index), style: { display: 'flex', alignItems: 'flex-start', gap: 6, marginBottom: 4 } },
            h(Chip, { tone: point.tone }, point.label),
            h('div', { style: { flex: 1, minWidth: 0, fontSize: 12, lineHeight: 1.6, wordBreak: 'break-word' } }, advicePreview(point.text, 100))))) : null,
        details.length > 0 ? h(AdviceDisclosure, {
          id: detailId, title: props.detailTitle || '完整建议',
          count: details.reduce((total, group) => total + group.items.length, 0),
        },
          details.map((group) => h('div', { key: group.title, style: { marginBottom: 6 } },
            h('div', { style: S.adviceSectionTitle }, group.title),
            h('ul', { style: { margin: 0, paddingLeft: 18 } }, group.items.map((entry, index) => h('li', { key: String(index), style: { marginBottom: 3 } }, entry)))))) : null,
        advice.disclaimer ? h('div', { style: Object.assign({}, S.muted, { marginTop: 6 }) }, advice.disclaimer) : null)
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
          h(Field, { label: '性别' }, h('select', { className: 'hm-input', style: S.input, value: form.sex, onChange: (event) => update('sex', event.target.value) },
            h('option', { value: 'unknown' }, '未设置'), h('option', { value: 'male' }, '男'), h('option', { value: 'female' }, '女'))),
          h(Field, { label: '出生日期' }, h(TextInput, { type: 'date', value: form.birthDate, onChange: (value) => update('birthDate', value) })),
          h(Field, { label: '身高（cm）' }, h(TextInput, { type: 'number', value: form.heightCm, onChange: (value) => update('heightCm', value), placeholder: '例如 175' })),
          h(Field, { label: '关系' }, h(TextInput, { value: form.relation, onChange: (value) => update('relation', value), placeholder: '本人 / 父亲 / 母亲' }))),
        h(Field, { label: '备注' }, h('textarea', { className: 'hm-input', style: Object.assign({}, S.input, { minHeight: 60, resize: 'vertical' }), value: form.notes, onChange: (event) => update('notes', event.target.value) })),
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
          className: 'hm-input',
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
      const quality = draft.quality && typeof draft.quality === 'object' ? draft.quality : null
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
              ...(row.evidence ? { evidence: row.evidence } : {}),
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
        quality ? h('div', { style: Object.assign({}, S.card, { padding: '10px 12px', marginBottom: 10 }) },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
            h('strong', { style: { fontSize: 12 } }, '识别质量'),
            h(Chip, { tone: quality.level === 'good' ? 'ok' : quality.level === 'poor' ? 'err' : 'warn' }, quality.level === 'good' ? '良好' : quality.level === 'poor' ? '需重点核对' : '有提醒'),
            h('span', { style: S.muted }, `评分 ${quality.score}/100 · ${quality.total} 项 · 有原文证据 ${quality.withEvidence}/${quality.total}（${Math.round((quality.evidenceCoverage || 0) * 100)}%）`)),
          (quality.issues || []).length > 0 ? h('div', { style: { marginTop: 6, maxHeight: 120, overflow: 'auto', fontSize: 11.5, lineHeight: 1.7 } },
            quality.issues.map((issue, index) => h('div', { key: String(index), style: { color: issue.severity === 'error' ? C.err : C.sub } },
              `· [${issue.severity === 'error' ? '错误' : issue.severity === 'warning' ? '核对' : '提示'}] ${issue.message}`))) : null) : null,
        h('div', { style: S.grid3 },
          h(Field, { label: '体检日期' }, h(TextInput, { type: 'date', value: date, onChange: setDate })),
          h(Field, { label: '来源' }, h('div', { style: Object.assign({}, S.input, { color: C.sub }) }, draft.source && draft.source.fileName ? draft.source.fileName : '粘贴文字')),
          h(Field, { label: '报告结论/机构备注' }, h(TextInput, { value: notes, onChange: setNotes, placeholder: '可留空' }))),
        h(Field, { label: '本次小结（可修改）' }, h('textarea', { className: 'hm-input', style: Object.assign({}, S.input, { minHeight: 52, resize: 'vertical' }), value: summary, onChange: (event) => setSummary(event.target.value) })),
        h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', margin: '12px 0 4px' } },
          h('span', { style: { fontWeight: 600, fontSize: 12 } }, `指标（${rows.length} 项）`),
          h(Button, { small: true, onClick: () => setRows((current) => current.concat([{ key: `custom:${Date.now()}`, name: '', value: '', unit: '', refLow: '', refHigh: '' }])) }, '添加一项')),
        h('div', { style: { maxHeight: 320, overflow: 'auto', border: `1px solid ${C.border}`, borderRadius: 8 } },
          h('table', { style: S.table },
            h('thead', null, h('tr', null,
              h('th', { style: S.th }, '指标'), h('th', { style: S.th }, '结果'), h('th', { style: S.th }, '单位'),
              h('th', { style: S.th }, '参考下限'), h('th', { style: S.th }, '参考上限'), h('th', { style: S.th }, '状态'), h('th', { style: S.th }, '原文证据'), h('th', { style: S.th }, ''))),
            h('tbody', null, rows.map((row, index) => h('tr', { key: String(index) },
              h('td', { style: S.td }, h(TextInput, { value: row.name, onChange: (value) => updateRow(index, 'name', value) }),
                row.unitInferred ? h('div', { style: { color: C.warn, fontSize: 10.5, marginTop: 2 } }, '单位未给出，按内置默认') : null,
                row.rangeInferred ? h('div', { style: { color: C.warn, fontSize: 10.5, marginTop: 2 } }, '参考范围未给出，按内置默认') : null),
              h('td', { style: S.td }, h(TextInput, { value: row.value, onChange: (value) => updateRow(index, 'value', value) })),
              h('td', { style: S.td }, h(TextInput, { value: row.unit, onChange: (value) => updateRow(index, 'unit', value) })),
              h('td', { style: S.td }, h(TextInput, { value: row.refLow, onChange: (value) => updateRow(index, 'refLow', value) })),
              h('td', { style: S.td }, h(TextInput, { value: row.refHigh, onChange: (value) => updateRow(index, 'refHigh', value) })),
              h('td', { style: S.td }, h(Chip, { tone: statusTone(row.status) }, statusText(row.status))),
              h('td', { style: Object.assign({}, S.td, { maxWidth: 220, fontSize: 11, color: C.sub, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }) },
                row.evidence ? (typeof row.evidence === 'string' ? row.evidence : (row.evidence.quote || '')) : '—'),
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

      const followups = Array.isArray(detail.followups) ? detail.followups : []
      const followupSummary = detail.followupSummary || {}
      const openFollowups = followups.filter((item) => item.status === 'open').slice().sort((left, right) => String(left.dueDate || '').localeCompare(String(right.dueDate || '')))
      const followupCard = h('div', { style: S.card },
        h('div', { style: S.cardHead },
          h('div', { style: S.cardTitle }, '复查提醒'),
          h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
            props.onExportSummary ? h(Button, { small: true, onClick: props.onExportSummary }, '导出就医摘要') : null,
            h(Button, { small: true, onClick: () => props.onOpenTab('followups') }, '全部复查'))),
        h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 } },
          h(Chip, { tone: 'idle' }, `待办 ${followupSummary.open ?? 0}`),
          (followupSummary.overdue ?? 0) > 0 ? h(Chip, { tone: 'err' }, `逾期 ${followupSummary.overdue}`) : null,
          (followupSummary.dueSoon ?? 0) > 0 ? h(Chip, { tone: 'warn' }, `7 天内 ${followupSummary.dueSoon}`) : null,
          followupSummary.nextDueDate ? h('span', { style: S.muted }, `下一项：${followupSummary.nextDueDate}`) : null),
        openFollowups.length === 0 ? h('div', { style: S.muted }, '暂无复查待办。保存体检记录后，异常指标会自动生成复查提醒。')
          : openFollowups.slice(0, 4).map((item) => h('div', { key: item.id, style: S.listItem },
            h('span', { style: S.dot(item.priority === 'high' ? C.warn : C.brand) }),
            h('div', null,
              h('div', null, h('strong', null, item.title), ' ', h(Chip, { tone: item.dueDate && item.dueDate < (props.today || '') ? 'err' : 'idle' }, item.dueDate || '未定日期'), item.sourceDate ? h('span', { style: S.muted }, ` · 来自 ${item.sourceDate} 体检`) : null),
              item.notes ? h('div', { style: Object.assign({}, S.muted, { fontSize: 11.5 }) }, String(item.notes).slice(0, 90)) : null))))

      const comparison = detail.comparison && Array.isArray(detail.comparison.items) ? detail.comparison : { items: [] }
      const comparisonHighlights = comparison.items.filter((item) => item.changed || item.abnormal || item.statusChanged).slice(0, 5)
      const comparisonCard = comparison.items.length === 0 ? null : h('div', { style: S.card },
        h('div', { style: S.cardHead },
          h('div', { style: S.cardTitle }, '指标对比'),
          h(Button, { small: true, onClick: () => props.onOpenTab('comparison') }, '查看全部对比')),
        h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: comparisonHighlights.length > 0 ? 8 : 0 } },
          h(Chip, { tone: 'idle' }, `追踪 ${comparison.trackedCount ?? comparison.items.length} 项`),
          h(Chip, { tone: 'brand' }, `可对比 ${comparison.comparedCount ?? 0} 项`),
          (comparison.changedCount ?? 0) > 0 ? h(Chip, { tone: 'warn' }, `较上次变化 ${comparison.changedCount} 项`) : null,
          (comparison.abnormalCount ?? 0) > 0 ? h(Chip, { tone: 'err' }, `当前异常 ${comparison.abnormalCount} 项`) : null),
        comparisonHighlights.length === 0 ? null : comparisonHighlights.map((item) => h('div', { key: item.key, style: S.listItem },
          h('div', null,
            h('div', null, h('strong', null, item.name), ' ', h(Chip, { tone: item.abnormal ? 'err' : 'warn' }, item.trend === 'up' ? '上升' : item.trend === 'down' ? '下降' : item.trend === 'changed' ? '结果变化' : '异常')),
            h('div', { style: Object.assign({}, S.muted, { fontSize: 11.5 }) },
              item.previous ? `上次 ${item.previous.date} ${item.previous.value}${item.previous.unit ? ` ${item.previous.unit}` : ''} → ` : '',
              `${item.latest ? item.latest.date : ''} ${item.latest ? item.latest.value : ''}${item.latest && item.latest.unit ? ` ${item.latest.unit}` : ''}`)))))

      const deepState = props.deepState && typeof props.deepState === 'object' ? props.deepState : null
      const deepLatest = deepState && deepState.latest && deepState.latest.status === 'done' ? deepState.latest : null
      const deepCard = deepLatest ? h('div', { style: S.card },
        h('div', { style: S.cardHead },
          h('div', { style: Object.assign({}, S.cardTitle, { display: 'inline-flex', alignItems: 'center', gap: 6 }) },
            h(DeepIcon, { name: 'sparkle', size: 14, style: { color: C.brand } }), '最近深度分析'),
          h(Button, { small: true, onClick: () => props.onOpenTab('deep') }, '查看深度分析')),
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginBottom: 6 } },
          deepLatest.overallRiskLevel ? h(Chip, { tone: levelTone(deepLatest.overallRiskLevel) }, `总体风险 ${levelText(deepLatest.overallRiskLevel)}`) : null,
          deepLatest.stale ? h(Chip, { tone: 'warn' }, '已过期') : null,
          h('span', { style: S.muted }, [formatStamp(deepLatest.finishedAt || deepLatest.createdAt), deepTargetShort(deepLatest)].filter(Boolean).join(' · '))),
        (deepLatest.result && deepLatest.result.summary) || deepLatest.summary
          ? h('div', { style: { fontSize: 12.5, lineHeight: 1.65, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', wordBreak: 'break-word' } }, (deepLatest.result && deepLatest.result.summary) || deepLatest.summary)
          : null) : null

      return h('div', null,
        h('div', { style: S.stats },
          statCard('健康记录', `${records.length} 条`),
          statCard('最近体检', latestCheckup ? latestCheckup.date : '—'),
          statCard('最近日常', latestDaily ? latestDaily.date : '—'),
          statCard('最近建议', advice && advice.recordDate ? advice.recordDate : '—')),
        adviceCard,
        followupCard,
        comparisonCard,
        deepCard,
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

    function downloadTextFile(filename, content, mime) {
      if (typeof document === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined') return
      const blob = new Blob([content], { type: mime || 'text/plain;charset=utf-8' })
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = filename
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      setTimeout(() => { try { URL.revokeObjectURL(url) } catch {} }, 1000)
    }

    function addDaysText(dateText, days) {
      const date = new Date(`${dateText}T00:00:00Z`)
      if (Number.isNaN(date.getTime())) return dateText
      date.setUTCDate(date.getUTCDate() + days)
      return date.toISOString().slice(0, 10)
    }

    function FollowupsTab(props) {
      const detail = props.detail
      const personId = detail.person.id
      const today = props.today || ''
      const summary = detail.followupSummary || {}
      const [busyId, setBusyId] = useState('')
      const [editing, setEditing] = useState(null)
      const [error, setError] = useState('')
      const followups = Array.isArray(detail.followups) ? detail.followups : []
      const sorted = followups.slice().sort((left, right) => {
        const leftOpen = left.status === 'open' ? 0 : 1
        const rightOpen = right.status === 'open' ? 0 : 1
        return leftOpen - rightOpen || String(left.dueDate || '').localeCompare(String(right.dueDate || ''))
      })
      const openForm = (item) => {
        setError('')
        setEditing(item
          ? { id: item.id, title: item.title || '', dueDate: item.dueDate || today, priority: item.priority || 'medium', notes: item.notes || '' }
          : { id: '', title: '', dueDate: today, priority: 'medium', notes: '' })
      }
      const save = async () => {
        if (editing.title.trim().length === 0 || !editing.dueDate) {
          setError('请填写复查项目名称和计划日期')
          return
        }
        setBusyId('save')
        setError('')
        try {
          if (editing.id) {
            await api('followup.update', { personId, followupId: editing.id, title: editing.title, dueDate: editing.dueDate, priority: editing.priority, notes: editing.notes })
          } else {
            await api('followup.create', { personId, title: editing.title, dueDate: editing.dueDate, priority: editing.priority, notes: editing.notes })
          }
          await props.onRefresh()
          setEditing(null)
          props.onNotice?.('ok', editing.id ? '复查项已更新' : '复查项已添加')
        } catch (failure) {
          setError(failure.message || String(failure))
        } finally {
          setBusyId('')
        }
      }
      const setStatus = async (item, status) => {
        setBusyId(item.id)
        setError('')
        try {
          await api('followup.update', { personId, followupId: item.id, status })
          await props.onRefresh()
          props.onNotice?.('ok', status === 'done' ? '已标记为完成' : status === 'open' ? '已重新打开' : '已取消')
        } catch (failure) {
          setError(failure.message || String(failure))
        } finally {
          setBusyId('')
        }
      }
      const remove = async (item) => {
        if (typeof window !== 'undefined' && typeof window.confirm === 'function' && !window.confirm(`确定删除复查项「${item.title}」吗？`)) return
        setBusyId(item.id)
        setError('')
        try {
          await api('followup.delete', { personId, followupId: item.id })
          await props.onRefresh()
          props.onNotice?.('ok', '复查项已删除')
        } catch (failure) {
          setError(failure.message || String(failure))
        } finally {
          setBusyId('')
        }
      }
      const priorityText = (value) => value === 'high' ? '高' : value === 'low' ? '低' : '中'
      return h('div', null,
        h('div', { style: S.card },
          h('div', { style: S.cardHead },
            h('div', { style: S.cardTitle }, '复查待办'),
            h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
              h(Button, { small: true, onClick: () => openForm(null) }, '添加复查项'),
              props.onExport ? h(Button, { small: true, onClick: props.onExport }, '导出就医摘要') : null)),
          h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 } },
            h(Chip, { tone: 'idle' }, `待办 ${summary.open ?? 0}`),
            (summary.overdue ?? 0) > 0 ? h(Chip, { tone: 'err' }, `逾期 ${summary.overdue}`) : null,
            (summary.dueToday ?? 0) > 0 ? h(Chip, { tone: 'warn' }, `今天到期 ${summary.dueToday}`) : null,
            (summary.dueSoon ?? 0) > 0 ? h(Chip, { tone: 'warn' }, `7 天内 ${summary.dueSoon}`) : null,
            summary.nextDueDate ? h('span', { style: S.muted }, `最近计划：${summary.nextDueDate}`) : null),
          h('div', { style: S.muted }, '体检保存后，系统会按异常指标自动生成复查提醒（高值 30 天后、低值或文字异常 60 天后），仅供参考，具体时间请遵医嘱。'),
          error ? h('div', { style: { color: C.err, fontSize: 12, marginTop: 8 } }, error) : null),
        editing ? h('div', { style: S.card },
          h('div', { style: S.cardTitle, marginBottom: 6 }, editing.id ? '编辑复查项' : '添加复查项'),
          h('div', { style: S.grid2 },
            h(Field, { label: '复查项目' }, h(TextInput, { value: editing.title, onChange: (value) => setEditing(Object.assign({}, editing, { title: value })), placeholder: '例如：复查空腹血糖' })),
            h(Field, { label: '计划日期' }, h(TextInput, { type: 'date', value: editing.dueDate, onChange: (value) => setEditing(Object.assign({}, editing, { dueDate: value })) })),
            h(Field, { label: '优先级' }, h('select', { style: S.input, value: editing.priority, onChange: (event) => setEditing(Object.assign({}, editing, { priority: event.target.value })) },
              h('option', { value: 'high' }, '高'), h('option', { value: 'medium' }, '中'), h('option', { value: 'low' }, '低'))),
          h(Field, { label: '备注' }, h(TextInput, { value: editing.notes, onChange: (value) => setEditing(Object.assign({}, editing, { notes: value })), placeholder: '可留空' }))),
          h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 10 } },
            h(Button, { onClick: () => setEditing(null), disabled: busyId === 'save' }, '取消'),
            h(Button, { kind: 'primary', onClick: save, disabled: busyId === 'save' }, busyId === 'save' ? '保存中…' : '保存'))) : null,
        h('div', { style: S.card },
          h('div', { style: S.cardTitle, marginBottom: 8 }, `全部复查项（${followups.length}）`),
          followups.length === 0 ? h('div', { style: S.muted }, '暂无复查待办。保存一次含异常指标的体检记录后，会自动出现在这里。') :
            sorted.map((item) => {
              const overdue = item.status === 'open' && today && item.dueDate && item.dueDate < today
              const dueToday = item.status === 'open' && today && item.dueDate === today
              const dueSoon = item.status === 'open' && today && item.dueDate > today && item.dueDate <= addDaysText(today, 7)
              return h('div', { key: item.id, style: Object.assign({}, S.listItem, { flexDirection: 'column', gap: 4, opacity: item.status === 'done' || item.status === 'cancelled' ? 0.65 : 1 }) },
                h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } },
                  h('strong', null, item.title),
                  h(Chip, { tone: item.status === 'done' ? 'ok' : item.status === 'cancelled' ? 'idle' : overdue ? 'err' : 'brand' }, item.status === 'done' ? '已完成' : item.status === 'cancelled' ? '已取消' : overdue ? '已逾期' : dueToday ? '今天到期' : dueSoon ? '即将到期' : '待复查'),
                  h(Chip, { tone: item.priority === 'high' ? 'warn' : 'idle' }, `优先级 ${priorityText(item.priority)}`),
                  h('span', { style: S.muted }, `计划日期 ${item.dueDate || '—'}${item.sourceDate ? ` · 来自 ${item.sourceDate} 体检` : ''}`),
                  h('span', { style: { marginLeft: 'auto', display: 'flex', gap: 6, flexWrap: 'wrap' } },
                    item.status === 'open' ? h(Button, { small: true, disabled: busyId === item.id, onClick: () => setStatus(item, 'done') }, '标记完成') : h(Button, { small: true, disabled: busyId === item.id, onClick: () => setStatus(item, 'open') }, '重新打开'),
                    item.status === 'open' ? h(Button, { small: true, disabled: busyId === item.id, onClick: () => setStatus(item, 'cancelled') }, '取消') : null,
                    h(Button, { small: true, disabled: busyId === item.id, onClick: () => openForm(item) }, '编辑'),
                    h(Button, { small: true, kind: 'danger', disabled: busyId === item.id, onClick: () => remove(item) }, '删除'))),
                item.notes ? h('div', { style: Object.assign({}, S.muted, { whiteSpace: 'pre-wrap' }) }, item.notes) : null)
            })))
    }

    function ComparisonTab(props) {
      const detail = props.detail
      const comparison = detail.comparison && Array.isArray(detail.comparison.items) ? detail.comparison : { items: [] }
      const items = comparison.items
      const fmtNumber = (value) => (typeof value === 'number' && Number.isFinite(value) ? (Math.abs(value) >= 100 ? String(Math.round(value * 10) / 10) : String(Math.round(value * 100) / 100)) : String(value))
      const deltaText = (item) => {
        if (item.delta === undefined || item.delta === null) return '—'
        if (typeof item.delta === 'number') {
          const sign = item.delta > 0 ? '+' : ''
          const pct = typeof item.deltaPercent === 'number' ? `（${item.deltaPercent > 0 ? '+' : ''}${Math.round(item.deltaPercent * 10) / 10}%）` : ''
          return `${sign}${fmtNumber(item.delta)}${item.unit || ''}${pct}`
        }
        return `上次 ${fmtNumber(item.previous ? item.previous.value : '')} → 本次 ${fmtNumber(item.latest ? item.latest.value : '')}`
      }
      const trendText = (trend) => trend === 'up' ? '较上次上升' : trend === 'down' ? '较上次下降' : trend === 'changed' ? '结果已变化' : trend === 'stable' ? '基本稳定' : '仅一次记录'
      return h('div', null,
        h('div', { style: S.card },
          h('div', { style: S.cardHead },
            h('div', { style: S.cardTitle }, '指标趋势对比'),
            h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
              h(Chip, { tone: 'idle' }, `追踪指标 ${comparison.trackedCount ?? items.length}`),
              h(Chip, { tone: 'brand' }, `可比较 ${comparison.comparedCount ?? 0}`),
              (comparison.changedCount ?? 0) > 0 ? h(Chip, { tone: 'warn' }, `较上次变化 ${comparison.changedCount}`) : null,
              (comparison.abnormalCount ?? 0) > 0 ? h(Chip, { tone: 'err' }, `当前异常 ${comparison.abnormalCount}`) : null)),
          h('div', { style: S.muted }, '按指标名称汇总历次体检与日常记录；数值指标与上一次有明显变化（超过 1%）或文字结果变化时标出，点击“全部历史”可查看每次原始结果。')),
        items.length === 0 ? h('div', { style: S.empty }, '暂无可对比的指标记录') : h('div', { style: S.card },
          h('table', { style: S.table },
            h('thead', null, h('tr', null,
              h('th', { style: S.th }, '指标'), h('th', { style: S.th }, '最近结果'), h('th', { style: S.th }, '上次结果'),
              h('th', { style: S.th }, '变化'), h('th', { style: S.th }, '趋势'), h('th', { style: S.th }, '状态'))),
            h('tbody', null, items.map((item) => h('tr', { key: item.key },
              h('td', { style: S.td },
                h('div', { style: { fontWeight: 600 } }, item.name),
                (item.points || []).length > 1 ? h('div', { style: Object.assign({}, S.muted, { fontSize: 10.5, marginTop: 2 }) }, item.points.map((point) => `${point.date.slice(5)} ${point.value}`).join(' → ')) : null),
              h('td', { style: S.td }, item.latest ? `${item.latest.value}${item.latest.unit ? ` ${item.latest.unit}` : ''}` : '—', item.latest ? h('div', { style: Object.assign({}, S.muted, { fontSize: 10.5 }) }, item.latest.date) : null),
              h('td', { style: S.td }, item.previous ? `${item.previous.value}${item.previous.unit ? ` ${item.previous.unit}` : ''}` : '—', item.previous ? h('div', { style: Object.assign({}, S.muted, { fontSize: 10.5 }) }, item.previous.date) : null),
              h('td', { style: S.td }, item.changed || item.statusChanged ? deltaText(item) : '无明显变化'),
              h('td', { style: S.td }, h(Chip, { tone: item.abnormal ? 'err' : item.changed ? 'warn' : 'idle' }, trendText(item.trend))),
              h('td', { style: S.td }, item.latest ? h(Chip, { tone: statusTone(item.latest.status) }, statusText(item.latest.status)) : '—')))))))
    }

    function AdviceTab(props) {
      const advice = props.advice
      const deepState = props.deepState && typeof props.deepState === 'object' ? props.deepState : null
      const deepActive = Boolean(deepState && deepState.active)
      const deepStarting = props.deepStarting === true
      const nudgeDismissed = Boolean(props.deepNudgeSig && props.deepDismissedSig === props.deepNudgeSig)
      return h('div', null,
        deepState ? h(DeepUpgradeNudge, {
          suggestion: deepState.suggestion, latest: deepState.latest, active: deepState.active,
          available: deepState.available !== false, busy: deepStarting, dismissed: nudgeDismissed,
          onOpen: () => props.onOpenDeep?.(),
          onStart: () => props.onDeepStart?.(true),
          onDismiss: () => { if (typeof props.onDeepDismiss === 'function' && props.deepNudgeSig) props.onDeepDismiss(props.deepNudgeSig) },
        }) : null,
        h('div', { style: S.card },
          h('div', { style: S.cardHead },
            h('div', { style: S.cardTitle }, '健康风险与建议'),
            h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' } },
              h(Button, { small: true, onClick: props.onRegenerate, disabled: props.busy }, props.busy ? '生成中…' : '重新生成'),
              h(Button, {
                small: true, disabled: deepStarting, onClick: () => props.onDeepStart?.(false),
                title: deepActive ? '查看正在进行的深度分析' : deepState && deepState.available === false ? (deepState.unavailableReason || '当前无法使用深度分析') : '用只读 Agent 复核完整资料',
              }, h(DeepIcon, { name: 'sparkle', size: 12 }), deepStarting ? '启动中…' : deepActive ? '分析中…' : '深度分析'))),
          advice ? h(AdviceCard, { advice }) : h('div', { style: S.muted }, '暂无建议。保存一次体检记录或点击上方「重新生成」即可生成。')))
    }

    function MemberList(props) {
      return h('aside', { style: S.aside },
        h('div', { style: S.asideHead },
          h('div', { style: S.asideTitle }, '健康管理'),
          h(Button, { small: true, kind: 'primary', onClick: props.onAdd }, '添加')),
        h('div', { style: S.asideList },
          props.people.length === 0 ? h('div', { style: { padding: '18px 10px', color: C.sub, fontSize: 12 } }, '还没有成员，先添加一个吧。') : props.people.map((person) => h('button', {
            key: person.id, type: 'button', className: 'hm-member', style: S.member(person.id === props.selectedId), onClick: () => props.onSelect(person.id),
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
                style: {
                  display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 20, height: 20, borderRadius: 999,
                  background: `color-mix(in srgb, ${color} 16%, transparent)`, border: `1px solid color-mix(in srgb, ${color} 38%, transparent)`,
                  color, fontWeight: 700, fontSize: 13, flexShrink: 0,
                },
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
      const clue = normalizeClue(props.clue || props.hypothesis) || {
        id: '', key: '', stage: 'active', title: '需要留意的健康线索', condition: '', priorityKey: '',
        priority: cluePriorityInfo(''), confidence: '', summary: '', action: null,
        supporting: [], contradicting: [], missingInfo: [], redFlags: [], whenToSeekCare: [], nextSteps: [],
        source: '', firstSeenAt: '', lastConfirmedAt: '', generatedAt: '',
      }
      const [detailsOpen, setDetailsOpen] = useState(Boolean(props.defaultExpanded === true))
      const [menuOpen, setMenuOpen] = useState(false)
      const [reason, setReason] = useState('')
      const busy = props.busy === true
      const feedbackBusy = props.feedbackBusy || ''
      const priority = clue.priority
      const action = clue.action
      const detailId = 'hm-clue-detail-' + String(clue.id || clue.key || 'clue').replace(/[^a-zA-Z0-9_-]/g, '')
      const list = (items) => h('ul', { style: { margin: 0, paddingLeft: 18, fontSize: 12 } },
        items.map((item, index) => h('li', { key: String(index), style: { marginBottom: 2, wordBreak: 'break-word' } }, item)))
      const submit = (value) => {
        setMenuOpen(false)
        props.onFeedback?.(clue, value, typeof reason === 'string' ? reason.trim() : '')
        setReason('')
      }
      const pendingValue = (value) => Boolean(clue.id) && feedbackBusy === `${clue.id}:${value}`
      const menuItems = [
        { value: 'dismissed', label: '不像我的情况' },
        { value: 'ruled-out', label: '已就医排除' },
        { value: 'confirmed', label: '医生已确认' },
      ]
      const supporting = asArray(clue.supporting)
      const contradicting = asArray(clue.contradicting)
      const missingInfo = clue.missingInfo
      const redFlags = clue.redFlags
      const whenToSeekCare = clue.whenToSeekCare
      const nextSteps = clue.nextSteps
      const showRedFlags = redFlags.length > 0 || whenToSeekCare.length > 0
      return h('article', {
        'aria-label': `健康线索：${clue.title}`,
        style: {
          border: `1px solid ${C.border}`, borderLeft: `3px solid ${priority.color}`, borderRadius: 10,
          background: priority.tone === 'err' ? `color-mix(in srgb, ${C.err} 4%, ${C.layer})` : C.layer,
          padding: '11px 13px', marginBottom: 10,
        },
      },
        h('div', { style: { display: 'flex', alignItems: 'flex-start', gap: 8, flexWrap: 'wrap' } },
          h('div', { style: { flex: '1 1 220px', minWidth: 0 } },
            h('div', { style: { fontSize: 14, fontWeight: 650, lineHeight: 1.5, wordBreak: 'break-word' } }, clue.title),
            clue.condition ? h('div', { style: { fontSize: 12.5, marginTop: 2, wordBreak: 'break-word' } },
              h('span', { style: { color: C.sub } }, '可能需要排查：'),
              h('span', { style: { color: C.text, fontWeight: 600 } }, clue.condition)) : null),
          h(Chip, { tone: priority.tone }, priority.label)),
        clue.summary ? h('div', { style: { fontSize: 12.5, marginTop: 6, lineHeight: 1.65, whiteSpace: 'pre-wrap', wordBreak: 'break-word', color: C.text } }, clue.summary) : null,
        action ? h('div', { style: { display: 'flex', alignItems: 'flex-start', gap: 6, flexWrap: 'wrap', fontSize: 12.5, marginTop: 7, paddingTop: 7, borderTop: `1px dashed ${C.border}` } },
          h('span', { style: { color: C.sub, flexShrink: 0 } }, '下一步：'),
          action.department || action.type ? h(Chip, { tone: 'brand' }, action.department || nextStepTypeLabel(action.type)) : null,
          action.text ? h('span', { style: { flex: '1 1 180px', minWidth: 0, wordBreak: 'break-word' } }, action.text) : null,
          action.timeframe ? h('span', { style: { color: C.sub, fontSize: 11, whiteSpace: 'nowrap' } }, `时间：${action.timeframe}`) : null) : null,
        h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', marginTop: 9 } },
          h(Button, {
            small: true, onClick: () => setDetailsOpen((current) => !current),
            'aria-expanded': detailsOpen ? 'true' : 'false', 'aria-controls': detailId,
          }, detailsOpen ? '收起依据' : '查看依据'),
          h('div', { style: { position: 'relative' } },
            h(Button, {
              small: true, onClick: () => setMenuOpen((current) => !current),
              disabled: busy || Boolean(feedbackBusy),
              'aria-expanded': menuOpen ? 'true' : 'false', 'aria-label': '驳回这条线索',
            }, '驳回 ▾'),
            menuOpen ? h('div', {
              role: 'menu', 'aria-label': '驳回这条线索',
              style: { position: 'absolute', right: 0, top: '100%', marginTop: 4, zIndex: 20, minWidth: 220, maxWidth: 'min(280px, 80vw)', border: `1px solid ${C.border2}`, borderRadius: 9, background: C.layer, boxShadow: C.elevationProminent, padding: 6 },
            },
              h('div', { style: { fontSize: 11, color: C.sub, padding: '2px 6px 5px', lineHeight: 1.55 } }, '选择后这条线索会收起，之后可在页面底部恢复。'),
              menuItems.map((option) => {
                const pendingThis = pendingValue(option.value)
                return h('button', {
                  key: option.value, type: 'button', role: 'menuitem',
                  disabled: busy || Boolean(feedbackBusy), onClick: () => submit(option.value),
                  style: Object.assign({}, S.btn('default'), S.btnSmall, {
                    width: '100%', justifyContent: 'flex-start', textAlign: 'left', marginBottom: 3,
                    opacity: busy || Boolean(feedbackBusy) ? 0.55 : 1, cursor: busy || Boolean(feedbackBusy) ? 'default' : 'pointer',
                  }),
                }, pendingThis ? '提交中…' : option.label)
              }),
              h('input', {
                className: 'hm-input', type: 'text', value: reason,
                placeholder: '可选：补充一句说明', 'aria-label': '驳回说明（可选）',
                style: Object.assign({}, S.input, { marginTop: 3, fontSize: 11 }),
                onChange: (event) => setReason(event.target.value),
              })) : null)),
        h('div', {
          id: detailId,
          style: { marginTop: detailsOpen ? 9 : 0, paddingTop: detailsOpen ? 9 : 0, borderTop: detailsOpen ? `1px dashed ${C.border2}` : 'none' },
        },
          detailsOpen ? h('div', null,
            h('div', { style: { marginBottom: 7 } },
              h('div', { style: { fontSize: 11, fontWeight: 600, color: C.sub, marginBottom: 2 } }, `支持证据（${supporting.length}）`),
              supporting.length > 0 ? h(EvidenceItems, { items: supporting, color: C.ok }) : h('div', { style: { fontSize: 11.5, color: C.sub } }, '暂未列出支持证据。')),
            h('div', { style: { marginBottom: 7 } },
              h('div', { style: { fontSize: 11, fontWeight: 600, color: C.sub, marginBottom: 2 } }, `相反证据（${contradicting.length}）`),
              contradicting.length > 0 ? h(EvidenceItems, { items: contradicting, color: C.warn }) : h('div', { style: { fontSize: 11.5, color: C.sub } }, '暂未列出相反证据。')),
            missingInfo.length > 0 ? h('div', { style: { marginBottom: 7 } },
              h('div', { style: { fontSize: 11, fontWeight: 600, color: C.sub, marginBottom: 2 } }, '还没确定的信息'),
              list(missingInfo)) : null,
            showRedFlags ? h('div', { style: { marginBottom: 7, border: `1px solid color-mix(in srgb, ${C.warn} 35%, transparent)`, background: `color-mix(in srgb, ${C.warn} 6%, transparent)`, borderRadius: 8, padding: '7px 9px' } },
              h('div', { style: { fontSize: 11, fontWeight: 600, color: C.warn, marginBottom: 2 } }, '需要警惕的表现（红旗症状）'),
              redFlags.length > 0 ? list(redFlags) : null,
              whenToSeekCare.length > 0 ? h('div', { style: { marginTop: redFlags.length > 0 ? 5 : 0 } },
                h('div', { style: { fontSize: 11, fontWeight: 600, color: C.sub, marginBottom: 2 } }, '何时需要就医'),
                list(whenToSeekCare)) : null) : null,
            nextSteps.length > 0 ? h('div', { style: { marginBottom: 7 } },
              h('div', { style: { fontSize: 11, fontWeight: 600, color: C.sub, marginBottom: 2 } }, '更完整的下一步'),
              h('div', { style: { display: 'flex', flexDirection: 'column', gap: 4 } },
                nextSteps.map((step, index) => {
                  if (typeof step === 'string') return h('div', { key: String(index), style: { fontSize: 12 } }, `· ${step}`)
                  const timeframe = itemText(step.timeframe)
                  return h('div', { key: String(index), style: { display: 'flex', alignItems: 'flex-start', gap: 6, flexWrap: 'wrap', fontSize: 12 } },
                    h(Chip, { tone: 'brand' }, nextStepTypeLabel(step.type)),
                    h('span', { style: { flex: '1 1 160px', minWidth: 0, wordBreak: 'break-word' } }, itemText(step) || '（未填写具体建议）'),
                    timeframe ? h('span', { style: { color: C.sub, fontSize: 11, whiteSpace: 'nowrap' } }, `时间：${timeframe}`) : null)
                }))) : null,
            h('div', { style: { fontSize: 11, color: C.sub, borderTop: `1px solid ${C.border}`, paddingTop: 6, display: 'flex', flexWrap: 'wrap', gap: '2px 12px', lineHeight: 1.6 } },
              h('span', null, `依据充分程度：${confidenceLabel(clue.confidence)}`),
              clue.lastConfirmedAt ? h('span', null, `评估时间：${formatStamp(clue.lastConfirmedAt)}`) : null,
              clue.firstSeenAt ? h('span', null, `首次出现：${formatStamp(clue.firstSeenAt)}`) : null,
              clue.source ? h('span', null, `线索来源：${clueSourceLabel(clue.source)}`) : null,
              props.modelText ? h('span', null, `模型：${props.modelText}`) : null)) : null))
    }

    function HypothesesTab(props) {
      const memory = props.memory
      const [busy, setBusy] = useState(false)
      const [feedbackBusy, setFeedbackBusy] = useState('')
      const [error, setError] = useState('')
      const [feedbackError, setFeedbackError] = useState('')
      const [historyOpen, setHistoryOpen] = useState('')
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
          if (aliveRef.current) props.showNotice?.('ok', '已更新健康线索')
        } catch (failure) {
          if (!aliveRef.current) return
          const message = failure && failure.message ? failure.message : String(failure)
          setError(`更新失败：${message}`)
          props.showNotice?.('err', `更新失败：${message}`)
        } finally {
          busyRef.current = false
          if (aliveRef.current) setBusy(false)
        }
      }

      const sendFeedback = async (target, value, reason) => {
        if (feedbackBusyRef.current || busyRef.current) return
        const id = typeof target === 'string'
          ? target
          : target && (target.id || target.clueId || target.key)
            ? String(target.id || target.clueId || target.key)
            : ''
        if (!id) {
          setFeedbackError('这条线索缺少标识，暂时无法提交决定')
          return
        }
        const token = `${id}:${value}`
        feedbackBusyRef.current = token
        setFeedbackBusy(token)
        setFeedbackError('')
        try {
          const payload = { personId: props.personId, hypothesisId: id, feedback: value }
          const note = typeof reason === 'string' ? reason.trim() : ''
          if (note) payload.reason = note
          const state = await api('hypotheses.feedback', payload)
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
              h('div', { role: 'alert', style: { color: C.err, fontSize: 13, marginBottom: 8, whiteSpace: 'pre-wrap' } }, `无法加载健康线索：${props.memoryError}`),
              h('div', { style: Object.assign({}, S.muted, { marginBottom: 10 }) }, '健康线索依赖长期记忆与后台评估服务；请确认插件服务已更新并正在运行后重试。'),
              h(Button, { onClick: () => { void props.onRefresh?.() } }, '重新加载'))
            : h('div', { style: S.muted }, '正在加载评估结果…'))
      }

      const analysis = memory.analysis && typeof memory.analysis === 'object' ? memory.analysis : {}
      const status = typeof analysis.status === 'string' ? analysis.status : 'idle'
      const autoBusy = status === 'pending' || status === 'running'
      const decisions = normalizeDecisions(memory)
      const clues = deriveClues(memory, decisions)
      const alerts = asArray(memory.alerts).filter((alert) => alert && typeof alert === 'object')
      const updatedAt = formatStamp(analysis.updatedAt)
      const modelText = typeof analysis.model === 'string' ? analysis.model
        : analysis.model && typeof analysis.model === 'object' ? String(analysis.model.model || analysis.model.name || '') : ''
      const analysisError = analysis.error ? itemText(analysis.error) : ''
      const autoBusyText = status === 'pending' ? '已收到新记录，正在排队更新线索…'
        : '正在结合长期记忆更新线索…（完成后会自动刷新）'
      const deepState = props.deepState && typeof props.deepState === 'object' ? props.deepState : null
      const deepActive = Boolean(deepState && deepState.active)
      const deepStarting = props.deepStarting === true
      const nudgeDismissed = Boolean(props.deepNudgeSig && props.deepDismissedSig === props.deepNudgeSig)
      const historyGroups = [
        { key: 'closed', title: '已驳回 / 已就医排除', items: decisions.filter((item) => item.value !== 'confirmed') },
        { key: 'confirmed', title: '已确认，按医嘱管理', items: decisions.filter((item) => item.value === 'confirmed') },
      ]
      const historySection = (group) => {
        const open = historyOpen === group.key && group.items.length > 0
        const toggle = () => {
          if (group.items.length === 0) return
          setHistoryOpen((current) => (current === group.key ? '' : group.key))
        }
        return h('div', { key: group.key, style: { marginBottom: 4 } },
          h('button', {
            type: 'button', 'aria-expanded': open ? 'true' : 'false', disabled: group.items.length === 0, onClick: toggle,
            style: {
              display: 'flex', alignItems: 'center', gap: 6, width: '100%', textAlign: 'left', border: 'none', background: 'transparent',
              color: group.items.length === 0 ? C.sub : C.text, font: 'inherit', fontSize: 12.5, padding: '5px 2px',
              cursor: group.items.length === 0 ? 'default' : 'pointer',
            },
          }, h('span', { 'aria-hidden': true, style: { display: 'inline-block', width: 10, color: C.sub } }, open ? '▾' : '▸'), `${group.title} (${group.items.length})`),
          open ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 6, margin: '4px 0 6px' } },
            group.items.map((decision) => {
              const id = decision.clueId || decision.key
              const pending = Boolean(id) && feedbackBusy === `${id}:restore`
              const displayTitle = decision.titleSnapshot || decision.conditionSnapshot || decision.key || '这条线索'
              return h('div', { key: `${decision.key || decision.clueId || ''}:${group.key}:${decision.at || ''}`, style: { border: `1px solid ${C.border}`, borderRadius: 8, background: C.layer, padding: '8px 10px' } },
                h('div', { style: { display: 'flex', alignItems: 'flex-start', gap: 8, flexWrap: 'wrap' } },
                  h('div', { style: { flex: '1 1 180px', minWidth: 0 } },
                    h('div', { style: { fontSize: 12.5, fontWeight: 600, wordBreak: 'break-word' } }, displayTitle),
                    h('div', { style: { color: C.sub, fontSize: 11, marginTop: 2, display: 'flex', gap: 6, flexWrap: 'wrap' } },
                      h('span', null, clueDecisionLabel(decision.value)),
                      decision.at ? h('span', null, formatStamp(decision.at)) : null)),
                  h(Button, { small: true, disabled: busy || Boolean(feedbackBusy), onClick: () => { void sendFeedback({ id }, 'restore') } }, pending ? '恢复中…' : '恢复')),
                decision.reason ? h('div', { style: { color: C.sub, fontSize: 11.5, marginTop: 3, whiteSpace: 'pre-wrap', wordBreak: 'break-word' } }, `备注：${decision.reason}`) : null)
            })) : null)
      }
      return h('div', null,
        props.globalAlerts ? null : h(AlertsBanner, { alerts }),
        h('div', { style: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', marginBottom: 4 } },
          h('div', { style: { minWidth: 0 } },
            h('h2', { style: { margin: 0, fontSize: 17, fontWeight: 650 } }, '健康线索'),
            h('div', { style: { color: C.sub, fontSize: 11.5, marginTop: 2, lineHeight: 1.6 } },
              '这是健康线索，不是诊断。如出现胸痛、呼吸困难、意识改变、严重过敏等紧急情况，请立即联系急救（如 120）或前往急诊。')),
          h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' } },
            h(Button, { small: true, onClick: () => { void refresh() }, disabled: busy }, busy ? '更新中…' : '更新线索'),
            h(Button, {
              small: true, disabled: deepStarting, onClick: () => props.onDeepStart?.(false),
              title: deepActive ? '查看正在进行的深度分析' : deepState && deepState.available === false ? (deepState.unavailableReason || '当前无法使用深度分析') : '用只读 Agent 复核完整资料',
            }, h(DeepIcon, { name: 'sparkle', size: 12 }), deepStarting ? '启动中…' : deepActive ? '复核中…' : '深入复核'))),
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 11.5, color: C.sub, marginBottom: 10 } },
          h('span', null, updatedAt ? `上次评估：${updatedAt}` : '尚未评估'),
          autoBusy ? h('span', { role: 'status', 'aria-live': 'polite', style: { color: C.brand, fontWeight: 600 } }, autoBusyText) : null),
        status === 'error' ? h('div', { role: 'status', style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', border: `1px solid color-mix(in srgb, ${C.err} 35%, transparent)`, background: `color-mix(in srgb, ${C.err} 6%, transparent)`, borderRadius: 8, padding: '6px 9px', fontSize: 12, marginBottom: 10 } },
          h('span', { style: { flex: '1 1 180px', color: C.text, whiteSpace: 'pre-wrap', wordBreak: 'break-word' } },
            `本次评估未完成：${analysisError || '模型或后台评估暂时不可用；已有线索不受影响。'}`),
          h(Button, { small: true, onClick: () => { void refresh() }, disabled: busy }, busy ? '更新中…' : '重试')) : null,
        props.memoryError ? h('div', { style: Object.assign({}, S.warnBox, { borderColor: C.warn, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }) },
          h('span', { style: { flex: '1 1 200px' } }, `刷新失败：${props.memoryError}。当前显示的是上次加载的结果。`),
          h(Button, { small: true, onClick: () => { void props.onRefresh?.() } }, '重新加载')) : null,
        error ? h('div', { role: 'alert', style: { color: C.err, fontSize: 12, marginBottom: 8, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
          h('span', { style: { whiteSpace: 'pre-wrap', wordBreak: 'break-word' } }, error),
          h(Button, { small: true, onClick: () => { void refresh() }, disabled: busy }, '重试')) : null,
        feedbackError ? h('div', { role: 'alert', style: { color: C.err, fontSize: 12, marginBottom: 8, whiteSpace: 'pre-wrap', wordBreak: 'break-word' } }, `反馈提交失败：${feedbackError}`) : null,
        clues.length === 0
          ? h('div', { style: S.card },
            h('div', { style: { fontSize: 13, marginBottom: 4 } }, '目前没有需要特别留意的线索。'),
            h('div', { style: S.muted }, '继续记录，有新的依据会自动更新。'))
          : clues.map((clue, index) => h(HypothesisCard, {
            key: clue.id || `clue-${index}`,
            clue, modelText, busy, feedbackBusy,
            onFeedback: (item, value, reason) => { void sendFeedback(item, value, reason) },
          })),
        deepState ? h(DeepUpgradeNudge, {
          suggestion: deepState.suggestion, latest: deepState.latest, active: deepState.active,
          available: deepState.available !== false, busy: deepStarting, dismissed: nudgeDismissed,
          onOpen: () => props.onOpenDeep?.(),
          onStart: () => props.onDeepStart?.(true),
          onDismiss: () => { if (typeof props.onDeepDismiss === 'function' && props.deepNudgeSig) props.onDeepDismiss(props.deepNudgeSig) },
        }) : null,
        h('div', { style: { marginTop: 6, borderTop: `1px solid ${C.border}`, paddingTop: 8 } },
          historyGroups.map(historySection)))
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
        h('div', { style: Object.assign({}, S.muted, { marginBottom: 8 }) }, '修改后会重新抽取实体与测量值，并触发「健康线索」重新评估。'),
        h(Field, { label: '内容' }, h('textarea', {
          className: 'hm-input',
          style: Object.assign({}, S.input, { minHeight: 130, resize: 'vertical', lineHeight: 1.6 }),
          value: text, placeholder: '记录内容…',
          onChange: (changeEvent) => setText(changeEvent.target.value),
        })),
        h('div', { style: S.grid2 },
          h(Field, { label: '日期' }, h(TextInput, { type: 'date', value: date, onChange: setDate })),
          h(Field, { label: '类型' }, h('select', { className: 'hm-input', style: S.input, value: category, onChange: (changeEvent) => setCategory(changeEvent.target.value) },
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
            className: 'hm-input',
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
              className: 'hm-input',
              style: Object.assign({}, S.input, { flex: '1 1 200px', minWidth: 140 }),
              type: 'search', value: query, 'aria-label': '搜索长期记忆',
              placeholder: '搜索记忆，例如「头痛」「二甲双胍」「医生说过什么」',
              onChange: (event) => setQuery(event.target.value),
            }),
            h('select', {
              className: 'hm-input',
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

    // ===================================================== deep analysis (Agent)
    // Read-only "深度分析（Agent 模式）". Everything below uses the existing
    // theme tokens and plain React elements; no external icons, charts or build.
    const DEEP_URGENCY = [
      { key: 'emergency', label: '立即就医', tone: 'err', color: C.err, rank: 0 },
      { key: 'urgent', label: '尽快评估', tone: 'warn', color: C.warn, rank: 1 },
      { key: 'see-doctor', label: '预约就诊', tone: 'brand', color: C.brand, rank: 2 },
      { key: 'self-monitor', label: '观察记录', tone: 'ok', color: C.ok, rank: 3 },
      { key: 'insufficient', label: '信息不足', tone: 'idle', color: C.idle, rank: 4 },
    ]
    const DEEP_SAFETY_TEXT = '本分析由 AI 基于你保存的本地健康资料生成，仅供健康管理参考，不能替代医生面诊或诊断，也不得作为自行调整用药或停药的依据。出现胸痛、呼吸困难、意识改变、严重过敏等急症，请立即拨打 120 或前往急诊。'
    const DEEP_SR_ONLY = { position: 'absolute', width: 1, height: 1, padding: 0, margin: -1, overflow: 'hidden', clip: 'rect(0, 0, 0, 0)', whiteSpace: 'nowrap', border: 0 }
    const DEEP_CSS = [
      '@keyframes hm-deep-breathe{0%,100%{opacity:.35;transform:scale(.82)}50%{opacity:1;transform:scale(1.06)}}',
      '@keyframes hm-deep-spin{to{transform:rotate(360deg)}}',
      '.hm-deep-breathe{animation:hm-deep-breathe 1.8s ease-in-out infinite}',
      '.hm-deep-spin{animation:hm-deep-spin 1s linear infinite}',
      '.hm-btn{background:var(--hm-btn-bg,transparent)}',
      '@media (hover:hover){.hm-btn:hover:not(:disabled){background:var(--hm-btn-hover-bg,var(--dsw-alias-interactive-bg-hover))}}',
      '.hm-btn:focus-visible,.hm-member:focus-visible,.hm-input:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px}',
      '.hm-deep-focusable:focus-visible,.hm-deep-node:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px}',
      '@media (prefers-reduced-motion: reduce){.hm-deep-breathe,.hm-deep-spin{animation:none!important}.hm-deep-anim{transition:none!important}}',
    ].join('\n')
    const DEEP_ICON_PATHS = {
      sparkle: [
        ['path', { d: 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3z' }],
        ['path', { d: 'M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8L19 16z' }],
      ],
      shield: [
        ['path', { d: 'M12 3l7 3v5c0 4.5-2.8 8-7 10-4.2-2-7-5.5-7-10V6l7-3z' }],
        ['path', { d: 'M9 12l2 2 4-4' }],
      ],
      clock: [['circle', { cx: 12, cy: 12, r: 9 }], ['path', { d: 'M12 7v5l3 2' }]],
      history: [
        ['path', { d: 'M3 12a9 9 0 1 0 3-6.7' }],
        ['path', { d: 'M3 4v5h5' }],
        ['path', { d: 'M12 7v5l3 2' }],
      ],
      refresh: [['path', { d: 'M20 11a8 8 0 1 0-2.3 6.3' }], ['path', { d: 'M20 4v7h-7' }]],
      stop: [['rect', { x: 7, y: 7, width: 10, height: 10, rx: 1.6 }]],
      chevronRight: [['path', { d: 'M9 6l6 6-6 6' }]],
      chevronDown: [['path', { d: 'M6 9l6 6 6-6' }]],
      check: [['path', { d: 'M5 12l4.5 4.5L19 7' }]],
      alert: [
        ['path', { d: 'M12 4l9 15H3L12 4z' }],
        ['path', { d: 'M12 10v4' }],
        ['path', { d: 'M12 17v.4' }],
      ],
      info: [['circle', { cx: 12, cy: 12, r: 9 }], ['path', { d: 'M12 11v5' }], ['path', { d: 'M12 8v.3' }]],
      doc: [
        ['path', { d: 'M7 3h8l4 4v14H7z' }],
        ['path', { d: 'M15 3v4h4' }],
        ['path', { d: 'M10 12h6' }],
        ['path', { d: 'M10 16h6' }],
      ],
      memory: [
        ['path', { d: 'M5 5h14v11H9l-4 4z' }],
        ['path', { d: 'M9 9h6' }],
        ['path', { d: 'M9 12h4' }],
      ],
      quote: [
        ['path', { d: 'M9 7H5v6h4v4H5' }],
        ['path', { d: 'M19 7h-4v6h4v4h-4' }],
      ],
      external: [
        ['path', { d: 'M14 4h6v6' }],
        ['path', { d: 'M20 4l-9 9' }],
        ['path', { d: 'M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5' }],
      ],
      x: [['path', { d: 'M6 6l12 12' }], ['path', { d: 'M18 6L6 18' }]],
      play: [['path', { d: 'M8 5l11 7-11 7z' }]],
      trash: [
        ['path', { d: 'M4 7h16' }],
        ['path', { d: 'M9 7V4h6v3' }],
        ['path', { d: 'M6 7l1 13h10l1-13' }],
        ['path', { d: 'M10 11v6M14 11v6' }],
      ],
      nodes: [
        ['circle', { cx: 5, cy: 6, r: 2.2 }],
        ['circle', { cx: 5, cy: 18, r: 2.2 }],
        ['circle', { cx: 19, cy: 12, r: 2.2 }],
        ['path', { d: 'M7.1 7.2l8.8 3.7M7.1 16.8l8.8-3.7' }],
      ],
      list: [
        ['path', { d: 'M8 6h12M8 12h12M8 18h12' }],
        ['circle', { cx: 4, cy: 6, r: 1 }],
        ['circle', { cx: 4, cy: 12, r: 1 }],
        ['circle', { cx: 4, cy: 18, r: 1 }],
      ],
      search: [['circle', { cx: 11, cy: 11, r: 6.5 }], ['path', { d: 'M16 16l4.5 4.5' }]],
      grid: [
        ['rect', { x: 3.5, y: 3.5, width: 7, height: 7, rx: 1.6 }],
        ['rect', { x: 13.5, y: 3.5, width: 7, height: 7, rx: 1.6 }],
        ['rect', { x: 3.5, y: 13.5, width: 7, height: 7, rx: 1.6 }],
        ['rect', { x: 13.5, y: 13.5, width: 7, height: 7, rx: 1.6 }],
      ],
      timeline: [
        ['path', { d: 'M4 12h16' }],
        ['circle', { cx: 8, cy: 12, r: 2.3 }],
        ['circle', { cx: 16, cy: 12, r: 2.3 }],
      ],
      book: [
        ['path', { d: 'M5 19c0-5 2.5-9 7-11 4.5 2 7 6 7 11' }],
        ['path', { d: 'M12 8v11' }],
        ['path', { d: 'M12 13l3-2M12 15l-3-2' }],
      ],
      heart: [
        ['path', { d: 'M12 20.5s-7.5-4.7-7.5-10.2A4.3 4.3 0 0 1 12 7.2a4.3 4.3 0 0 1 7.5 3.1c0 5.5-7.5 10.2-7.5 10.2z' }],
      ],
      arrowRight: [['path', { d: 'M5 12h14' }], ['path', { d: 'M13 6l6 6-6 6' }]],
    }
    const DEEP_SYSTEM_LAYERS = [
      { key: 'base', label: '底层', sub: '基础功能' },
      { key: 'core', label: '中层', sub: '核心功能' },
      { key: 'high', label: '高层', sub: '功能表现' },
    ]
    const DEEP_SYSTEM_MATRIX = [
      { key: 'mitochondria', short: '线粒体', full: '细胞能量与线粒体系统', layer: 'base', match: ['线粒体', '细胞能量'] },
      { key: 'autophagy', short: '自噬', full: '细胞自噬与废物清除系统', layer: 'base', match: ['自噬', '废物清除'] },
      { key: 'epigenetics', short: '表观遗传', full: '表观遗传与 DNA 修复系统', layer: 'base', match: ['表观遗传', 'DNA 修复', '表观'] },
      { key: 'gut', short: '肠道', full: '肠道微生态与屏障系统', layer: 'base', match: ['肠道', '微生态'] },
      { key: 'metabolism', short: '代谢', full: '代谢失衡系统', layer: 'core', match: ['代谢'] },
      { key: 'inflammation', short: '炎症', full: '炎症与 SASP 系统', layer: 'core', match: ['炎症', 'SASP'] },
      { key: 'lipids', short: '脂质', full: '脂蛋白结构与脂质转运系统', layer: 'core', match: ['脂质', '脂蛋白', '血脂'] },
      { key: 'cardiovascular', short: '心血管', full: '心血管老化系统', layer: 'high', match: ['心血管'] },
      { key: 'immune', short: '免疫', full: '免疫衰老系统', layer: 'high', match: ['免疫'] },
      { key: 'liver', short: '肝脏', full: '肝脏与蛋白稳态系统', layer: 'high', match: ['肝脏', '肝酶', '蛋白稳态', '肝功能'] },
      { key: 'muscle', short: '肌肉', full: '肌肉与体能储备系统', layer: 'high', match: ['肌肉', '体能'] },
      { key: 'neuro', short: '神经心理', full: '神经与心理健康系统', layer: 'high', match: ['神经', '心理'] },
    ]
    const DS = {
      head: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 12 },
      headText: { minWidth: 0, flex: '1 1 280px' },
      title: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 16, fontWeight: 650, margin: 0, lineHeight: 1.4 },
      meta: { display: 'flex', alignItems: 'center', gap: '5px 8px', flexWrap: 'wrap', color: C.sub, fontSize: 11.5, marginTop: 5, lineHeight: 1.55 },
      sep: { color: C.border2 },
      mono: { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', fontSize: 10.5, background: C.layer2, padding: '1px 5px', borderRadius: 5 },
      actions: { display: 'flex', gap: 7, flexWrap: 'wrap', alignItems: 'center' },
      card: { border: `1px solid ${C.border}`, borderRadius: 12, background: C.layer, padding: 16, marginBottom: 14, minWidth: 0 },
      headRow: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', marginBottom: 10 },
      cardTitle: { display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: 14, fontWeight: 650, minWidth: 0, flexWrap: 'wrap' },
      cardSub: { color: C.sub, fontSize: 11, fontWeight: 400 },
      tiny: { color: C.sub, fontSize: 11, lineHeight: 1.6 },
      wrap: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' },
      clamp2: { display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' },
      clamp3: { display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' },
      dashedRow: { borderBottom: `1px dashed ${C.border}` },
      linkBtn: { border: 'none', background: 'transparent', color: C.brand, cursor: 'pointer', padding: 0, font: 'inherit', fontSize: 11.5, display: 'inline-flex', alignItems: 'center', gap: 3 },
      focusable: 'hm-deep-focusable',
    }

    function deepWithAlpha(color, percent) {
      return 'color-mix(in srgb, ' + color + ' ' + percent + '%, transparent)'
    }
    function deepFirstPositive(values, fallback) {
      for (const value of values || []) {
        const number = Number(value)
        if (Number.isFinite(number) && number > 0) return number
      }
      return fallback
    }
    function deepClamp(value, min, max) {
      return Math.min(max, Math.max(min, value))
    }
    function deepUrgencyInfo(value) {
      for (const item of DEEP_URGENCY) if (item.key === value) return item
      return DEEP_URGENCY[4]
    }
    function deepLevelColor(level) {
      return level === 'high' ? C.err : level === 'medium' ? C.warn : C.ok
    }
    function deepStatusColor(status) {
      return status === '关注' ? C.warn : status === '正常' ? C.ok : C.idle
    }
    function deepStatusTone(status) {
      return status === '关注' ? 'warn' : status === '正常' ? 'ok' : 'idle'
    }
    function deepSystemKeyFor(name) {
      const text = String(name || '').trim()
      if (!text) return ''
      for (const item of DEEP_SYSTEM_MATRIX) if (item.full === text || item.short === text) return item.key
      for (const item of DEEP_SYSTEM_MATRIX) {
        if (item.match.some((keyword) => text.indexOf(keyword) >= 0)) return item.key
      }
      return ''
    }
    function deepShortDate(value) {
      const text = value === undefined || value === null ? '' : String(value).trim()
      if (!text) return ''
      const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(text)
      if (match) return match[2] + '-' + match[3]
      return text.length > 10 ? text.slice(0, 10) : text
    }
    function deepShortText(value, max) {
      const text = value === undefined || value === null ? '' : String(value).replace(/\s+/g, ' ').trim()
      if (!text) return ''
      const limit = max || 36
      return text.length > limit ? text.slice(0, limit - 1) + '…' : text
    }
    function deepShortHash(value, length) {
      const text = value === undefined || value === null ? '' : String(value).trim()
      if (!text) return ''
      return text.length > (length || 8) ? text.slice(0, length || 8) : text
    }
    function deepModelText(model) {
      if (!model) return ''
      if (typeof model === 'string') return model
      const provider = model.provider || model.name || ''
      const name = model.model || ''
      if (provider && name) return String(provider) + ' / ' + String(name)
      return String(name || provider || '')
    }
    function deepFormatDuration(ms) {
      const raw = Number(ms)
      if (!Number.isFinite(raw) || raw <= 0) return ''
      const seconds = Math.round(raw / 1000)
      if (seconds < 60) return String(seconds) + ' 秒'
      const minutes = Math.floor(seconds / 60)
      const rest = seconds % 60
      return rest > 0 ? minutes + ' 分 ' + rest + ' 秒' : minutes + ' 分钟'
    }
    function deepFormatToolDuration(ms) {
      const raw = Number(ms)
      if (!Number.isFinite(raw) || raw <= 0) return ''
      if (raw < 1000) return Math.max(1, Math.round(raw)) + ' ms'
      return (raw / 1000).toFixed(1) + ' s'
    }
    function deepFormatClock(seconds) {
      const total = Math.max(0, Math.floor(Number(seconds) || 0))
      return String(Math.floor(total / 60)).padStart(2, '0') + ':' + String(total % 60).padStart(2, '0')
    }
    function deepFormatWait(seconds) {
      const total = Math.max(0, Math.round(Number(seconds) || 0))
      if (total < 60) return total + ' 秒'
      const minutes = Math.floor(total / 60)
      const rest = total % 60
      return rest === 0 ? minutes + ' 分钟' : minutes + ' 分 ' + rest + ' 秒'
    }
    function deepParseTime(value) {
      if (value === undefined || value === null || value === '') return 0
      if (value instanceof Date) {
        const time = value.getTime()
        return Number.isFinite(time) ? time : 0
      }
      if (typeof value === 'number') return Number.isFinite(value) ? value : 0
      const text = String(value).trim()
      if (!text) return 0
      let parsed = Date.parse(text)
      if (!Number.isFinite(parsed) && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(text)) parsed = Date.parse(text.replace(' ', 'T'))
      return Number.isFinite(parsed) ? parsed : 0
    }
    function deepNormalizeTarget(target) {
      if (target && target.kind === 'record' && target.recordId) return { kind: 'record', recordId: String(target.recordId) }
      return { kind: 'person' }
    }
    function deepLatestMatchesTarget(latest, target) {
      if (!latest || latest.status !== 'done' || latest.stale) return false
      const wanted = deepNormalizeTarget(target)
      if (wanted.kind === 'person') return true
      const actual = latest.target && typeof latest.target === 'object' ? deepNormalizeTarget(latest.target) : { kind: 'person' }
      if (actual.kind === 'person') return true
      return actual.kind === 'record' && String(actual.recordId || '') === String(wanted.recordId || '')
    }
    function deepTargetLabel(view) {
      const target = view && view.target && typeof view.target === 'object' ? view.target : null
      if (target && target.kind === 'record') {
        const date = view && view.evidence && view.evidence.targetDate ? String(view.evidence.targetDate) : ''
        return date ? '记录 ' + date + ' 及之前' : '指定记录及之前'
      }
      return '当前全部资料'
    }
    function deepTargetShort(view) {
      const target = view && view.target && typeof view.target === 'object' ? view.target : null
      if (target && target.kind === 'record') {
        const date = view && view.evidence && view.evidence.targetDate ? String(view.evidence.targetDate) : ''
        return date ? '记录 ' + date : '指定记录'
      }
      return '全部当前资料'
    }
    function deepTargetShortForHistory(view, records) {
      const base = deepTargetShort(view)
      if (base !== '指定记录') return base
      const target = view && view.target && typeof view.target === 'object' ? view.target : null
      if (target && target.kind === 'record') {
        const hit = asArray(records).find((record) => record && record.id === target.recordId)
        if (hit && hit.date) return '记录 ' + String(hit.date)
      }
      return base
    }
    function deepStaleText(view) {
      const reason = view && view.staleReason ? String(view.staleReason) : ''
      if (reason === 'record_deleted') return '分析所基于的目标记录已删除或不再可用'
      if (reason === 'evidence_changed') return '分析完成后有新的健康记录或长期记忆更新'
      if (reason && !/^[a-z_]+$/.test(reason)) return reason
      return '分析完成后健康资料有更新'
    }
    function deepErrorInfo(error) {
      const code = error && error.code ? String(error.code) : ''
      const raw = error && error.message ? String(error.message) : ''
      const map = {
        DEEP_TIMEOUT: ['本次分析超过时间上限', '已自动停止，未生成有效结论。已有记录、快速建议与急症提示均不受影响。'],
        DEEP_STEP_LIMIT: ['达到模型步数上限', '模型没有在预算内提交有效结论。可以重试；已有记录与快速建议不受影响。'],
        DEEP_TOOL_LIMIT: ['达到只读检索次数上限', '模型未能在工具预算内提交结论。可以重试；已有资料与快速建议不受影响。'],
        DEEP_NO_RESULT: ['模型未提交有效结论', '本次没有保存半成品结果。可以重试；如多次出现，可考虑更换支持工具调用的模型。'],
        DEEP_INTERRUPTED: ['上次分析被中断', '插件或服务在分析过程中重启，本次分析没有保存结论。请重新分析。'],
        DEEP_UNAVAILABLE: ['当前无法使用深度分析', '没有可用的 Agent 服务，或当前模型不支持工具调用。'],
        DEEP_AGENTS_UNAVAILABLE: ['当前无法使用深度分析', '没有可用的 Agent 服务。请确认 DSH 的 Agent 服务已启用后重试。'],
        DEEP_MODEL_UNAVAILABLE: ['模型服务不可用或未配置', '请检查 DSH 的模型 / Provider 配置后重试；已有记录与快速建议不受影响。'],
        DEEP_VALIDATION: ['结果未通过校验', '模型提交的内容未通过结构与证据校验，未保存为有效结论。可以重试。'],
        DEEP_VALIDATION_FAILED: ['结果未通过校验', '模型提交的内容未通过结构与证据校验，未保存为有效结论。可以重试。'],
        DEEP_AGENT_ERROR: ['模型或 Agent 调用出错', '本次分析未完成，可以稍后重试或更换模型；已有记录与快速建议不受影响。'],
        DEEP_UNLOADED: ['插件已卸载或正在重载', '本次分析被中断，没有保存结论。重新加载插件后可以再试。'],
        MODEL_NO_TOOL_CALL: ['当前模型未调用工具', '模型没有调用任何工具，可能不支持工具调用；未生成有效结论。请更换支持工具调用的模型后重试。'],
        DEEP_BUSY: ['当前分析任务较多', '请稍后再试，或稍后查看正在进行的分析。'],
        DEEP_MODEL_ERROR: ['模型服务暂时不可用', '请求模型时出错，本次分析未完成。请稍后重试。'],
        DEEP_UNSUPPORTED_MODEL: ['当前模型不支持工具调用', '请更换支持工具调用的模型，或检查 DSH 的模型配置后再试。'],
        DEEP_CANCELLED: ['已停止分析', '本次分析没有保存结论。'],
      }
      const hit = map[code]
      if (hit) return { title: hit[0], body: hit[1], raw, code }
      if (raw) return { title: '分析未完成', body: '本次分析没有生成有效结论，已有记录与快速建议不受影响。', raw, code }
      return { title: '分析未完成', body: '本次分析没有生成有效结论，已有记录与快速建议不受影响。可以重试。', raw: '', code }
    }
    function deepReducedMotion() {
      try {
        return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches === true
      } catch {
        return false
      }
    }
    function deepInitialWidth() {
      try {
        if (typeof window !== 'undefined' && Number(window.innerWidth) > 0) return Math.max(320, Math.min(1040, Number(window.innerWidth) - 320))
      } catch {}
      return 900
    }
    function useDeepElementWidth(ref) {
      const [width, setWidth] = useState(deepInitialWidth())
      useEffect(() => {
        const node = ref && ref.current
        if (!node) return
        const read = () => {
          let next = 0
          try { next = node.clientWidth || Math.round(node.getBoundingClientRect().width) } catch {}
          if (next > 0) setWidth((current) => Math.abs(current - next) > 1 ? next : current)
        }
        read()
        let observer = null
        if (typeof ResizeObserver === 'function') {
          observer = new ResizeObserver(read)
          observer.observe(node)
        }
        if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') window.addEventListener('resize', read)
        return () => {
          if (observer && typeof observer.disconnect === 'function') observer.disconnect()
          if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') window.removeEventListener('resize', read)
        }
      }, [ref])
      return width
    }
    function useDeepNow(active) {
      const [now, setNow] = useState(() => Date.now())
      useEffect(() => {
        if (!active) return
        setNow(Date.now())
        const timer = setInterval(() => setNow(Date.now()), 1000)
        return () => clearInterval(timer)
      }, [active])
      return now
    }

    function DeepIcon(props) {
      const name = (props && props.name) || 'sparkle'
      const size = (props && props.size) || 14
      const entries = DEEP_ICON_PATHS[name] || DEEP_ICON_PATHS.sparkle
      const style = Object.assign({ display: 'inline-block', flexShrink: 0, verticalAlign: '-2px' }, (props && props.style) || {})
      return h('svg', {
        viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor',
        strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true', focusable: 'false', style,
      }, entries.map((entry, index) => h(entry[0], Object.assign({ key: String(index) }, entry[1]))))
    }

    function DeepSpinner(props) {
      const size = (props && props.size) || 12
      const color = (props && props.color) || C.brand
      return h('span', {
        'aria-hidden': true, className: 'hm-deep-spin',
        style: { display: 'inline-block', width: size, height: size, borderRadius: '50%', border: '1.6px solid ' + deepWithAlpha(color, 28), borderTopColor: color, flexShrink: 0, boxSizing: 'border-box' },
      })
    }

    function DeepLiveDot() {
      return h('span', { 'aria-hidden': true, className: 'hm-deep-breathe', style: { display: 'inline-block', width: 7, height: 7, borderRadius: '50%', background: C.brand, flexShrink: 0 } })
    }

    function DeepAgentBadge() {
      return h('span', {
        style: {
          display: 'inline-flex', alignItems: 'center', gap: 4, padding: '1px 8px 1px 6px', borderRadius: 999, fontSize: 11, fontWeight: 600,
          color: C.brand, background: deepWithAlpha(C.brand, 10), border: '1px solid ' + deepWithAlpha(C.brand, 24), whiteSpace: 'nowrap',
        },
      }, h(DeepIcon, { name: 'sparkle', size: 12 }), 'Agent 模式')
    }

    function DeepSafetyNote(props) {
      return h('div', { style: Object.assign({ display: 'flex', alignItems: 'flex-start', gap: 7, marginTop: 12, paddingTop: 10, borderTop: '1px dashed ' + C.border2, color: C.sub, fontSize: 11, lineHeight: 1.65 }, (props && props.style) || {}) },
        h('span', { 'aria-hidden': true, style: { color: C.ok, flexShrink: 0, marginTop: 2 } }, h(DeepIcon, { name: 'shield', size: 14 })),
        h('span', { style: { minWidth: 0 } }, (props && props.children) || DEEP_SAFETY_TEXT))
    }

    function deepMetaParts(parts) {
      const output = []
      ;(parts || []).forEach((part, index) => {
        if (part === null || part === undefined || part === '' || part === false) return
        if (output.length > 0) output.push(h('span', { key: 'sep-' + index, 'aria-hidden': true, style: DS.sep }, '·'))
        output.push(h('span', { key: 'part-' + index, style: { display: 'inline-flex', alignItems: 'center', gap: 4, minWidth: 0, flexWrap: 'wrap' } }, part))
      })
      return output
    }

    function deepViewTraceCounts(view) {
      const trace = asArray(view && view.trace)
      let steps = 0
      let tools = 0
      for (const entry of trace) {
        if (!entry || entry.type !== 'step') continue
        steps += 1
        tools += asArray(entry.tools).length
      }
      const progress = view && view.progress && typeof view.progress === 'object' ? view.progress : {}
      const progressSteps = Number(progress.steps)
      const progressTools = Number(progress.toolCalls)
      return {
        steps: Math.max(steps, Number.isFinite(progressSteps) ? progressSteps : 0),
        tools: Math.max(tools, Number.isFinite(progressTools) ? progressTools : 0),
      }
    }

    function deepViewDurationMs(view) {
      if (!view || typeof view !== 'object') return 0
      const recorded = Number(view.durationMs)
      if (Number.isFinite(recorded) && recorded > 0) return recorded
      const started = deepParseTime(view.startedAt || view.createdAt)
      const finished = deepParseTime(view.finishedAt)
      if (started && finished && finished >= started) return finished - started
      const progress = view.progress && typeof view.progress === 'object' ? view.progress : {}
      const elapsed = Number(progress.elapsedMs)
      return Number.isFinite(elapsed) && elapsed > 0 ? elapsed : 0
    }

    // --------------------------------------------------- deep upgrade nudge
    function DeepUpgradeNudge(props) {
      const suggestion = props && props.suggestion && typeof props.suggestion === 'object' ? props.suggestion : null
      const reasons = asArray(suggestion && suggestion.reasons).filter((item) => item && typeof item === 'object')
      const active = props && props.active && typeof props.active === 'object' ? props.active : null
      const latest = props && props.latest && typeof props.latest === 'object' ? props.latest : null
      const hasCurrent = Boolean(latest && latest.status === 'done' && !latest.stale)
      const available = Boolean(props && props.available === true)
      const busy = Boolean(props && props.busy)
      const dismissed = Boolean(props && props.dismissed)
      const recommended = Boolean(suggestion && suggestion.recommended === true)
      if (!available || dismissed) return null
      if (!active && !hasCurrent && !recommended) return null
      const mode = active ? 'active' : hasCurrent ? 'current' : 'suggest'
      const title = mode === 'active' ? '深度分析正在进行中'
        : mode === 'current' ? '已有基于当前资料的深度分析结果'
          : '快速结果里有值得进一步核对的信号'
      const detail = mode === 'active'
        ? '只读 Agent 正在交叉核对完整资料；可以切换到其他页面，完成后会保留在「深度分析」里。'
        : mode === 'current'
          ? '可以打开查看复核结论、证据依据与原文引用；深度结果不会覆盖快速结果。'
          : '可让 Agent 只读查阅完整记录与长期记忆并交叉核对，约 1–2 分钟。'
      const primaryLabel = busy ? '启动中…' : mode === 'active' ? '查看运行进度' : mode === 'current' ? '查看深度结果' : '深度分析（Agent 模式）'
      const primaryIcon = mode === 'active' ? 'clock' : 'sparkle'
      const onPrimary = mode === 'suggest' ? props.onStart : props.onOpen
      const tint = mode === 'suggest' ? C.warn : C.brand
      return h('div', {
        role: 'region', 'aria-label': '深度分析建议',
        style: { borderRadius: 11, padding: '11px 13px', marginBottom: 12, display: 'flex', alignItems: 'flex-start', gap: 10, border: '1px solid ' + deepWithAlpha(tint, mode === 'suggest' ? 32 : 24), background: 'color-mix(in srgb, ' + tint + ' 5%, ' + C.layer + ')' },
      },
        h('span', { 'aria-hidden': true, style: { flexShrink: 0, width: 26, height: 26, borderRadius: 8, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', color: tint, background: deepWithAlpha(tint, 11), marginTop: 1 } }, h(DeepIcon, { name: 'sparkle', size: 15 })),
        h('div', { style: { flex: '1 1 240px', minWidth: 0 } },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } },
            h('strong', { style: { fontSize: 13, fontWeight: 650 } }, title),
            mode === 'active' ? h(DeepLiveDot) : null,
            mode === 'current' && latest && latest.overallRiskLevel ? h(Chip, { tone: levelTone(latest.overallRiskLevel) }, '总体风险 ' + levelText(latest.overallRiskLevel)) : null),
          reasons.length > 0 ? h('div', { style: { display: 'flex', gap: 5, flexWrap: 'wrap', marginTop: 5 } },
            reasons.slice(0, 4).map((reason, index) => h(Chip, { key: String(reason.code || index), tone: 'warn' },
              h('span', { title: reason.detail ? String(reason.detail) : undefined }, itemText(reason.label) || itemText(reason.code) || '值得核对')))) : null,
          h('div', { style: { color: C.sub, fontSize: 11.5, marginTop: 5, lineHeight: 1.6 } }, detail),
          h('div', { style: { display: 'flex', gap: 7, flexWrap: 'wrap', alignItems: 'center', marginTop: 8 } },
            h(Button, { small: true, kind: 'primary', disabled: busy, onClick: onPrimary }, h(DeepIcon, { name: primaryIcon, size: 12 }), primaryLabel),
            mode === 'suggest' ? h(Button, { small: true, disabled: busy, onClick: props.onDismiss }, '暂不需要') : null,
            mode === 'suggest' ? h('span', { style: { color: C.sub, fontSize: 11 } }, '只读 · 不改记录与建议 · 不诊断') : null)))
    }

    // ----------------------------------------------------- confirm dialog
    function DeepConfirmDialog(props) {
      const person = props.person || {}
      const target = deepNormalizeTarget(props.target)
      const records = asArray(props.records).filter((record) => record && typeof record === 'object')
      const memory = props.memory && typeof props.memory === 'object' ? props.memory : null
      const targetRecord = target.kind === 'record' ? records.find((record) => record.id === target.recordId) || null : null
      let memoryCount = null
      if (memory) {
        const stats = memory.stats && typeof memory.stats === 'object' ? memory.stats : null
        if (stats && Number.isFinite(Number(stats.total))) memoryCount = Number(stats.total)
        else if (Array.isArray(memory.events)) memoryCount = memory.events.length
      }
      const budget = props.latest && props.latest.budget && typeof props.latest.budget === 'object' ? props.latest.budget : {}
      const limitSec = Math.round(deepFirstPositive([budget.timeLimitMs], 1800000) / 1000)
      const maxSteps = deepFirstPositive([budget.maxSteps], 30)
      const configuredModel = deepModelText(props.defaultModel) || deepModelText(props.latest && props.latest.model)
      const modelText = configuredModel || '跟随当前默认模型 / 插件配置'
      const focusText = props.focus === 'hypotheses' ? '重点复核风险假设' : props.focus === 'advice' ? '重点复核健康建议' : '综合复核建议与风险假设'
      const estimateText = limitSec >= 120 ? '约 1–' + Math.min(15, Math.max(1, Math.round(limitSec / 60))) + ' 分钟' : '约 30–' + limitSec + ' 秒'
      const scopeText = target.kind === 'record'
        ? (targetRecord
          ? '记录 ' + (targetRecord.date || '') + ' 及之前（只纳入不晚于该日期的记录与记忆）'
          : '指定记录及之前的资料（按目标日期截断）')
        : '当前全部资料（记录与有效长期记忆）'
      const countText = [records.length > 0 ? records.length + ' 条记录' : '', memoryCount !== null ? memoryCount + ' 条长期记忆' : ''].filter(Boolean).join(' · ')
      const rows = [
        ['成员', String(person.name || '当前成员')],
        ['分析范围', scopeText + (countText ? '；当前共 ' + countText : '')],
        ['分析重点', focusText],
        ['使用模型', modelText + (configuredModel ? '（跟随当前插件 / DSH 默认配置）' : '')],
        ['预计耗时', estimateText + '，会多次调用模型，消耗更多 token；后台低优先级运行，会让位于繁忙的前台对话；安全上限 ' + deepFormatWait(limitSec) + ' / ' + maxSteps + ' 步'],
      ]
      const bullets = [
        ['shield', '只读检索记录与长期记忆，不会修改任何健康数据、建议或假设反馈'],
        ['shield', '不会诊断、开药或建议自行调整用药；结果仅供健康管理参考'],
        ['sparkle', '结束后单独保存一份「深度分析结果」，不覆盖快速结果'],
        ['alert', '急症规则与就医提醒独立生效，不等待本次分析'],
      ]
      const unavailable = props.available === false
      const busy = Boolean(props.busy)

      useEffect(() => {
        if (busy || unavailable) return
        if (typeof document === 'undefined') return
        const timer = setTimeout(() => {
          try {
            const node = document.querySelector('[data-deep-focus="confirm"]')
            if (node && typeof node.focus === 'function') node.focus()
          } catch {}
        }, 40)
        return () => clearTimeout(timer)
      }, [busy, unavailable])

      return h(Modal, { title: '深度分析（Agent 模式）', onClose: props.onClose, width: 580 },
        h('div', { style: { color: C.sub, fontSize: 12.5, lineHeight: 1.7, marginBottom: 12 } },
          '让只读 Agent 在完整资料中交叉核对证据，给出可追溯的复核结果；不会自动运行，也不会影响快速通道。'),
        unavailable ? h('div', { role: 'alert', style: Object.assign({}, S.warnBox, { borderColor: C.err, color: C.err }) }, '当前无法开始深度分析：' + (props.unavailableReason || '没有可用的 Agent 服务或模型不支持工具调用。')) : null,
        h('div', { role: 'group', 'aria-label': '本次分析配置', style: { display: 'grid', gridTemplateColumns: 'auto minmax(0, 1fr)', gap: '7px 12px', fontSize: 12, background: C.layer2, border: '1px solid ' + C.border, borderRadius: 9, padding: '10px 12px' } },
          rows.map((row, index) => h(React.Fragment, { key: String(index) },
            h('div', { style: { color: C.sub, whiteSpace: 'nowrap' } }, row[0]),
            h('div', { style: { minWidth: 0, wordBreak: 'break-word' } }, row[1])))),
        h('div', { style: { display: 'flex', flexDirection: 'column', gap: 6, marginTop: 12 } },
          bullets.map((bullet, index) => h('div', { key: String(index), style: { display: 'flex', alignItems: 'flex-start', gap: 7, fontSize: 12, lineHeight: 1.6 } },
            h('span', { 'aria-hidden': true, style: { flexShrink: 0, marginTop: 2, color: bullet[0] === 'alert' ? C.warn : C.ok } }, h(DeepIcon, { name: bullet[0], size: 13 })),
            h('span', { style: { minWidth: 0, color: C.text } }, bullet[1])))),
        h('div', { style: { color: C.sub, fontSize: 11, lineHeight: 1.65, marginTop: 10 } },
          '数据仅发送到当前配置的模型服务。分析过程只保存步骤与工具摘要，不保存模型内部思考。'),
        props.error ? h('div', { role: 'alert', style: { color: C.err, fontSize: 12, marginTop: 10, whiteSpace: 'pre-wrap', wordBreak: 'break-word' } }, '启动失败：' + props.error) : null,
        h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16, alignItems: 'center', flexWrap: 'wrap' } },
          h('span', { style: { marginRight: 'auto', color: C.sub, fontSize: 11 } }, '深度分析不会自动触发'),
          h(Button, { onClick: props.onClose, disabled: busy }, '取消'),
          h(Button, {
            kind: 'primary', onClick: props.onConfirm, disabled: busy || unavailable, 'data-deep-focus': 'confirm', 'aria-busy': busy ? 'true' : undefined,
          }, busy ? h(DeepSpinner, { size: 11, color: C.onPrimary }) : h(DeepIcon, { name: 'sparkle', size: 12 }), busy ? '正在启动…' : '开始分析')))
    }

    // --------------------------------------------------- deep data helpers
    function deepParseAdvicePath(path) {
      const text = String(path === undefined || path === null ? '' : path).trim()
      const match = /(?:^|\.)([a-zA-Z]+)[.[](\d+)\]?$/.exec(text)
      if (!match) return null
      return { kind: match[1], index: Number(match[2]) }
    }

    function deepAdvicePathInfo(advice, path) {
      const raw = String(path === undefined || path === null ? '' : path)
      const parsed = deepParseAdvicePath(raw)
      if (!parsed) {
        return { key: raw, kind: '', index: -1, title: deepShortText(raw, 26) || '建议引用', detail: '', path: raw }
      }
      const list = asArray(advice && advice[parsed.kind]).filter((entry) => entry !== null && entry !== undefined)
      const entry = list[parsed.index]
      let title = ''
      if (parsed.kind === 'risks') title = '建议 · ' + (entry && entry.title ? String(entry.title) : '风险提示')
      else if (parsed.kind === 'systems') title = '建议 · ' + (entry && entry.system ? String(entry.system) : '系统评估')
      else if (parsed.kind === 'trend') title = '建议 · 趋势解读'
      else if (parsed.kind === 'diet') title = '建议 · 饮食' + (entry && entry.title ? '：' + entry.title : '')
      else if (parsed.kind === 'fitness') title = '建议 · 健身' + (entry && entry.title ? '：' + entry.title : '')
      else if (parsed.kind === 'monitoring') title = '建议 · 监测' + (entry && entry.title ? '：' + entry.title : '')
      else title = '建议 · ' + (deepShortText(entry && (entry.title || entry.system || entry.text), 18) || parsed.kind)
      const detail = entry && typeof entry === 'object' ? String(entry.detail || entry.finding || entry.text || '') : entry === undefined || entry === null ? '' : String(entry)
      return { key: parsed.kind + '.' + parsed.index, kind: parsed.kind, index: parsed.index, title, detail, path: raw }
    }

    function buildDeepContext(result, evidence) {
      const safeResult = result && typeof result === 'object' ? result : {}
      const safeEvidence = evidence && typeof evidence === 'object' ? evidence : {}
      const rawHypotheses = asArray(safeResult.hypotheses).filter((item) => item && typeof item === 'object')
      const hypotheses = rawHypotheses
        .map((item, index) => ({ item, index }))
        .sort((left, right) => deepUrgencyInfo(left.item.urgency).rank - deepUrgencyInfo(right.item.urgency).rank || left.index - right.index)
        .map((entry, index) => Object.assign({}, entry.item, {
          __key: entry.item.id ? String(entry.item.id) : 'idx-' + entry.index,
          __hid: 'H' + (index + 1),
        }))
      const citations = asArray(safeResult.citations).filter((item) => item && typeof item === 'object')
      const citationById = new Map()
      const byId = new Map()
      const evidenceIndexById = new Map()
      const ensure = (eventId) => {
        let item = byId.get(eventId)
        if (!item) {
          item = { id: eventId, kind: '', date: '', label: '', quotes: [], citations: [], relations: [], advicePaths: [], cited: false }
          byId.set(eventId, item)
        }
        return item
      }
      const absorb = (item, meta) => {
        if (!item || !meta || typeof meta !== 'object') return
        if (meta.kind === 'record' || meta.kind === 'memory') item.kind = meta.kind
        if (meta.date && !item.date) item.date = String(meta.date)
        if (meta.label && !item.label) item.label = String(meta.label)
        if (meta.quote) {
          const quote = String(meta.quote)
          if (quote && item.quotes.indexOf(quote) === -1) item.quotes.push(quote)
        }
      }
      citations.forEach((citation, index) => {
        const eventId = String(citation.eventId || citation.id || '')
        if (!eventId) return
        const item = ensure(eventId)
        absorb(item, citation)
        item.cited = true
        item.citations.push(citation)
        if (citation.id) citationById.set(String(citation.id), citation)
        if (!evidenceIndexById.has(eventId)) evidenceIndexById.set(eventId, index + 1)
      })
      const hypEvidenceByKey = {}
      hypotheses.forEach((hypothesis) => {
        const list = []
        const addRefs = (refs, relation) => {
          asArray(refs).forEach((ref) => {
            if (!ref || typeof ref !== 'object') return
            const eventId = String(ref.eventId || ref.id || '')
            if (!eventId) return
            const item = ensure(eventId)
            absorb(item, ref)
            item.cited = true
            if (!item.relations.some((rel) => rel.conclusionId === 'hyp:' + hypothesis.__key && rel.relation === relation)) {
              item.relations.push({ conclusionId: 'hyp:' + hypothesis.__key, relation, hypKey: hypothesis.__key, hid: hypothesis.__hid, title: hypothesis.label || '风险假设' })
            }
            if (!list.some((entry) => entry.eventId === eventId && entry.relation === relation)) {
              list.push({ eventId, relation, quote: ref.quote ? String(ref.quote) : '', date: ref.date ? String(ref.date) : '', label: ref.label ? String(ref.label) : '', kind: ref.kind ? String(ref.kind) : '' })
            }
          })
        }
        addRefs(hypothesis.supporting, 'support')
        addRefs(hypothesis.contradicting, 'contradict')
        hypEvidenceByKey[hypothesis.__key] = list
      })
      const adviceEvidence = safeResult.adviceEvidence && typeof safeResult.adviceEvidence === 'object' ? safeResult.adviceEvidence : {}
      const resolveEvidenceId = (ref) => {
        if (ref && typeof ref === 'object') {
          const candidate = String(ref.eventId || ref.id || '')
          if (byId.has(candidate)) return candidate
          if (citationById.has(candidate)) return String(citationById.get(candidate).eventId || '')
          return ''
        }
        const key = String(ref === undefined || ref === null ? '' : ref)
        if (!key) return ''
        if (citationById.has(key)) return String(citationById.get(key).eventId || '')
        if (byId.has(key)) return key
        return ''
      }
      const adviceNodeMap = new Map()
      const adviceEvidenceByKey = {}
      Object.keys(adviceEvidence).forEach((rawPath) => {
        const info = deepAdvicePathInfo(safeResult.advice, rawPath)
        const nodeKey = info.key || String(rawPath)
        const evidenceIds = []
        asArray(adviceEvidence[rawPath]).forEach((ref) => {
          const eventId = resolveEvidenceId(ref)
          if (!eventId) return
          if (evidenceIds.indexOf(eventId) === -1) evidenceIds.push(eventId)
          const item = ensure(eventId)
          item.cited = true
          if (!item.advicePaths.some((entry) => entry.path === rawPath)) {
            item.advicePaths.push({ path: rawPath, key: nodeKey, conclusionId: 'adv:' + nodeKey, title: info.title, detail: info.detail })
          }
        })
        if (evidenceIds.length === 0) return
        let node = adviceNodeMap.get(nodeKey)
        if (!node) {
          node = { id: 'adv:' + nodeKey, key: nodeKey, path: rawPath, kind: info.kind, index: info.index, title: info.title, detail: info.detail, evidenceIds: [] }
          adviceNodeMap.set(nodeKey, node)
        }
        evidenceIds.forEach((eventId) => { if (node.evidenceIds.indexOf(eventId) === -1) node.evidenceIds.push(eventId) })
        const existing = adviceEvidenceByKey[nodeKey]
        if (!existing) adviceEvidenceByKey[nodeKey] = evidenceIds.slice()
        else evidenceIds.forEach((eventId) => { if (existing.indexOf(eventId) === -1) existing.push(eventId) })
      })
      const kindOrder = { risks: 0, systems: 1, trend: 2, diet: 3, fitness: 4, monitoring: 5 }
      const adviceNodesAll = Array.from(adviceNodeMap.values()).sort((left, right) => {
        const leftOrder = kindOrder[left.kind] === undefined ? 9 : kindOrder[left.kind]
        const rightOrder = kindOrder[right.kind] === undefined ? 9 : kindOrder[right.kind]
        return leftOrder - rightOrder || left.index - right.index || String(left.key).localeCompare(String(right.key))
      })
      const sources = asArray(safeEvidence.sources).filter((item) => item && typeof item === 'object')
      const sourcesById = new Map()
      sources.forEach((source) => {
        const id = String(source.id || source.eventId || '')
        if (!id) return
        const item = ensure(id)
        absorb(item, source)
        sourcesById.set(id, source)
      })
      const timelineEntries = []
      const seenTimeline = new Set()
      const pushTimeline = (entry) => {
        const id = String(entry && entry.id ? entry.id : '')
        if (!id || !entry.date || seenTimeline.has(id)) return
        seenTimeline.add(id)
        timelineEntries.push({ id, kind: entry.kind === 'memory' ? 'memory' : 'record', date: String(entry.date), label: entry.label ? String(entry.label) : '' })
      }
      sources.forEach((source) => pushTimeline({ id: source.id || source.eventId, kind: source.kind, date: source.date, label: source.label || source.title }))
      let timelineDerived = false
      if (timelineEntries.length === 0) {
        timelineDerived = true
        byId.forEach((item) => {
          if (item.cited && item.date) pushTimeline({ id: item.id, kind: item.kind, date: item.date, label: item.label || deepShortText(item.quotes[0], 28) })
        })
      }
      timelineEntries.sort((left, right) => String(left.date).localeCompare(String(right.date)))
      return {
        result: safeResult, evidence: safeEvidence, hypotheses, hypEvidenceByKey, citations, citationById, byId, evidenceIndexById,
        adviceEvidenceByKey, adviceNodesAll, timelineEntries, timelineDerived, sourcesById, sourcesKnown: sources.length > 0,
      }
    }

    function deepAdviceEvidenceIds(ctx, kind, index) {
      const key = String(kind) + '.' + String(index)
      const list = ctx && ctx.adviceEvidenceByKey ? ctx.adviceEvidenceByKey[key] : null
      return Array.isArray(list) ? list : []
    }

    function deepTraceActivity(trace) {
      const entries = asArray(trace)
      const rows = []
      let lastStepEntry = null
      let stepCount = 0
      let toolIndex = 0
      let snapshotRow = null
      entries.forEach((entry, entryIndex) => {
        if (!entry || typeof entry !== 'object') return
        if (entry.type === 'snapshot') {
          snapshotRow = { label: '准备证据快照', resultSummary: entry.summary ? String(entry.summary) : '', durationMs: Number(entry.durationMs) }
          return
        }
        if (entry.type !== 'step') return
        stepCount += 1
        lastStepEntry = entry
        const stepNo = Number(entry.step) > 0 ? Number(entry.step) : stepCount
        asArray(entry.tools).forEach((tool) => {
          if (!tool || typeof tool !== 'object') return
          toolIndex += 1
          const durationMs = Number(tool.durationMs)
          rows.push({
            key: 'tool-' + entryIndex + '-' + toolIndex, stepNo,
            label: tool.label ? String(tool.label) : tool.name ? String(tool.name) : '只读检索',
            resultSummary: tool.resultSummary ? String(tool.resultSummary) : '',
            argsSummary: tool.argsSummary ? String(tool.argsSummary) : '',
            durationMs: Number.isFinite(durationMs) ? durationMs : undefined,
            // A tool entry is appended before it finishes; the persisted trace
            // only gains durationMs/resultSummary once the call settles.
            status: tool.status === 'error' ? 'error' : tool.status === 'running' || !Number.isFinite(durationMs) ? 'running' : 'ok',
          })
        })
      })
      const lastTools = lastStepEntry ? asArray(lastStepEntry.tools).length : 0
      return {
        rows, snapshotRow, stepCount, lastStepNo: lastStepEntry && Number(lastStepEntry.step) > 0 ? Number(lastStepEntry.step) : stepCount,
        lastStepHasTools: lastTools > 0,
      }
    }

    // ---------------------------------------------------------- running view
    function DeepRunningView(props) {
      const view = props.view && typeof props.view === 'object' ? props.view : {}
      const personName = props.personName || '当前成员'
      const progress = view.progress && typeof view.progress === 'object' ? view.progress : {}
      const budget = view.budget && typeof view.budget === 'object' ? view.budget : {}
      const evidence = view.evidence && typeof view.evidence === 'object' ? view.evidence : {}
      const trace = asArray(view.trace)
      const [confirming, setConfirming] = useState(false)
      const [stopping, setStopping] = useState(false)
      const timerRef = useRef(null)
      const aliveRef = useRef(true)
      const now = useDeepNow(Boolean(view.id))

      useEffect(() => {
        aliveRef.current = true
        return () => {
          aliveRef.current = false
          if (timerRef.current) clearTimeout(timerRef.current)
        }
      }, [])

      const limitMs = deepFirstPositive([budget.timeLimitMs, progress.timeLimitMs], 1800000)
      const softWarnMs = deepFirstPositive([budget.softWarnMs, progress.softWarnMs], 1500000)
      const maxSteps = deepFirstPositive([budget.maxSteps, progress.maxSteps], 30)
      const maxToolCalls = deepFirstPositive([budget.maxToolCalls, progress.maxToolCalls], 80)
      const steps = Math.max(0, Number(progress.steps) || 0)
      const toolCalls = Math.max(0, Number(progress.toolCalls) || 0)
      const startedMs = deepParseTime(view.startedAt) || deepParseTime(view.createdAt)
      const derivedElapsed = startedMs > 0 ? Math.max(0, now - startedMs) : 0
      const reportedElapsed = Number(progress.elapsedMs)
      const elapsedMs = Math.max(Number.isFinite(reportedElapsed) && reportedElapsed > 0 ? reportedElapsed : 0, derivedElapsed)
      const limitSec = Math.round(limitMs / 1000)
      const elapsedSec = Math.floor(elapsedMs / 1000)
      const softSec = Math.round(softWarnMs / 1000)
      const nearLimit = elapsedMs >= softWarnMs
      const ratio = deepClamp(elapsedMs / limitMs, 0, 1)
      const ringRadius = 22
      const ringCircumference = 2 * Math.PI * ringRadius
      const ringColor = nearLimit ? C.warn : C.brand
      const reduced = deepReducedMotion()
      const activity = deepTraceActivity(trace)
      const rows = activity.rows.slice(-8)
      const hiddenRows = Math.max(0, activity.rows.length - rows.length)
      const recordCount = Number.isFinite(Number(evidence.recordCount)) ? Number(evidence.recordCount) : null
      const eventCount = Number.isFinite(Number(evidence.eventCount)) ? Number(evidence.eventCount) : null
      const snapshotSummary = [
        recordCount !== null ? recordCount + ' 条记录' : '',
        eventCount !== null ? eventCount + ' 条长期记忆' : '',
      ].filter(Boolean).join(' · ')
      const activeStepNo = Math.min(maxSteps, Math.max(1, activity.lastStepHasTools ? activity.lastStepNo + 1 : (activity.lastStepNo || steps || 1)))
      const activeLabel = activity.stepCount === 0 && steps === 0 ? '等待模型返回…' : '正在分析第 ' + activeStepNo + ' 步…'
      const stages = [
        { key: 'snapshot', label: '证据快照', state: 'done' },
        { key: 'agent', label: 'Agent 只读检索与分析', state: 'active' },
        { key: 'save', label: '校验并保存', state: 'pending' },
      ]

      const handleStop = async () => {
        if (stopping || typeof props.onCancel !== 'function') return
        if (!confirming) {
          setConfirming(true)
          if (timerRef.current) clearTimeout(timerRef.current)
          timerRef.current = setTimeout(() => { if (aliveRef.current) setConfirming(false) }, 3000)
          return
        }
        if (timerRef.current) clearTimeout(timerRef.current)
        setConfirming(false)
        setStopping(true)
        try {
          await props.onCancel(view.id)
        } catch {}
        if (aliveRef.current) setStopping(false)
      }

      const feedRow = (row) => {
        const failed = row.status === 'error'
        const running = row.status === 'running'
        const color = failed ? C.err : running ? C.brand : C.ok
        const rightText = running
          ? '进行中…'
          : [row.resultSummary, deepFormatToolDuration(row.durationMs)].filter(Boolean).join(' · ')
        return h('div', { key: row.key, style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '8px 11px', borderBottom: '1px solid ' + C.border, fontSize: 12, minWidth: 0 } },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flex: 1 } },
            h('span', { 'aria-hidden': true, style: { width: 18, height: 18, borderRadius: '50%', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, background: deepWithAlpha(color, 12), color } }, running ? h(DeepSpinner, { size: 11, color }) : h(DeepIcon, { name: failed ? 'alert' : 'check', size: 11 })),
            h('span', { title: row.label, style: { fontWeight: 500, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, row.label)),
          h('span', { style: { color: failed ? C.err : running ? C.brand : C.sub, fontSize: 11, flexShrink: 0, maxWidth: '52%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }, title: rightText || undefined }, rightText || (failed ? '失败' : '')))
      }

      return h('div', null,
        h('div', { style: DS.head },
          h('div', { style: DS.headText },
            h('h2', { style: DS.title }, '深度分析', h(DeepAgentBadge), h(DeepLiveDot)),
            h('div', { style: DS.meta },
              deepMetaParts([
                personName,
                '目标：' + deepTargetLabel(view),
                deepModelText(view.model) ? '模型 ' + deepModelText(view.model) : null,
                evidence.hash ? h(React.Fragment, null, '快照 ', h('span', { style: DS.mono }, deepShortHash(evidence.hash, 8))) : null,
              ]))),
          h('div', { style: DS.actions },
            h(Button, { small: true, onClick: props.onOpenHistory, 'data-deep-history-trigger': '1' }, h(DeepIcon, { name: 'history', size: 12 }), '历史分析 (' + (props.historyCount || 0) + ')'),
            h(Button, {
              small: true, disabled: stopping, onClick: () => { void handleStop() },
              'aria-label': confirming ? '确认停止深度分析' : '停止分析',
              title: confirming ? '再次点击确认停止；本次分析不会保存结论' : '停止本次分析，不会保存半成品结论',
              style: confirming ? { color: C.warn, borderColor: C.warn, background: deepWithAlpha(C.warn, 9) } : {},
            }, stopping ? h(DeepSpinner, { size: 11, color: C.warn }) : h(DeepIcon, { name: confirming ? 'alert' : 'stop', size: 12 }), stopping ? '正在停止…' : confirming ? '确认停止分析？' : '停止分析'))),
        h('div', { style: Object.assign({}, DS.card, { padding: '18px 18px 16px' }), role: 'region', 'aria-label': '深度分析运行进度' },
          h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap', marginBottom: 14 } },
            h('div', { style: { display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 15, fontWeight: 650 } }, h(DeepLiveDot), '正在只读分析中…'),
            h('div', { style: DS.wrap },
              h(Chip, { tone: 'idle' }, '只读模式'),
              h(Chip, { tone: 'brand' }, '独立会话'))),
          h('div', {
            role: 'group',
            'aria-label': '分析阶段：证据快照已完成；Agent 只读检索与分析进行中；校验并保存等待中',
            style: { display: 'flex', alignItems: 'center', gap: 0, margin: '2px 0 14px', overflowX: 'auto', paddingBottom: 3, minWidth: 0 },
          },
            stages.map((stage, index) => h(React.Fragment, { key: stage.key },
              h('div', { style: { display: 'flex', alignItems: 'center', gap: 7, flexShrink: 0, fontSize: 12, color: stage.state === 'pending' ? C.sub : C.text, fontWeight: stage.state === 'active' ? 600 : 400, whiteSpace: 'nowrap' } },
                h('span', {
                  'aria-hidden': true,
                  style: {
                    width: 20, height: 20, borderRadius: '50%', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, fontSize: 10, fontWeight: 650, boxSizing: 'border-box',
                    border: '1.5px solid ' + (stage.state === 'done' ? deepWithAlpha(C.ok, 40) : stage.state === 'active' ? C.brand : C.border2),
                    background: stage.state === 'done' ? deepWithAlpha(C.ok, 12) : stage.state === 'active' ? deepWithAlpha(C.brand, 9) : C.layer,
                    color: stage.state === 'done' ? C.ok : stage.state === 'active' ? C.brand : C.sub,
                  },
                }, stage.state === 'done' ? h(DeepIcon, { name: 'check', size: 11 }) : stage.state === 'active' ? h(DeepLiveDot) : String(index + 1)),
                stage.label),
              index < stages.length - 1 ? h('span', { 'aria-hidden': true, style: { flex: 1, minWidth: 12, height: 1, margin: '0 9px', background: stage.state === 'done' ? deepWithAlpha(C.ok, 45) : C.border2 } }) : null))),
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 18, flexWrap: 'wrap', padding: '12px 0 6px', borderTop: '1px solid ' + C.border } },
            h('div', { style: { display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0 } },
              h('div', { style: { position: 'relative', width: 58, height: 58, flexShrink: 0 }, role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': limitSec, 'aria-valuenow': Math.min(elapsedSec, limitSec), 'aria-label': '已用时间 ' + deepFormatWait(elapsedSec) + '，上限 ' + deepFormatWait(limitSec) },
                h('svg', { viewBox: '0 0 58 58', width: 58, height: 58, 'aria-hidden': 'true', style: { display: 'block', transform: 'rotate(-90deg)' } },
                  h('circle', { cx: 29, cy: 29, r: ringRadius, fill: 'none', stroke: C.layer2, strokeWidth: 5 }),
                  h('circle', { cx: 29, cy: 29, r: ringRadius, fill: 'none', stroke: ringColor, strokeWidth: 5, strokeLinecap: 'round', strokeDasharray: ringCircumference.toFixed(2), strokeDashoffset: (ringCircumference * (1 - ratio)).toFixed(2), style: { transition: reduced ? 'none' : 'stroke-dashoffset 0.4s ease' } })),
                h('div', { style: { position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', fontSize: 12, fontWeight: 650, lineHeight: 1.15, fontVariantNumeric: 'tabular-nums' } },
                  deepFormatClock(elapsedSec),
                  h('small', { style: { fontSize: 8.5, color: C.sub, fontWeight: 400 } }, '/ ' + deepFormatClock(limitSec)))),
              h('div', { style: { display: 'flex', flexDirection: 'column', gap: 1 } },
                h('span', { style: { fontSize: 10.5, color: C.sub } }, '已用时间'),
                h('span', { style: { fontSize: 14, fontWeight: 650, fontVariantNumeric: 'tabular-nums' } }, deepFormatWait(elapsedSec) + ' ', h('small', { style: { fontSize: 11, fontWeight: 400, color: C.sub } }, '/ 上限 ' + deepFormatWait(limitSec))))),
            h('div', { style: { display: 'flex', flexDirection: 'column', gap: 1 } },
              h('span', { style: { fontSize: 10.5, color: C.sub } }, '模型步数'),
              h('span', { style: { fontSize: 14, fontWeight: 650, fontVariantNumeric: 'tabular-nums' } }, steps + ' ', h('small', { style: { fontSize: 11, fontWeight: 400, color: C.sub } }, '/ ' + maxSteps + ' 步'))),
            h('div', { style: { display: 'flex', flexDirection: 'column', gap: 1 } },
              h('span', { style: { fontSize: 10.5, color: C.sub } }, '只读检索'),
              h('span', { style: { fontSize: 14, fontWeight: 650, fontVariantNumeric: 'tabular-nums' } }, toolCalls + ' ', h('small', { style: { fontSize: 11, fontWeight: 400, color: C.sub } }, '/ ' + maxToolCalls + ' 次'))),
            snapshotSummary ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 1 } },
              h('span', { style: { fontSize: 10.5, color: C.sub } }, '证据快照'),
              h('span', { style: { fontSize: 14, fontWeight: 650 } }, snapshotSummary)) : null,
            h('div', { style: { marginLeft: 'auto', fontSize: 11, color: nearLimit ? C.warn : C.sub, textAlign: 'right', lineHeight: 1.5 } },
              nearLimit ? '接近时间上限，正在等待收尾…' : deepFormatWait(softSec) + '后提示接近上限',
              h('br'),
              deepFormatWait(limitSec) + '自动停止 · 低优先级后台运行')),
          h('div', { role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': limitSec, 'aria-valuenow': Math.min(elapsedSec, limitSec), 'aria-label': '已用时间占时间上限', style: { height: 5, borderRadius: 999, background: C.layer2, overflow: 'hidden', margin: '8px 0 14px' } },
            h('span', { 'aria-hidden': true, className: 'hm-deep-anim', style: { display: 'block', height: '100%', width: (ratio * 100).toFixed(1) + '%', borderRadius: 999, background: ringColor, transition: reduced ? 'none' : 'width 0.4s ease' } })),
          h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', fontSize: 11, color: C.sub, marginBottom: 6 } },
            h('span', { style: { fontWeight: 600 } }, '实时检索活动'),
            h('span', null, '后台低优先级运行 · 可切换到其他页面，完成后结果会保留')),
          h('div', { role: 'log', 'aria-live': 'off', 'aria-label': '实时检索活动', style: { border: '1px solid ' + C.border, borderRadius: 10, overflow: 'hidden', background: C.layer } },
            hiddenRows > 0 ? h('div', { style: { padding: '6px 11px', fontSize: 10.5, color: C.sub, borderBottom: '1px solid ' + C.border, background: C.layer2 } }, '仅显示最近 8 条活动（共 ' + activity.rows.length + ' 条）') : null,
            rows.length === 0 && activity.snapshotRow ? h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '8px 11px', borderBottom: '1px solid ' + C.border, fontSize: 12 } },
              h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 } },
                h('span', { 'aria-hidden': true, style: { width: 18, height: 18, borderRadius: '50%', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, background: deepWithAlpha(C.ok, 12), color: C.ok } }, h(DeepIcon, { name: 'check', size: 11 })),
                h('span', { style: { fontWeight: 500 } }, activity.snapshotRow.label)),
              h('span', { style: { color: C.sub, fontSize: 11, flexShrink: 0, textAlign: 'right' } }, [activity.snapshotRow.resultSummary, snapshotSummary].filter(Boolean).join(' · '))) : null,
            rows.map(feedRow),
            h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '8px 11px', fontSize: 12 } },
              h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 } },
                h('span', { 'aria-hidden': true, style: { width: 18, height: 18, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 } }, h(DeepSpinner, { size: 12, color: ringColor })),
                h('span', { style: { fontWeight: 500, color: nearLimit ? C.warn : C.text } }, activeLabel)),
              h('span', { style: { color: C.sub, fontSize: 11, flexShrink: 0 } }, nearLimit ? '等待收尾…' : '进行中…'))),
          h('div', { style: { display: 'flex', alignItems: 'flex-start', gap: 7, color: C.sub, fontSize: 11.5, lineHeight: 1.6, marginTop: 12 } },
            h('span', { 'aria-hidden': true, style: { color: C.ok, flexShrink: 0, marginTop: 2 } }, h(DeepIcon, { name: 'shield', size: 14 })),
            h('span', null, '只读分析中，不会修改你的健康记录、建议或假设。急症规则提示始终独立生效；如有持续或加重的不适，请不要等待分析结果，直接就医。后台会让位于正在进行的对话，并在步骤间短暂停顿，不会阻塞你继续工作。'))))
    }

    // ---------------------------------------------------------- summary card
    function DeepSummaryCard(props) {
      const view = props && props.view && typeof props.view === 'object' ? props.view : {}
      const result = props && props.result && typeof props.result === 'object' ? props.result : {}
      const advice = result.advice && typeof result.advice === 'object' ? result.advice : {}
      const evidence = view.evidence && typeof view.evidence === 'object' ? view.evidence : {}
      const hypotheses = asArray(result.hypotheses).filter((item) => item && typeof item === 'object')
      const systems = asArray(advice.systems).filter((item) => item && typeof item === 'object')
      const citations = asArray(result.citations).filter((item) => item && typeof item === 'object')
      const validation = view.validation && typeof view.validation === 'object' ? view.validation : null
      const level = result.overallRiskLevel || advice.overallRiskLevel || view.overallRiskLevel || ''
      const focusCount = systems.filter((system) => system.status === '关注').length
      const discussCount = hypotheses.filter((hypothesis) => ['emergency', 'urgent', 'see-doctor'].indexOf(hypothesis.urgency) >= 0).length
      const counts = {}
      for (const group of DEEP_URGENCY) counts[group.key] = 0
      hypotheses.forEach((hypothesis) => { counts[deepUrgencyInfo(hypothesis.urgency).key] += 1 })
      const levelColor = deepLevelColor(level)
      const summaryText = result.summary || advice.summary || '本次结果没有提供摘要。'
      const finishedStamp = formatStamp(view.finishedAt || view.createdAt)
      const durationText = deepFormatDuration(deepViewDurationMs(view))
      const recordCount = Number.isFinite(Number(evidence.recordCount)) ? Number(evidence.recordCount) : null
      const eventCount = Number.isFinite(Number(evidence.eventCount)) ? Number(evidence.eventCount) : null
      const targetDate = evidence.targetDate ? String(evidence.targetDate) : ''
      const overlap = view.overlap && typeof view.overlap === 'object' ? view.overlap : null
      let coverage = null
      if (overlap) {
        const quickCount = Array.isArray(overlap.quickEvidenceIds)
          ? overlap.quickEvidenceIds.length
          : Number.isFinite(Number(overlap.quickCitedCount)) ? Number(overlap.quickCitedCount) : 0
        const citedCount = Number.isFinite(Number(overlap.citedEvidenceCount)) ? Number(overlap.citedEvidenceCount) : citations.length
        const newCount = Number.isFinite(Number(overlap.newEvidenceCount)) ? Number(overlap.newEvidenceCount) : 0
        coverage = { quickCount, citedCount, newCount }
      }
      const facts = []
      if (coverage) {
        facts.push({
          key: 'coverage', label: '证据覆盖',
          node: h('span', { style: DS.wrap },
            h(Chip, { tone: 'idle' }, '快速结果 ' + coverage.quickCount + ' 条'),
            h('span', { 'aria-hidden': true, style: { color: C.idle } }, '→'),
            h(Chip, { tone: 'brand' }, '本次 ' + coverage.citedCount + ' 条'),
            h('span', { style: DS.tiny }, '新增 ' + coverage.newCount + ' 条来源')),
        })
      } else if (citations.length > 0) {
        facts.push({ key: 'coverage', label: '引用证据', node: h(Chip, { tone: 'brand' }, '本次引用 ' + citations.length + ' 条') })
      }
      if (recordCount !== null || eventCount !== null) {
        facts.push({
          key: 'snapshot', label: '本次快照',
          node: h('span', { style: { fontSize: 12, fontWeight: 600 } },
            [recordCount !== null ? recordCount + ' 条记录' : '', eventCount !== null ? eventCount + ' 条长期记忆' : ''].filter(Boolean).join(' · ') + (targetDate ? ' · 截止 ' + targetDate : '')),
        })
      }
      if (validation && validation.checked) {
        const checkedCount = Number.isFinite(Number(validation.citations)) ? Number(validation.citations) : citations.length
        const warnings = asArray(validation.warnings).filter(Boolean)
        facts.push({
          key: 'validation', label: '引用校验',
          node: h('span', { style: DS.wrap },
            h('span', { style: { fontSize: 12, fontWeight: 600 } }, '已校验 ' + checkedCount + ' 条引用'),
            warnings.length > 0 ? h(Chip, { tone: 'warn' }, warnings.length + ' 条提示') : null),
        })
      }
      return h('div', {
        role: 'region', 'aria-label': '结论摘要',
        style: Object.assign({}, DS.card, {
          padding: '18px 18px 16px', borderColor: deepWithAlpha(C.brand, 22),
          background: 'radial-gradient(120% 160% at 100% 0%, ' + deepWithAlpha(C.brand, 7) + ' 0%, transparent 46%), linear-gradient(180deg, color-mix(in srgb, ' + C.brand + ' 4%, ' + C.layer + '), ' + C.layer + ' 56%)',
        }),
      },
        h('div', { style: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' } },
          h('div', { style: DS.wrap },
            level ? h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: 5, padding: '3px 10px', borderRadius: 999, fontSize: 12, fontWeight: 650, background: deepWithAlpha(levelColor, 13), color: levelColor } }, '总体风险：' + levelText(level)) : null,
            h(Chip, { tone: 'idle' }, '关注系统 ' + focusCount + ' 个'),
            h(Chip, { tone: 'brand' }, '建议与医生讨论 ' + discussCount + ' 个方向'),
            h('span', { style: DS.tiny }, '共 ' + hypotheses.length + ' 个方向')),
          h('span', { style: DS.tiny }, [finishedStamp ? '完成于 ' + finishedStamp : '', durationText ? '用时 ' + durationText : ''].filter(Boolean).join(' · '))),
        h('div', { style: { fontSize: 13.5, lineHeight: 1.7, margin: '10px 0 12px', whiteSpace: 'pre-wrap', wordBreak: 'break-word', color: C.text } }, summaryText),
        facts.length > 0 ? h('div', { style: { display: 'flex', gap: '10px 22px', flexWrap: 'wrap', padding: '10px 0 12px', borderTop: '1px solid color-mix(in srgb, ' + C.brand + ' 10%, ' + C.border + ')' } },
          facts.map((fact) => h('div', { key: fact.key, style: { display: 'flex', flexDirection: 'column', gap: 1, minWidth: 0 } },
            h('span', { style: { fontSize: 10.5, color: C.sub } }, fact.label),
            h('div', { style: { fontSize: 13, fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', minWidth: 0 } }, fact.node)))) : null,
        h('div', { style: { display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', fontSize: 10.5, color: C.sub, marginBottom: 5 } },
          h('span', null, '风险分层（按本次复核的假设紧急度）'),
          h('span', null, '各假设施加的线索已并入「健康线索」主列表')),
        h('div', {
          role: 'img',
          'aria-label': '风险分层：' + DEEP_URGENCY.map((group) => group.label + ' ' + counts[group.key]).join('，'),
          style: { display: 'flex', height: 8, borderRadius: 999, overflow: 'hidden', gap: 2, background: C.layer2 },
        },
          DEEP_URGENCY.map((group) => h('div', {
            key: group.key, title: group.label + ' ' + counts[group.key],
            style: {
              flexGrow: counts[group.key] > 0 ? counts[group.key] : 0.55, flexBasis: 0,
              minWidth: counts[group.key] > 0 ? 6 : 12, borderRadius: 999,
              background: counts[group.key] > 0 ? group.color : C.border2, opacity: counts[group.key] > 0 ? 1 : 0.5,
            },
          }))),
        h('div', { style: { display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 7, alignItems: 'center', fontSize: 11, color: C.sub } },
          DEEP_URGENCY.map((group) => h('span', { key: group.key, style: { display: 'inline-flex', alignItems: 'center', gap: 4 } },
            h('span', { 'aria-hidden': true, style: { width: 6, height: 6, borderRadius: '50%', background: group.color, flexShrink: 0 } }),
            group.label + ' ' + counts[group.key]))),
        h(DeepSafetyNote))
    }

    // --------------------------------------------------------- timeline strip
    function DeepTimelineStrip(props) {
      const ctx = props && props.ctx ? props.ctx : null
      const [citedOnly, setCitedOnly] = useState(false)
      if (!ctx) return null
      const allEntries = asArray(ctx.timelineEntries)
        .map((entry) => Object.assign({}, entry, {
          time: deepParseTime(String(entry.date || '').slice(0, 10) + 'T00:00:00'),
          cited: Boolean(ctx.byId.get(entry.id) && ctx.byId.get(entry.id).cited),
        }))
        .filter((entry) => Number.isFinite(entry.time) && entry.time > 0)
        .sort((left, right) => left.time - right.time)
      const evidence = ctx.evidence || {}
      const targetDate = evidence.targetDate ? String(evidence.targetDate).slice(0, 10) : ''
      const sorted = allEntries.slice()
      if (sorted.length === 0) {
        return h('div', { style: Object.assign({}, DS.card, { marginBottom: 0 }) },
          h('div', { style: DS.headRow }, h('div', { style: DS.cardTitle }, h(DeepIcon, { name: 'timeline', size: 15, style: { color: C.brand } }), '证据时间线')),
          h('div', { style: DS.tiny }, '本次结果没有可用于时间线的证据日期。'))
      }
      let refTime = targetDate ? deepParseTime(targetDate + 'T00:00:00') : 0
      if (!refTime) refTime = sorted[sorted.length - 1].time
      const boundary = new Date(refTime)
      boundary.setMonth(boundary.getMonth() - 6)
      const cutoff = boundary.getTime()
      let windowLabel = '近 6 个月'
      let windowed = sorted.filter((entry) => entry.time >= cutoff && entry.time <= refTime + 86400000 - 1)
      if (windowed.length < 3) {
        windowed = sorted.slice(-12)
        windowLabel = '最近节点'
      }
      if (windowed.length > 20) windowed = windowed.slice(-20)
      const capped = windowed
      const minT = capped[0].time
      const maxT = capped[capped.length - 1].time
      const span = maxT - minT
      const points = capped.map((entry, index) => ({
        ...entry,
        left: span > 0 ? 10 + ((entry.time - minT) / span) * 80 : capped.length > 1 ? 10 + (index / (capped.length - 1)) * 80 : 50,
      }))
      const sameTime = new Map()
      points.forEach((point) => {
        const list = sameTime.get(point.time) || []
        list.push(point)
        sameTime.set(point.time, list)
      })
      if (span > 0) {
        sameTime.forEach((list) => {
          if (list.length < 2) return
          const base = list[0].left
          const step = 5
          list.forEach((point, index) => { point.left = deepClamp(base + (index - (list.length - 1) / 2) * step, 5, 95) })
        })
      }
      const visiblePoints = citedOnly ? points.filter((point) => point.cited) : points
      const hasUncited = points.some((point) => !point.cited)
      const minYear = new Date(minT).getFullYear()
      const maxYear = new Date(maxT).getFullYear()
      const monthLabelOf = (date) => (minYear !== maxYear ? String(date.getFullYear()).slice(2) + '年' : '') + (date.getMonth() + 1) + ' 月'
      const tickTimes = [minT]
      if (span > 0) {
        const cursor = new Date(minT)
        cursor.setDate(1)
        cursor.setHours(0, 0, 0, 0)
        cursor.setMonth(cursor.getMonth() + 1)
        while (cursor.getTime() < maxT - 2 * 86400000 && tickTimes.length < 14) {
          tickTimes.push(cursor.getTime())
          cursor.setMonth(cursor.getMonth() + 1)
        }
        if (tickTimes.length < 2 && maxT - minT > 3 * 86400000) tickTimes.push(maxT)
      }
      let tickSample = tickTimes
      if (tickSample.length > 7) {
        const step = Math.ceil(tickSample.length / 6)
        const sampled = tickSample.filter((_time, index) => index % step === 0)
        if (sampled[sampled.length - 1] !== tickSample[tickSample.length - 1]) sampled.push(tickSample[tickSample.length - 1])
        tickSample = sampled
      }
      const tickByLabel = new Map()
      tickSample.forEach((time) => {
        const label = monthLabelOf(new Date(time))
        if (!tickByLabel.has(label)) tickByLabel.set(label, time)
      })
      let ticks = Array.from(tickByLabel.entries()).map(([label, time], index) => ({
        key: 'tick-' + index,
        left: span > 0 ? 10 + ((time - minT) / span) * 80 : 50,
        label,
      }))
      if (ticks.length === 1) ticks = [Object.assign({}, ticks[0], { left: 50 })]
      return h('div', { style: Object.assign({}, DS.card, { marginBottom: 0 }) },
        h('div', { style: DS.headRow },
          h('div', { style: DS.cardTitle },
            h(DeepIcon, { name: 'timeline', size: 15, style: { color: C.brand } }),
            '证据时间线',
            h('span', { style: DS.cardSub }, windowLabel + ' · 共 ' + visiblePoints.length + ' 个节点' + (ctx.timelineDerived ? ' · 仅包含被引用证据' : ''))),
          hasUncited ? h('label', { style: { display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11, color: C.sub, cursor: 'pointer', userSelect: 'none' } },
            h('input', { type: 'checkbox', checked: citedOnly, onChange: (event) => setCitedOnly(event.target.checked === true), style: { accentColor: C.brand, margin: 0 } }),
            '仅看引用证据') : (ctx.timelineDerived ? null : h('span', { style: DS.tiny }, '所示均被引用'))),
        visiblePoints.length === 0
          ? h('div', { style: { padding: '18px 4px', color: C.sub, fontSize: 12 } }, '当前没有被本次结论引用的证据节点。')
          : h('div', { style: { overflowX: 'auto', paddingBottom: 2 } },
            h('div', { role: 'group', 'aria-label': '证据时间线节点，按日期排列', style: { position: 'relative', height: 114, minWidth: Math.max(480, points.length * 104), margin: '2px 0 0' } },
              ticks.map((tick) => h('span', { key: tick.key, 'aria-hidden': true, style: { position: 'absolute', left: tick.left.toFixed(2) + '%', top: 0, transform: 'translateX(-50%)', fontSize: 10, color: C.sub, whiteSpace: 'nowrap' } }, tick.label)),
              h('div', { 'aria-hidden': true, style: { position: 'absolute', left: 0, right: 0, top: 54, height: 1, background: C.border2 } }),
              visiblePoints.map((point, index) => {
                const isMemory = point.kind === 'memory'
                const selected = props.selectedEvidenceId === point.id
                const color = isMemory ? C.warn : C.brand
                const kindLabel = isMemory ? '长期记忆' : '健康记录'
                const rawLabel = String(point.label || '').replace(/[（(]?\s*\d{4}[-/.]\d{1,2}[-/.]\d{1,2}\s*[）)]?\s*$/, '').replace(/^\s*\d{4}[-/.]\d{1,2}[-/.]\d{1,2}\s*[·:：-]?\s*/, '').trim()
                const shortLabel = deepShortText(rawLabel || point.label || kindLabel, 10)
                const labelColor = selected ? C.text : C.sub
                return h(React.Fragment, { key: point.id },
                  h('button', {
                    type: 'button', className: 'hm-deep-focusable', 'aria-pressed': selected ? 'true' : 'false',
                    'aria-label': point.date + '，' + kindLabel + '，' + (point.label || '未命名') + '，' + (point.cited ? '被本次结论引用' : '未被引用') + (selected ? '，当前选中' : ''),
                    title: point.date + ' · ' + kindLabel + (point.label ? ' · ' + point.label : '') + (point.cited ? ' · 已被引用' : ' · 未引用'),
                    onClick: () => { if (typeof props.onSelectEvidence === 'function') props.onSelectEvidence(point.id) },
                    style: {
                      position: 'absolute', left: point.left.toFixed(2) + '%', top: isMemory ? 49.5 : 48.5, transform: 'translateX(-50%)',
                      width: isMemory ? 9 : 11, height: isMemory ? 9 : 11, padding: 0, margin: 0, boxSizing: 'border-box',
                      borderRadius: isMemory ? '50%' : 3, border: '2px solid ' + C.layer, background: color, cursor: 'pointer',
                      opacity: selected || point.cited ? 1 : 0.45,
                      boxShadow: selected ? '0 0 0 2px ' + C.brand : point.cited ? '0 0 0 3px ' + deepWithAlpha(C.brand, 18) : 'none',
                      zIndex: selected ? 4 : 2,
                    },
                  }),
                  h('span', { 'aria-hidden': true, style: { position: 'absolute', left: point.left.toFixed(2) + '%', top: index % 2 === 0 ? 18 : 68, transform: 'translateX(-50%)', width: 86, textAlign: 'center', fontSize: 10, lineHeight: 1.35, color: labelColor, pointerEvents: 'none', zIndex: 1, opacity: point.cited ? 1 : 0.55 } },
                    h('b', { style: { display: 'block', fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', color: selected ? C.text : 'color-mix(in srgb, ' + C.text + ' 80%, ' + C.sub + ')' } }, shortLabel),
                    deepShortDate(point.date)))
              }))),
        h('div', { style: { display: 'flex', gap: 10, flexWrap: 'wrap', fontSize: 10.5, color: C.sub, marginTop: 4 } },
          h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: 4 } }, h('span', { 'aria-hidden': true, style: { width: 8, height: 8, borderRadius: 2, background: C.brand, display: 'inline-block' } }), '健康记录'),
          h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: 4 } }, h('span', { 'aria-hidden': true, style: { width: 7, height: 7, borderRadius: '50%', background: C.warn, display: 'inline-block' } }), '长期记忆'),
          h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: 4 } }, h('span', { 'aria-hidden': true, style: { width: 10, height: 10, borderRadius: '50%', boxShadow: '0 0 0 2px ' + deepWithAlpha(C.brand, 24), display: 'inline-block' } }), '被本次结论引用'),
          hasUncited ? h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: 4, opacity: 0.7 } }, '淡点 = 未引用') : null))
    }

    // ------------------------------------------------------- system matrix
    function DeepSystemMatrix(props) {
      const ctx = props && props.ctx ? props.ctx : null
      const [selectedKey, setSelectedKey] = useState('')
      if (!ctx) return null
      const advice = ctx.result && ctx.result.advice && typeof ctx.result.advice === 'object' ? ctx.result.advice : {}
      const systems = asArray(advice.systems).filter((item) => item && typeof item === 'object')
      const byKey = {}
      const unknown = []
      const statusRank = { '关注': 3, '正常': 2, '数据不足': 1 }
      systems.forEach((system) => {
        const key = deepSystemKeyFor(system.system)
        if (!key) { unknown.push(system); return }
        const current = byKey[key]
        if (!current || (statusRank[system.status] || 0) > (statusRank[current.status] || 0)) byKey[key] = system
      })
      const covered = Object.keys(byKey).length
      const focusCount = Object.keys(byKey).filter((key) => byKey[key].status === '关注').length
      const selectedItem = selectedKey ? DEEP_SYSTEM_MATRIX.find((item) => item.key === selectedKey) || null : null
      const selectedEntry = selectedKey ? byKey[selectedKey] || null : null
      let detail = null
      if (!selectedItem) {
        detail = h('span', null, '点击任一系统，查看本次分析对该系统的判断与依据；灰色表示本次资料未涉及。')
      } else if (!selectedEntry) {
        detail = h('span', null, h('b', { style: { color: C.text, fontWeight: 600 } }, selectedItem.full), '：本次分析未涉及该系统的判断。')
      } else {
        detail = h('span', null,
          h('b', { style: { color: C.text, fontWeight: 600 } }, selectedItem.full + ' · ' + (selectedEntry.status || '数据不足')),
          selectedEntry.finding ? '　' + String(selectedEntry.finding) : '',
          selectedEntry.advice ? h('span', { style: { display: 'block', marginTop: 2 } }, '改善方向：' + String(selectedEntry.advice)) : null)
      }
      return h('div', { style: Object.assign({}, DS.card, { marginBottom: 0 }) },
        h('div', { style: DS.headRow },
          h('div', { style: DS.cardTitle },
            h(DeepIcon, { name: 'grid', size: 15, style: { color: C.brand } }),
            '长寿系统关注矩阵',
            h('span', { style: DS.cardSub }, '12 个系统 · 本次涉及 ' + covered + ' 个' + (focusCount > 0 ? ' · 关注 ' + focusCount + ' 个' : '')))),
        DEEP_SYSTEM_LAYERS.map((layer) => h('div', { key: layer.key, style: { display: 'flex', alignItems: 'stretch', gap: 6, marginBottom: 6 } },
          h('div', { style: { flex: '0 0 36px', width: 36, display: 'flex', flexDirection: 'column', justifyContent: 'center', fontSize: 10, lineHeight: 1.35, color: C.sub } },
            h('b', { style: { fontWeight: 600, color: C.text } }, layer.label),
            h('span', null, layer.sub)),
          h('div', { style: { flex: 1, minWidth: 0, display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 5 } },
            DEEP_SYSTEM_MATRIX.filter((item) => item.layer === layer.key).map((item) => {
              const entry = byKey[item.key]
              const status = entry ? (entry.status === '关注' || entry.status === '正常' || entry.status === '数据不足' ? entry.status : '数据不足') : ''
              const kind = entry ? (status === '关注' ? 'focus' : status === '正常' ? 'ok' : 'unknown') : 'untouched'
              const color = entry ? deepStatusColor(status) : C.idle
              const active = selectedKey === item.key
              const stateText = entry ? (entry.status || '数据不足') : '未涉及'
              return h('button', {
                key: item.key, type: 'button', className: 'hm-deep-focusable', 'aria-pressed': active ? 'true' : 'false',
                'aria-label': item.full + '，' + stateText + (active ? '，已展开判断' : '，点击查看判断'),
                title: item.full + ' · ' + stateText,
                onClick: () => setSelectedKey((current) => current === item.key ? '' : item.key),
                style: {
                  border: '1px solid ' + (active ? C.brand : C.border), borderRadius: 8,
                  background: active ? deepWithAlpha(C.brand, 6) : entry ? C.layer : 'transparent',
                  padding: '6px 2px 5px', cursor: 'pointer', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2,
                  minWidth: 0, font: 'inherit', color: C.text, opacity: kind === 'untouched' ? 0.68 : 1,
                  boxShadow: active ? '0 0 0 2px ' + deepWithAlpha(C.brand, 14) : 'none',
                },
              },
                h('span', { 'aria-hidden': true, style: { width: 7, height: 7, borderRadius: '50%', background: entry ? color : C.border2, boxShadow: kind === 'focus' ? '0 0 0 3px ' + deepWithAlpha(C.warn, 14) : 'none' } }),
                h('span', { style: { fontSize: 10.5, fontWeight: 600, maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, item.short),
                h('span', { style: { fontSize: 9.5, color: kind === 'focus' ? C.warn : C.sub, fontWeight: kind === 'focus' ? 600 : 400, whiteSpace: 'nowrap' } }, stateText))
            })))),
        h('div', { 'aria-live': 'polite', style: { marginTop: 10, padding: '8px 10px', borderRadius: 8, background: C.layer2, color: C.sub, fontSize: 11.5, lineHeight: 1.6, minHeight: 34 } }, detail),
        unknown.length > 0 ? h('div', { style: { marginTop: 8, fontSize: 11, color: C.sub, lineHeight: 1.6 } },
          '模型还评估了：' + unknown.map((entry) => (entry.system || '未命名系统') + '（' + (entry.status || '—') + '）').join('、')) : null,
        h('div', { style: { display: 'flex', gap: 10, flexWrap: 'wrap', fontSize: 10.5, color: C.sub, marginTop: 8 } },
          h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: 4 } }, h('span', { 'aria-hidden': true, style: { width: 7, height: 7, borderRadius: '50%', background: C.warn, display: 'inline-block' } }), '关注'),
          h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: 4 } }, h('span', { 'aria-hidden': true, style: { width: 7, height: 7, borderRadius: '50%', background: C.ok, display: 'inline-block' } }), '正常'),
          h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: 4 } }, h('span', { 'aria-hidden': true, style: { width: 7, height: 7, borderRadius: '50%', background: C.idle, display: 'inline-block' } }), '数据不足'),
          h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: 4 } }, h('span', { 'aria-hidden': true, style: { width: 7, height: 7, borderRadius: '50%', background: C.border2, display: 'inline-block' } }), '未涉及')))
    }

    // --------------------------------------------- evidence map & inspector
    const DEEP_RELATION_META = {
      support: { label: '支持', color: C.ok, dash: '' },
      contradict: { label: '反证', color: C.warn, dash: '5 4' },
      advice: { label: '建议引用', color: C.brand, dash: '' },
    }
    function deepRelationInfo(relation) {
      return DEEP_RELATION_META[relation] || DEEP_RELATION_META.advice
    }
    function deepAttrEscape(value) {
      return String(value === undefined || value === null ? '' : value).replace(/\\/g, '\\\\').replace(/"/g, '\\"')
    }

    function DeepEvidenceInspector(props) {
      const ctx = props && props.ctx ? props.ctx : null
      if (!ctx) return null
      const item = props && props.item ? props.item : null
      const stack = Boolean(props && props.stack)
      const style = Object.assign({}, DS.card, {
        marginBottom: 0, padding: '15px 16px', position: stack ? 'static' : 'sticky', top: 14, alignSelf: 'start',
        borderColor: item ? deepWithAlpha(C.brand, 22) : C.border, order: props && props.order ? props.order : 0,
      })
      if (!item) {
        return h('aside', { id: 'hm-deep-inspector', 'aria-label': '证据详情', 'aria-live': 'polite', style },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 7, fontSize: 11, color: C.sub, marginBottom: 8 } },
            h('span', { 'aria-hidden': true, style: { width: 24, height: 24, borderRadius: 7, background: deepWithAlpha(C.brand, 10), color: C.brand, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' } }, h(DeepIcon, { name: 'doc', size: 13 })),
            '证据详情'),
          h('div', { style: { fontSize: 14, fontWeight: 650, margin: '2px 0 9px', lineHeight: 1.45 } }, '点击证据或结论查看原文依据'),
          h('div', { style: DS.tiny }, '关系图中的每个节点都可点击；证据详情会显示原文引用、来源，以及它支持、反驳或被哪些建议引用。下方列表视图与图表始终展示同一份数据。'))
      }
      const isMemory = item.kind === 'memory'
      const kindLabel = item.kind === 'memory' ? '长期记忆' : item.kind === 'record' ? '健康记录' : '证据'
      const kindColor = isMemory ? C.warn : C.brand
      const related = []
      asArray(item.relations).forEach((rel) => related.push({ key: 'h-' + rel.conclusionId + '-' + rel.relation, relation: rel.relation, label: (rel.hid ? rel.hid + ' · ' : '') + (rel.title || '风险假设') }))
      asArray(item.advicePaths).forEach((path) => related.push({ key: 'a-' + path.path, relation: 'advice', label: path.title || '建议引用' }))
      const hasContradict = related.some((rel) => rel.relation === 'contradict')
      const quotes = asArray(item.quotes).slice(0, 3)
      const extraQuotes = Math.max(0, asArray(item.quotes).length - quotes.length)
      const citationIds = asArray(item.citations).map((citation) => citation && citation.id ? String(citation.id) : '').filter(Boolean)
      const missingSource = Boolean(ctx.sourcesKnown && !ctx.sourcesById.has(item.id))
      const title = item.label || (kindLabel + (item.date ? ' ' + item.date : ''))
      const kvs = [
        ['来源类型', kindLabel],
        ['日期', item.date || '未知'],
        ['来源标签', item.label || '—'],
        ['引用编号', citationIds.length > 0 ? citationIds.join('、') : '—'],
      ]
      return h('aside', { id: 'hm-deep-inspector', 'aria-label': '证据详情', 'aria-live': 'polite', style },
        h('div', { style: { fontSize: 11, fontWeight: 650, color: C.sub, marginBottom: 7 } }, '证据详情'),
        h('div', { style: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8, marginBottom: 8, flexWrap: 'wrap' } },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 7, fontSize: 11, color: C.sub } },
            h('span', { 'aria-hidden': true, style: { width: 24, height: 24, borderRadius: 7, background: deepWithAlpha(kindColor, 10), color: kindColor, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' } }, h(DeepIcon, { name: isMemory ? 'memory' : 'doc', size: 13 })),
            kindLabel,
            item.date ? h('span', null, '· ' + item.date) : null),
          h(Chip, { tone: hasContradict ? 'warn' : 'idle' }, related.length > 0 ? '被 ' + related.length + ' 处引用' : '未被本次结论引用')),
        missingSource ? h('div', { style: Object.assign({}, S.warnBox, { marginBottom: 8, fontSize: 11 }) }, '来源可能已变更或删除；以下为分析时保存的引用摘要。') : null,
        h('div', { style: { fontSize: 14, fontWeight: 650, margin: '2px 0 9px', lineHeight: 1.45, wordBreak: 'break-word' } }, title),
        quotes.length > 0
          ? quotes.map((quote, index) => h('div', {
            key: 'quote-' + index,
            style: { borderLeft: '3px solid ' + deepWithAlpha(hasContradict ? C.warn : C.brand, 55), background: 'color-mix(in srgb, ' + C.brand + ' 4%, ' + C.layer2 + ')', borderRadius: '0 8px 8px 0', padding: '8px 10px', fontSize: 12, lineHeight: 1.65, margin: '8px 0', color: C.text, whiteSpace: 'pre-wrap', wordBreak: 'break-word' },
          },
            quotes.length > 1 ? h('div', { style: { fontSize: 10, color: C.sub, marginBottom: 2 } }, '引用片段 ' + (index + 1)) : null,
            '“' + quote + '”'))
          : h('div', { style: DS.tiny }, '本条证据在分析结果中只保留了来源信息，没有可展示的原文摘录。'),
        extraQuotes > 0 ? h('div', { style: DS.tiny }, '另有 ' + extraQuotes + ' 条引用片段未展开。') : null,
        h('div', { style: { display: 'grid', gridTemplateColumns: 'auto minmax(0, 1fr)', gap: '4px 10px', fontSize: 11.5, marginTop: 9 } },
          kvs.map((row, index) => h(React.Fragment, { key: String(index) },
            h('span', { style: { color: C.sub, whiteSpace: 'nowrap' } }, row[0]),
            h('span', { style: { minWidth: 0, wordBreak: 'break-word' } }, row[1])))),
        h('div', { style: { marginTop: 10, paddingTop: 9, borderTop: '1px solid ' + C.border } },
          h('div', { style: { fontSize: 11, fontWeight: 650, color: C.sub, marginBottom: 4 } }, '与结论的关系'),
          related.length === 0
            ? h('div', { style: DS.tiny }, '这条资料没有被本次深度结论直接引用；它保留在证据时间线中作为背景参考。')
            : h('div', { style: { display: 'flex', flexDirection: 'column', gap: 5 } },
              related.map((rel) => h('div', { key: rel.key, style: { display: 'flex', alignItems: 'flex-start', gap: 6, flexWrap: 'wrap', fontSize: 11.5, lineHeight: 1.55 } },
                h(Chip, { tone: deepRelationInfo(rel.relation).label === '支持' ? 'ok' : deepRelationInfo(rel.relation).label === '反证' ? 'warn' : 'brand' }, deepRelationInfo(rel.relation).label),
                h('span', { style: { flex: '1 1 120px', minWidth: 0, wordBreak: 'break-word' } }, rel.label))))),
        h('div', { style: { marginTop: 11, paddingTop: 9, borderTop: '1px dashed ' + C.border2, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', fontSize: 11, color: C.sub } },
          h('span', null, '引用摘要保存于分析时'),
          typeof props.onOpenSource === 'function'
            ? h('button', { type: 'button', className: 'hm-deep-focusable', style: DS.linkBtn, onClick: () => props.onOpenSource(isMemory ? 'memory' : 'record') }, isMemory ? '查看相关记忆 →' : '查看原记录 →')
            : null))
    }

    function DeepEvidenceMap(props) {
      if (!props || !props.ctx) return null
      return h(DeepEvidenceMapBody, props)
    }

    function DeepEvidenceMapBody(props) {
      const ctx = props.ctx
      const [edges, setEdges] = useState([])
      const [dims, setDims] = useState({ width: 0, height: 0 })
      const mapRef = useRef(null)
      const requestedFilter = typeof props.filter === 'string' ? props.filter : 'all'
      let activeFilter = requestedFilter
      if (activeFilter !== 'all' && activeFilter !== 'advice') {
        if (activeFilter.indexOf('hyp:') !== 0 || !ctx.hypotheses.some((hypothesis) => hypothesis.__key === activeFilter.slice(4))) activeFilter = 'all'
      }
      if (activeFilter === 'advice' && ctx.adviceNodesAll.length === 0) activeFilter = 'all'
      let hypConclusions = []
      let adviceNodes = []
      if (activeFilter === 'all') {
        hypConclusions = ctx.hypotheses.slice(0, 8)
        adviceNodes = ctx.adviceNodesAll.slice(0, Math.max(0, 8 - hypConclusions.length))
      } else if (activeFilter === 'advice') {
        adviceNodes = ctx.adviceNodesAll.slice(0, 8)
      } else {
        hypConclusions = ctx.hypotheses.filter((hypothesis) => hypothesis.__key === activeFilter.slice(4))
      }
      const conclusions = []
      hypConclusions.forEach((hypothesis) => {
        const refs = ctx.hypEvidenceByKey[hypothesis.__key] || []
        conclusions.push({
          id: 'hyp:' + hypothesis.__key, kind: 'hyp', hypothesis, hid: hypothesis.__hid, title: hypothesis.label || '风险假设',
          urgency: deepUrgencyInfo(hypothesis.urgency), confidence: hypothesis.confidence,
          evidenceIds: refs.map((ref) => ref.eventId), edges: refs.map((ref) => ({ eventId: ref.eventId, relation: ref.relation })),
          supportCount: asArray(hypothesis.supporting).length, contradictCount: asArray(hypothesis.contradicting).length,
        })
      })
      adviceNodes.forEach((node) => {
        conclusions.push({
          id: node.id, kind: 'advice', node, hid: '', title: node.title, urgency: { key: 'advice', label: '建议引用', tone: 'brand', color: C.brand, rank: 2 }, confidence: '',
          evidenceIds: node.evidenceIds.slice(), edges: node.evidenceIds.map((eventId) => ({ eventId, relation: 'advice' })), supportCount: 0, contradictCount: 0,
        })
      })
      const evidenceIdSet = new Set()
      const urgencyByEvidence = new Map()
      conclusions.forEach((conclusion) => {
        conclusion.evidenceIds.forEach((eventId) => {
          evidenceIdSet.add(eventId)
          const rank = conclusion.kind === 'hyp' ? conclusion.urgency.rank : 2.5
          const previous = urgencyByEvidence.get(eventId)
          if (previous === undefined || rank < previous) urgencyByEvidence.set(eventId, rank)
        })
      })
      const sortedEvidence = Array.from(evidenceIdSet).map((eventId) => ctx.byId.get(eventId)).filter(Boolean).sort((left, right) => {
        const leftRank = urgencyByEvidence.get(left.id) === undefined ? 9 : urgencyByEvidence.get(left.id)
        const rightRank = urgencyByEvidence.get(right.id) === undefined ? 9 : urgencyByEvidence.get(right.id)
        return leftRank - rightRank || String(right.date || '').localeCompare(String(left.date || '')) || String(left.id).localeCompare(String(right.id))
      })
      const evidenceItems = sortedEvidence.slice(0, 12)
      const hiddenEvidenceCount = Math.max(0, sortedEvidence.length - evidenceItems.length)
      const visibleEvidenceIdSet = new Set(evidenceItems.map((item) => item.id))
      const edgeModels = []
      conclusions.forEach((conclusion) => {
        conclusion.edges.forEach((edge) => {
          if (!visibleEvidenceIdSet.has(edge.eventId)) return
          edgeModels.push({ key: edge.eventId + '|' + conclusion.id + '|' + edge.relation, from: edge.eventId, to: conclusion.id, relation: edge.relation })
        })
      })
      const edgeKey = edgeModels.map((edge) => edge.key).join('|')
      const selectedConclusion = props.selectedConclusionId ? conclusions.find((conclusion) => conclusion.id === props.selectedConclusionId) || null : null
      const selectedConclusionVisible = Boolean(selectedConclusion)
      const selectedEvidenceVisible = Boolean(props.selectedEvidenceId && visibleEvidenceIdSet.has(props.selectedEvidenceId))
      const fallbackEvidenceId = evidenceItems.length > 0 ? evidenceItems[0].id : ''
      const activeEvidenceId = selectedEvidenceVisible ? props.selectedEvidenceId : fallbackEvidenceId
      const inspectorItem = activeEvidenceId ? ctx.byId.get(activeEvidenceId) || null : null
      const effectiveMapMode = props.narrow === true ? 'list' : (props.mode === 'list' ? 'list' : 'graph')
      const reduced = deepReducedMotion()

      useEffect(() => {
        if (effectiveMapMode !== 'graph') {
          setEdges((current) => current.length > 0 ? [] : current)
          return
        }
        const container = mapRef.current
        if (!container || typeof window === 'undefined') {
          setEdges((current) => current.length > 0 ? [] : current)
          return
        }
        let frame = 0
        let disposed = false
        const measure = () => {
          frame = 0
          if (disposed) return
          let rect
          try { rect = container.getBoundingClientRect() } catch { return }
          if (!rect || rect.width <= 0 || rect.height <= 0) return
          const next = []
          edgeModels.forEach((edge) => {
            let fromNode = null
            let toNode = null
            try {
              fromNode = container.querySelector('[data-deep-ev="' + deepAttrEscape(edge.from) + '"]')
              toNode = container.querySelector('[data-deep-con="' + deepAttrEscape(edge.to) + '"]')
            } catch {}
            if (!fromNode || !toNode) return
            let fromRect
            let toRect
            try {
              fromRect = fromNode.getBoundingClientRect()
              toRect = toNode.getBoundingClientRect()
            } catch { return }
            if (!fromRect || !toRect) return
            const x1 = fromRect.right - rect.left
            const y1 = fromRect.top - rect.top + fromRect.height / 2
            const x2 = toRect.left - rect.left
            const y2 = toRect.top - rect.top + toRect.height / 2
            if (![x1, y1, x2, y2].every((value) => Number.isFinite(value))) return
            const bend = Math.max(24, Math.abs(x2 - x1) * 0.46)
            next.push({
              key: edge.key, relation: edge.relation,
              d: 'M ' + x1.toFixed(1) + ' ' + y1.toFixed(1) + ' C ' + (x1 + bend).toFixed(1) + ' ' + y1.toFixed(1) + ', ' + (x2 - bend).toFixed(1) + ' ' + y2.toFixed(1) + ', ' + x2.toFixed(1) + ' ' + y2.toFixed(1),
            })
          })
          setDims({ width: Math.round(rect.width), height: Math.round(rect.height) })
          setEdges(next)
        }
        const schedule = () => {
          if (frame || disposed) return
          frame = typeof window.requestAnimationFrame === 'function' ? window.requestAnimationFrame(measure) : window.setTimeout(measure, 20)
        }
        // Measure once right after commit so the graph is visible even when
        // requestAnimationFrame is throttled (background tab / headless).
        measure()
        schedule()
        let observer = null
        if (typeof ResizeObserver === 'function') {
          observer = new ResizeObserver(schedule)
          observer.observe(container)
        }
        if (typeof window.addEventListener === 'function') window.addEventListener('resize', schedule)
        return () => {
          disposed = true
          if (frame) {
            if (typeof window.cancelAnimationFrame === 'function') window.cancelAnimationFrame(frame)
            if (typeof window.clearTimeout === 'function') window.clearTimeout(frame)
          }
          if (observer && typeof observer.disconnect === 'function') observer.disconnect()
          if (typeof window.removeEventListener === 'function') window.removeEventListener('resize', schedule)
        }
      }, [effectiveMapMode, props.viewId, edgeKey])

      const applyFilter = (next) => {
        if (typeof props.onSelectEvidence === 'function') props.onSelectEvidence(null)
        if (typeof props.onSelectConclusion === 'function') props.onSelectConclusion(null, null)
        if (typeof props.onFilterChange === 'function') props.onFilterChange(next)
      }
      const pickEvidence = (eventId) => { if (typeof props.onSelectEvidence === 'function') props.onSelectEvidence(eventId, { scroll: props.narrow === true }) }
      const pickConclusion = (conclusion) => {
        const first = conclusion.evidenceIds.find((eventId) => visibleEvidenceIdSet.has(eventId)) || conclusion.evidenceIds[0] || null
        if (typeof props.onSelectConclusion === 'function') props.onSelectConclusion(conclusion.id, first)
      }
      const dimEvidence = (item) => Boolean(selectedConclusionVisible && selectedConclusion && selectedConclusion.evidenceIds.indexOf(item.id) < 0)
      const dimConclusion = (conclusion) => {
        if (selectedConclusionVisible) return conclusion.id !== props.selectedConclusionId
        if (selectedEvidenceVisible) return !conclusion.edges.some((edge) => edge.eventId === props.selectedEvidenceId)
        return false
      }
      const edgeIsDim = (edge) => {
        if (selectedConclusionVisible) return edge.to !== props.selectedConclusionId
        if (selectedEvidenceVisible) return edge.from !== props.selectedEvidenceId
        return false
      }
      const nodeOpacity = (dimmed) => dimmed ? 0.28 : 1
      const filterChips = [{ key: 'all', label: '全部' }]
      ctx.hypotheses.forEach((hypothesis) => filterChips.push({ key: 'hyp:' + hypothesis.__key, label: hypothesis.__hid + ' ' + deepShortText(hypothesis.label || '方向', 10), title: hypothesis.__hid + ' · ' + (hypothesis.label || '') }))
      if (ctx.adviceNodesAll.length > 0) filterChips.push({ key: 'advice', label: '建议引用' })

      const listGroups = []
      if (activeFilter !== 'advice') {
        ;(activeFilter === 'all' ? ctx.hypotheses : hypConclusions).forEach((hypothesis) => {
          const refs = ctx.hypEvidenceByKey[hypothesis.__key] || []
          listGroups.push({
            key: 'hyp:' + hypothesis.__key, kind: 'hyp', title: hypothesis.__hid + ' · ' + (hypothesis.label || '风险假设'), urgency: deepUrgencyInfo(hypothesis.urgency),
            sub: '支持 ' + asArray(hypothesis.supporting).length + ' 条 · 反证 ' + asArray(hypothesis.contradicting).length + ' 条 · 缺失信息 ' + asArray(hypothesis.missingInfo).length + ' 项',
            rows: refs.map((ref) => {
              const item = ctx.byId.get(ref.eventId)
              return { key: ref.relation + '|' + ref.eventId, eventId: ref.eventId, relation: ref.relation, quote: ref.quote || (item && item.quotes && item.quotes[0]) || '' }
            }),
          })
        })
      }
      if (activeFilter === 'all' || activeFilter === 'advice') {
        ctx.adviceNodesAll.forEach((node) => {
          listGroups.push({
            key: node.id, kind: 'advice', title: node.title, urgency: { label: '建议引用', tone: 'brand', color: C.brand, rank: 2 },
            sub: '建议引用 · ' + node.evidenceIds.length + ' 条证据',
            rows: node.evidenceIds.map((eventId, index) => {
              const item = ctx.byId.get(eventId)
              return { key: node.id + '|' + eventId + '|' + index, eventId, relation: 'advice', quote: (item && item.quotes && item.quotes[0]) || '' }
            }),
          })
        })
      }

      const totalCitedCount = Array.from(ctx.byId.values()).filter((item) => item.cited).length
      const cardSub = totalCitedCount + ' 条引用来源 · ' + ctx.hypotheses.length + ' 个方向' + (ctx.adviceNodesAll.length > 0 ? ' + ' + ctx.adviceNodesAll.length + ' 条建议引用' : '')
      const edgeDescription = edgeModels.length === 0
        ? '关系图当前没有连线。'
        : '关系图连线：' + edgeModels.map((edge) => {
          const item = ctx.byId.get(edge.from)
          const conclusion = conclusions.find((entry) => entry.id === edge.to)
          return (item ? deepShortDate(item.date) + ' ' + (item.label || edge.from) : edge.from) + ' ' + deepRelationInfo(edge.relation).label + ' ' + (conclusion ? (conclusion.kind === 'hyp' ? conclusion.hid + ' ' + conclusion.title : conclusion.title) : edge.to)
        }).join('；')
      const relationLegend = ['support', 'contradict', 'advice'].map((relation) => {
        const meta = deepRelationInfo(relation)
        return h('span', { key: relation, style: { display: 'inline-flex', alignItems: 'center', gap: 5 } },
          h('span', { 'aria-hidden': true, style: { width: 20, height: 0, borderTop: '2px ' + (relation === 'contradict' ? 'dashed' : 'solid') + ' ' + meta.color, display: 'inline-block' } }), meta.label)
      })

      return h('div', { id: 'hm-deep-evidence-section', style: { display: 'grid', gridTemplateColumns: props.stack ? 'minmax(0, 1fr)' : 'minmax(0, 1.48fr) minmax(270px, 0.92fr)', gap: 14, alignItems: 'start', marginBottom: 14 } },
        h('div', { style: Object.assign({}, DS.card, { marginBottom: 0, minWidth: 0, order: props.narrow === true ? 2 : 0 }) },
          h('div', { style: DS.headRow },
            h('div', { style: DS.cardTitle },
              h(DeepIcon, { name: 'nodes', size: 15, style: { color: C.brand } }),
              '证据如何支撑结论',
              h('span', { style: DS.cardSub }, cardSub)),
            props.narrow
              ? h('span', { style: DS.tiny }, '窄屏使用列表视图')
              : h('div', { role: 'group', 'aria-label': '视图切换', style: { display: 'inline-flex', border: '1px solid ' + C.border, borderRadius: 8, overflow: 'hidden', background: C.layer2, padding: 2, gap: 2 } },
                [{ key: 'graph', label: '关系图' }, { key: 'list', label: '列表' }].map((option) => h('button', {
                  key: option.key, type: 'button', className: 'hm-deep-focusable', 'aria-pressed': effectiveMapMode === option.key ? 'true' : 'false',
                  onClick: () => { if (typeof props.onModeChange === 'function') props.onModeChange(option.key) },
                  style: { border: 'none', borderRadius: 6, padding: '2px 8px', fontSize: 11, cursor: 'pointer', fontFamily: 'inherit', background: effectiveMapMode === option.key ? C.layer : 'transparent', color: effectiveMapMode === option.key ? C.text : C.sub, fontWeight: effectiveMapMode === option.key ? 600 : 400, boxShadow: effectiveMapMode === option.key ? C.elevationPanel : 'none' },
                }, option.label)))),
          h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', marginBottom: 8 } },
            h('div', { role: 'group', 'aria-label': '按结论筛选', style: { display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' } },
              filterChips.map((chip) => h('button', {
                key: chip.key, type: 'button', className: 'hm-deep-focusable', 'aria-pressed': activeFilter === chip.key ? 'true' : 'false', title: chip.title || chip.label,
                onClick: () => applyFilter(chip.key),
                style: {
                  border: '1px solid ' + (activeFilter === chip.key ? deepWithAlpha(C.brand, 34) : C.border), background: activeFilter === chip.key ? deepWithAlpha(C.brand, 11) : C.layer,
                  color: activeFilter === chip.key ? C.brand : C.sub, borderRadius: 999, padding: '2px 9px', fontSize: 11, cursor: 'pointer', fontFamily: 'inherit',
                  fontWeight: activeFilter === chip.key ? 600 : 400, maxWidth: 170, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                },
              }, chip.label))),
            h('span', { style: DS.tiny }, '点击节点查看原文依据')),
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', fontSize: 10.5, color: C.sub, marginBottom: 8 } },
            ...relationLegend,
            h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: 4 } }, '点/形状区分健康记录与长期记忆')),
          effectiveMapMode === 'graph'
            ? h(React.Fragment, null,
              h('div', { ref: mapRef, role: 'group', 'aria-label': '证据到结论的关系图，可用下方列表视图和下方假设、建议区块获取等价文字信息', style: { position: 'relative', minHeight: 280 } },
                h('div', { style: DEEP_SR_ONLY }, edgeDescription),
                dims.width > 0 && dims.height > 0 && edges.length > 0 ? h('svg', {
                  'aria-hidden': true,
                  style: { position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none', overflow: 'visible', zIndex: 0 },
                  viewBox: '0 0 ' + dims.width + ' ' + dims.height, preserveAspectRatio: 'none',
                },
                  h('defs', null,
                    [['ok', C.ok], ['warn', C.warn], ['brand', C.brand]].map(([name, color]) => h('marker', { key: name, id: 'hm-deep-arrow-' + name, viewBox: '0 0 10 10', refX: 8.5, refY: 5, markerWidth: 6, markerHeight: 6, orient: 'auto-start-reverse' },
                      h('path', { d: 'M1 1.5L8.5 5 1 8.5', fill: 'none', stroke: color, strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' })))),
                  edges.map((edge) => {
                    const meta = deepRelationInfo(edge.relation)
                    const marker = edge.relation === 'support' ? 'ok' : edge.relation === 'contradict' ? 'warn' : 'brand'
                    const dimmed = edgeIsDim(edge)
                    return h('path', {
                      key: edge.key, d: edge.d, fill: 'none', stroke: meta.color, strokeWidth: edge.relation === 'advice' ? 1.5 : 1.8,
                      strokeDasharray: meta.dash || undefined, strokeLinecap: 'round', markerEnd: 'url(#hm-deep-arrow-' + marker + ')',
                      opacity: dimmed ? 0.15 : 0.95, style: { transition: reduced ? 'none' : 'opacity 0.18s ease' },
                    })
                  })) : null,
                h('div', { style: { position: 'relative', zIndex: 1, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', columnGap: props.stack ? 84 : 56, alignItems: 'start' } },
                  h('div', { style: { display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 } },
                    h('div', { style: { fontSize: 10.5, color: C.sub, padding: '0 2px 1px', display: 'flex', justifyContent: 'space-between', gap: 6 } }, h('span', null, '证据来源'), h('span', null, '按关联度')),
                    evidenceItems.length === 0 ? h('div', { style: DS.tiny }, '当前筛选下没有可展示的证据节点。') : evidenceItems.map((item) => {
                      const isMemory = item.kind === 'memory'
                      const kindLabel = isMemory ? '长期记忆' : '健康记录'
                      const kindColor = isMemory ? C.warn : C.brand
                      const selected = activeEvidenceId === item.id
                      const hasContradict = asArray(item.relations).some((rel) => rel.relation === 'contradict')
                      const hasSupport = asArray(item.relations).some((rel) => rel.relation === 'support')
                      const flag = hasContradict ? { label: '含反证', tone: 'warn' } : !hasSupport && asArray(item.advicePaths).length > 0 ? { label: '建议依据', tone: 'idle' } : null
                      const mainText = (item.date ? deepShortDate(item.date) + ' · ' : '') + deepShortText(item.label || kindLabel, 22)
                      const subText = item.quotes && item.quotes.length > 0 ? deepShortText(item.quotes[0], 36) : kindLabel
                      const relationSummary = []
                      if (hasSupport) relationSummary.push('支持 ' + asArray(item.relations).filter((rel) => rel.relation === 'support').length)
                      if (hasContradict) relationSummary.push('反证 ' + asArray(item.relations).filter((rel) => rel.relation === 'contradict').length)
                      if (asArray(item.advicePaths).length > 0) relationSummary.push('建议引用 ' + asArray(item.advicePaths).length)
                      return h('button', {
                        key: item.id, type: 'button', className: 'hm-deep-node', 'data-deep-ev': item.id, 'aria-pressed': selected ? 'true' : 'false',
                        'aria-label': '证据：' + (item.date || '日期未知') + ' ' + kindLabel + '，' + (item.label || '未命名') + (subText ? '；原文“' + subText + '”' : '') + (relationSummary.length > 0 ? '；' + relationSummary.join('，') : ''),
                        title: mainText + (subText ? ' · ' + subText : ''),
                        onClick: () => pickEvidence(item.id),
                        style: {
                          position: 'relative', display: 'flex', alignItems: 'center', gap: 8, width: '100%', textAlign: 'left', boxSizing: 'border-box',
                          border: '1px solid ' + (selected ? C.brand : C.border), background: C.layer, borderRadius: 10, padding: '8px 10px', cursor: 'pointer',
                          color: C.text, fontFamily: 'inherit', opacity: nodeOpacity(dimEvidence(item)),
                          boxShadow: selected ? '0 0 0 2px ' + deepWithAlpha(C.brand, 17) : 'none',
                          transition: reduced ? 'none' : 'opacity 0.18s ease, border-color 0.15s ease, box-shadow 0.15s ease', minWidth: 0,
                        },
                      },
                        h('span', { 'aria-hidden': true, style: { width: 25, height: 25, borderRadius: 8, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0, background: deepWithAlpha(kindColor, 10), color: kindColor } }, h(DeepIcon, { name: isMemory ? 'memory' : 'doc', size: 13 })),
                        h('span', { style: { minWidth: 0, flex: 1 } },
                          h('span', { style: { display: 'block', fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } }, mainText),
                          h('span', { style: { display: 'block', fontSize: 10.5, color: C.sub, marginTop: 1, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } }, subText)),
                        flag ? h('span', { style: { flexShrink: 0, fontSize: 10, padding: '1px 6px', borderRadius: 999, background: flag.tone === 'warn' ? deepWithAlpha(C.warn, 13) : C.layer2, color: flag.tone === 'warn' ? C.warn : C.sub, fontWeight: flag.tone === 'warn' ? 600 : 400 } }, flag.label) : null)
                    }),
                    hiddenEvidenceCount > 0 ? h('div', { style: DS.tiny }, '另有 ' + hiddenEvidenceCount + ' 条引用证据未在图中显示，可在下方假设、建议或列表视图中查看。') : null),
                  h('div', { style: { display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 } },
                    h('div', { style: { fontSize: 10.5, color: C.sub, padding: '0 2px 1px', display: 'flex', justifyContent: 'space-between', gap: 6 } }, h('span', null, '复核结论'), h('span', null, '按紧急度')),
                    conclusions.length === 0 ? h('div', { style: DS.tiny }, '当前筛选下没有结论节点。') : conclusions.map((conclusion) => {
                      const isAdvice = conclusion.kind === 'advice'
                      const selected = props.selectedConclusionId === conclusion.id
                      const railColor = isAdvice ? C.brand : conclusion.urgency.color
                      const mainText = isAdvice ? conclusion.title : conclusion.hid + ' · ' + conclusion.title
                      const aria = isAdvice
                        ? '建议引用：' + conclusion.title + '，' + conclusion.evidenceIds.length + ' 条证据'
                        : '假设 ' + conclusion.hid + '：' + conclusion.title + '，紧急度 ' + conclusion.urgency.label + '，置信度 ' + confidenceLabel(conclusion.confidence) + '，支持 ' + conclusion.supportCount + ' 条，反证 ' + conclusion.contradictCount + ' 条'
                      return h('button', {
                        key: conclusion.id, type: 'button', className: 'hm-deep-node', 'data-deep-con': conclusion.id, 'aria-pressed': selected ? 'true' : 'false', 'aria-label': aria, title: aria,
                        onClick: () => pickConclusion(conclusion),
                        style: {
                          position: 'relative', display: 'flex', alignItems: 'flex-start', gap: 8, width: '100%', textAlign: 'left', boxSizing: 'border-box',
                          border: (isAdvice && !selected ? '1px dashed ' : '1px solid ') + (selected ? C.brand : C.border), background: C.layer, borderRadius: 10, padding: '8px 10px 8px 9px', cursor: 'pointer',
                          color: C.text, fontFamily: 'inherit', opacity: nodeOpacity(dimConclusion(conclusion)),
                          boxShadow: selected ? '0 0 0 2px ' + deepWithAlpha(C.brand, 17) : 'none',
                          transition: reduced ? 'none' : 'opacity 0.18s ease, border-color 0.15s ease, box-shadow 0.15s ease', minWidth: 0,
                        },
                      },
                        h('span', { 'aria-hidden': true, style: { width: 3, alignSelf: 'stretch', borderRadius: 3, background: railColor, flexShrink: 0, margin: '1px 0' } }),
                        h('span', { style: { minWidth: 0, flex: 1 } },
                          h('span', { style: { display: 'block', fontSize: 12, fontWeight: 600, lineHeight: 1.4, wordBreak: 'break-word' } }, mainText),
                          h('span', { style: { display: 'flex', gap: 4, flexWrap: 'wrap', alignItems: 'center', marginTop: 3 } },
                            isAdvice
                              ? h(React.Fragment, null,
                                h(Chip, { tone: 'brand' }, '建议引用'),
                                h(Chip, { tone: 'idle' }, '证据 ' + conclusion.evidenceIds.length + ' 条'))
                              : h(React.Fragment, null,
                                h(Chip, { tone: conclusion.urgency.tone }, conclusion.urgency.label),
                                h(Chip, { tone: 'idle' }, '置信度 ' + confidenceLabel(conclusion.confidence)),
                                h(Chip, { tone: 'idle' }, '支持 ' + conclusion.supportCount + ' · 反证 ' + conclusion.contradictCount)))))
                    })))))
            : h('div', { role: 'group', 'aria-label': '证据与结论列表视图', style: { display: 'flex', flexDirection: 'column', gap: 10 } },
              listGroups.length === 0 ? h('div', { style: DS.tiny }, '当前筛选下没有可展示的关系。') : listGroups.map((group) => h('div', { key: group.key, style: { border: '1px solid ' + C.border, borderRadius: 11, padding: '11px 12px', background: 'color-mix(in srgb, ' + C.layer2 + ' 35%, ' + C.layer + ')' } },
                h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } },
                  group.kind === 'hyp'
                    ? h(React.Fragment, null,
                      h(Chip, { tone: group.urgency.tone }, group.urgency.label),
                      h('strong', { style: { fontSize: 12.5, fontWeight: 650 } }, group.title),
                      h(Chip, { tone: 'idle' }, '置信度 ' + confidenceLabel(group.confidence)))
                    : h(React.Fragment, null,
                      h(Chip, { tone: 'brand' }, '建议引用'),
                      h('strong', { style: { fontSize: 12.5, fontWeight: 650 } }, group.title))),
                h('div', { style: { color: C.sub, fontSize: 11, margin: '3px 0 6px' } }, group.sub),
                group.rows.length === 0
                  ? h('div', { style: DS.tiny }, '未列出引用证据。')
                  : group.rows.map((row) => {
                    const item = ctx.byId.get(row.eventId) || null
                    const meta = deepRelationInfo(row.relation)
                    const kindLabel = item && item.kind === 'memory' ? '长期记忆' : '健康记录'
                    const rowSelected = activeEvidenceId === row.eventId && Boolean(props.selectedEvidenceId)
                    return h('div', { key: row.key, style: { display: 'flex', alignItems: 'flex-start', gap: 8, padding: '6px 0', borderTop: '1px dashed ' + C.border, fontSize: 12, minWidth: 0 } },
                      h('span', { style: { flexShrink: 0, fontSize: 10, fontWeight: 650, padding: '1px 6px', borderRadius: 5, marginTop: 1, color: meta.color, background: deepWithAlpha(meta.color, 11) } }, meta.label),
                      h('div', { style: { minWidth: 0, flex: 1 } },
                        h('button', {
                          type: 'button', className: 'hm-deep-focusable', onClick: () => pickEvidence(row.eventId),
                          style: { border: 'none', background: 'transparent', padding: 0, textAlign: 'left', color: rowSelected ? C.text : C.brand, cursor: 'pointer', fontFamily: 'inherit', fontSize: 11.5, lineHeight: 1.55, textDecoration: 'underline', textUnderlineOffset: 2, wordBreak: 'break-word' },
                        }, [item ? deepShortDate(item.date) : '', kindLabel, item ? deepShortText(item.label || '未命名证据', 30) : row.eventId].filter(Boolean).join(' · ')),
                        row.quote ? h('div', { style: { color: C.sub, fontSize: 11, marginTop: 2, whiteSpace: 'pre-wrap', wordBreak: 'break-word' } }, '“' + row.quote + '”') : null)
                    )
                  }))))),
        h(DeepEvidenceInspector, { ctx, item: inspectorItem, stack: props.stack, order: props.narrow === true ? 1 : 0, onOpenSource: props.onOpenSource }))
    }

    // ------------------------------------------- hypotheses, advice & trace
    function DeepCitationRefs(props) {
      const ctx = props && props.ctx ? props.ctx : null
      const ids = asArray(props && props.ids).filter(Boolean)
      if (!ctx || ids.length === 0) return null
      return h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: 3, flexWrap: 'wrap', marginLeft: 2, verticalAlign: 'baseline' } },
        ids.map((id, index) => {
          const item = ctx.byId.get(id)
          if (!item) return null
          const number = ctx.evidenceIndexById.get(id) || index + 1
          const tip = [item.date, item.label, item.quotes && item.quotes[0] ? '“' + item.quotes[0] + '”' : ''].filter(Boolean).join(' · ')
          return h('button', {
            key: id + '-' + index, type: 'button', className: 'hm-deep-focusable', title: tip || '查看引用证据',
            'aria-label': '查看引用证据 ' + number + '：' + (item.label || item.date || ''),
            onClick: () => { if (typeof props.onSelectEvidence === 'function') props.onSelectEvidence(id) },
            style: { border: 'none', background: deepWithAlpha(C.brand, 9), color: C.brand, fontSize: 10, lineHeight: 1.35, padding: '1px 4px', borderRadius: 4, cursor: 'pointer', fontWeight: 600, fontFamily: 'inherit', marginLeft: 2 },
          }, '[' + number + ']')
        }))
    }

    function DeepAdviceSections(props) {
      const ctx = props && props.ctx ? props.ctx : null
      if (!ctx) return null
      const result = ctx.result || {}
      const advice = result.advice && typeof result.advice === 'object' ? result.advice : {}
      const systems = asArray(advice.systems).filter((entry) => entry && typeof entry === 'object')
      const risks = asArray(advice.risks).filter((entry) => entry && typeof entry === 'object')
      const diet = asArray(advice.diet).filter((entry) => entry !== null && entry !== undefined)
      const fitness = asArray(advice.fitness).filter((entry) => entry !== null && entry !== undefined)
      const monitoring = asArray(advice.monitoring).filter((entry) => entry !== null && entry !== undefined)
      const trend = asArray(advice.trend).map(itemText).filter(Boolean)
      const twoUp = Boolean(props && props.twoUp)
      const onPick = props && props.onSelectEvidence
      const block = (key, title, icon, body, full) => h('div', { key, style: { minWidth: 0, gridColumn: full || !twoUp ? '1 / -1' : 'auto' } },
        h('div', { style: { fontSize: 12, fontWeight: 650, color: C.sub, margin: '0 0 6px', display: 'flex', alignItems: 'center', gap: 6 } },
          h(DeepIcon, { name: icon, size: 13, style: { color: C.brand } }), title),
        body)
      const summary = typeof advice.summary === 'string' ? advice.summary.trim() : ''
      const showSummary = summary.length > 0 && summary !== String(result.summary || '').trim()
      const blocks = []
      if (systems.length > 0) {
        blocks.push(block('systems', '系统评估', 'grid', h('div', null,
          systems.map((system, index) => h('div', { key: 'sys-' + index, style: { display: 'flex', gap: 8, alignItems: 'flex-start', padding: '6px 0', borderBottom: index < systems.length - 1 ? '1px dashed ' + C.border : 'none' } },
            h('span', { 'aria-hidden': true, style: { width: 6, height: 6, borderRadius: '50%', background: deepStatusColor(system.status), marginTop: 7, flexShrink: 0 } }),
            h('div', { style: { minWidth: 0, flex: 1 } },
              h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } },
                h('strong', { style: { fontWeight: 650, fontSize: 12 } }, system.system || '未命名系统'),
                h(Chip, { tone: deepStatusTone(system.status) }, system.status || '数据不足'),
                h(DeepCitationRefs, { ctx, ids: deepAdviceEvidenceIds(ctx, 'systems', index), onSelectEvidence: onPick })),
              system.finding ? h('div', { style: { color: C.sub, fontSize: 12, marginTop: 1, lineHeight: 1.6, whiteSpace: 'pre-wrap', wordBreak: 'break-word' } }, system.finding) : null,
              system.advice ? h('div', { style: { fontSize: 12, marginTop: 2, lineHeight: 1.6, whiteSpace: 'pre-wrap', wordBreak: 'break-word' } }, '改善方向：' + system.advice) : null)))), true))
      }
      if (risks.length > 0) {
        blocks.push(block('risks', '健康风险提示', 'alert', h('div', null,
          risks.map((risk, index) => h('div', { key: 'risk-' + index, style: { display: 'flex', gap: 8, alignItems: 'flex-start', padding: '6px 0', borderBottom: index < risks.length - 1 ? '1px dashed ' + C.border : 'none' } },
            h('span', { 'aria-hidden': true, style: { width: 5, height: 5, borderRadius: '50%', background: deepLevelColor(risk.level), marginTop: 7, flexShrink: 0 } }),
            h('div', { style: { minWidth: 0, flex: 1 } },
              h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } },
                h('strong', { style: { fontWeight: 650, fontSize: 12 } }, risk.title || '风险提示'),
                h(Chip, { tone: levelTone(risk.level) }, risk.level ? levelText(risk.level) : '未分级'),
                risk.system ? h('span', { style: { color: C.sub, fontSize: 11 } }, String(risk.system)) : null,
                h(DeepCitationRefs, { ctx, ids: deepAdviceEvidenceIds(ctx, 'risks', index), onSelectEvidence: onPick })),
              risk.detail ? h('div', { style: { color: C.sub, fontSize: 12, marginTop: 1, lineHeight: 1.6, whiteSpace: 'pre-wrap', wordBreak: 'break-word' } }, risk.detail) : null)))), false))
      }
      const simpleBlock = (kind, title, icon, items, dotColor) => {
        if (items.length === 0) return null
        return block(kind, title, icon, h('div', null,
          items.map((raw, index) => {
            const entry = raw && typeof raw === 'object' ? raw : { title: '', detail: itemText(raw) }
            return h('div', { key: kind + '-' + index, style: { display: 'flex', gap: 7, alignItems: 'flex-start', padding: '5px 0', borderBottom: index < items.length - 1 ? '1px dashed ' + C.border : 'none', fontSize: 12, lineHeight: 1.62 } },
              h('span', { 'aria-hidden': true, style: { width: 5, height: 5, borderRadius: '50%', background: dotColor, marginTop: 7, flexShrink: 0 } }),
              h('div', { style: { minWidth: 0, flex: 1 } },
                h('strong', { style: { fontWeight: 600 } }, entry.title || '建议'),
                entry.detail ? h('span', null, '：', h('span', { style: { color: 'color-mix(in srgb, ' + C.text + ' 88%, ' + C.sub + ')' } }, String(entry.detail))) : null,
                h(DeepCitationRefs, { ctx, ids: deepAdviceEvidenceIds(ctx, kind, index), onSelectEvidence: onPick })))
          })), false)
      }
      const dietBlock = simpleBlock('diet', '饮食建议', 'book', diet, C.ok)
      if (dietBlock) blocks.push(dietBlock)
      const fitnessBlock = simpleBlock('fitness', '健身建议', 'heart', fitness, C.ok)
      if (fitnessBlock) blocks.push(fitnessBlock)
      const monitoringBlock = simpleBlock('monitoring', '建议补充的监测', 'clock', monitoring, C.warn)
      if (monitoringBlock) blocks.push(monitoringBlock)
      if (trend.length > 0) {
        blocks.push(block('trend', '趋势解读', 'timeline', h('div', null,
          trend.map((entry, index) => h('div', { key: 'trend-' + index, style: { display: 'flex', gap: 7, alignItems: 'flex-start', padding: '5px 0', borderBottom: index < trend.length - 1 ? '1px dashed ' + C.border : 'none', fontSize: 12, lineHeight: 1.62 } },
            h('span', { 'aria-hidden': true, style: { width: 5, height: 5, borderRadius: '50%', background: C.brand, marginTop: 7, flexShrink: 0 } }),
            h('div', { style: { minWidth: 0, flex: 1 } },
              h('span', { style: { wordBreak: 'break-word' } }, entry),
              h(DeepCitationRefs, { ctx, ids: deepAdviceEvidenceIds(ctx, 'trend', index), onSelectEvidence: onPick }))))), true))
      }
      return h('div', { id: 'hm-deep-advice', style: DS.card },
        h('div', { style: DS.headRow },
          h('div', { style: DS.cardTitle },
            h(DeepIcon, { name: 'book', size: 15, style: { color: C.brand } }),
            '健康建议',
            h('span', { style: DS.cardSub }, '基于《长寿管理》框架 · 每条数据性建议可追溯到证据'))),
        showSummary ? h('div', { style: { fontSize: 12.5, lineHeight: 1.7, marginBottom: 10, whiteSpace: 'pre-wrap', wordBreak: 'break-word' } }, summary) : null,
        blocks.length === 0
          ? h('div', { style: DS.tiny }, '本次结果没有可展示的健康建议。')
          : h('div', { style: { display: 'grid', gridTemplateColumns: twoUp ? 'repeat(2, minmax(0, 1fr))' : 'minmax(0, 1fr)', gap: '12px 18px' } }, blocks),
        h('div', { style: { color: C.sub, fontSize: 11, marginTop: 10, lineHeight: 1.6 } },
          '以上建议基于你保存的健康资料与《长寿管理》框架生成，仅供健康管理参考，不能替代医生诊断；请勿据此自行调整用药或停药。'))
    }

    function DeepTraceAccordion(props) {
      const view = props && props.view && typeof props.view === 'object' ? props.view : {}
      const [open, setOpen] = useState(false)
      const trace = asArray(view.trace).filter((entry) => entry && typeof entry === 'object')
      const stepEntries = trace.filter((entry) => entry.type === 'step')
      const counts = deepViewTraceCounts(view)
      const durationText = deepFormatDuration(deepViewDurationMs(view))
      const bodyId = 'hm-deep-trace-' + String(view.id || 'run').replace(/[^a-zA-Z0-9_-]/g, '')
      const modelText = deepModelText(view.model)
      const validation = view.validation && typeof view.validation === 'object' ? view.validation : null
      const reduced = deepReducedMotion()
      const stepCountText = [counts.steps + ' 步', counts.tools + ' 次只读检索', durationText].filter(Boolean).join(' · ')
      const metaChips = []
      if (modelText) metaChips.push(h(Chip, { key: 'model', tone: 'idle' }, '模型 ' + modelText))
      if (view.sessionId) metaChips.push(h('span', { key: 'session', title: String(view.sessionId), style: { display: 'inline-flex', alignItems: 'center', padding: '1px 8px', borderRadius: 999, fontSize: 11, background: C.layer2, color: C.sub, maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, '独立会话 ' + deepShortHash(view.sessionId, 22)))
      if (view.evidence && view.evidence.hash) metaChips.push(h(Chip, { key: 'hash', tone: 'idle' }, '快照 ' + deepShortHash(view.evidence.hash, 8)))
      if (view.promptVersion !== undefined && view.promptVersion !== null) metaChips.push(h(Chip, { key: 'prompt', tone: 'idle' }, '提示词 v' + view.promptVersion))
      if (validation && validation.checked) metaChips.push(h(Chip, { key: 'validation', tone: 'idle' }, '引用校验 ' + (Number.isFinite(Number(validation.citations)) ? Number(validation.citations) : 0) + ' 条'))
      return h('div', { style: Object.assign({}, DS.card, { padding: 0, overflow: 'hidden', marginBottom: 14 }) },
        h('button', {
          type: 'button', className: 'hm-deep-focusable', 'aria-expanded': open ? 'true' : 'false', 'aria-controls': bodyId,
          onClick: () => setOpen((current) => !current),
          style: { width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, background: 'transparent', border: 'none', padding: '13px 16px', cursor: 'pointer', textAlign: 'left', color: C.text, fontFamily: 'inherit' },
        },
          h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: 7, flexWrap: 'wrap', minWidth: 0 } },
            h(DeepIcon, { name: 'list', size: 15, style: { color: C.brand } }),
            h('span', { style: { fontSize: 13, fontWeight: 650 } }, '分析过程'),
            h('span', { style: { fontSize: 11, color: C.sub, fontWeight: 400 } }, stepCountText + ' · 仅显示步骤和工具摘要，不展示模型内部思考')),
          h('span', { 'aria-hidden': true, style: { color: C.sub, flexShrink: 0, transition: reduced ? 'none' : 'transform 0.18s ease', transform: open ? 'rotate(90deg)' : 'none' } }, h(DeepIcon, { name: 'chevronRight', size: 15 }))),
        h('div', { id: bodyId, style: { display: open ? 'block' : 'none', padding: '2px 16px 15px' } },
          h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '6px 8px', marginBottom: 10, fontSize: 11, color: C.sub, alignItems: 'center' } }, metaChips),
          validation && asArray(validation.warnings).length > 0 ? h('div', { style: Object.assign({}, S.warnBox, { fontSize: 11 }) },
            asArray(validation.warnings).map((warning, index) => h('div', { key: String(index) }, '· ' + itemText(warning)))) : null,
          trace.length === 0
            ? h('div', { style: DS.tiny }, '本次没有保存可展示的过程记录。')
            : h('div', { style: { display: 'flex', flexDirection: 'column' } },
              trace.filter((entry) => entry.type === 'snapshot').map((entry, index) => h('div', { key: 'snapshot-' + index, style: { display: 'grid', gridTemplateColumns: '26px minmax(0, 1fr)', gap: 9, padding: '7px 0' } },
                h('span', { 'aria-hidden': true, style: { width: 22, height: 22, borderRadius: '50%', background: deepWithAlpha(C.ok, 10), color: C.ok, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' } }, h(DeepIcon, { name: 'shield', size: 12 })),
                h('div', { style: { minWidth: 0 } },
                  h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', fontSize: 12 } },
                    h('b', { style: { fontWeight: 600 } }, '证据快照'),
                    h('span', { style: { color: C.sub, fontSize: 10.5 } }, [entry.at ? formatStamp(entry.at) : '', deepFormatToolDuration(entry.durationMs)].filter(Boolean).join(' · '))),
                  entry.summary ? h('div', { style: { fontSize: 11, color: C.sub, marginTop: 2, whiteSpace: 'pre-wrap', wordBreak: 'break-word' } }, String(entry.summary)) : null))),
              stepEntries.map((entry, index) => {
                const stepNo = Number(entry.step) > 0 ? Number(entry.step) : index + 1
                const tools = asArray(entry.tools).filter((tool) => tool && typeof tool === 'object')
                return h('div', { key: 'step-' + index, style: { display: 'grid', gridTemplateColumns: '26px minmax(0, 1fr)', gap: 9, padding: '7px 0' } },
                  h('span', { 'aria-hidden': true, style: { width: 22, height: 22, borderRadius: '50%', background: deepWithAlpha(C.brand, 10), color: C.brand, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 10.5, fontWeight: 650 } }, String(stepNo)),
                  h('div', { style: { minWidth: 0 } },
                    h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', fontSize: 12 } },
                      h('b', { style: { fontWeight: 600, wordBreak: 'break-word' } }, entry.summary ? String(entry.summary) : '第 ' + stepNo + ' 步 · 只读检索'),
                      h('span', { style: { color: C.sub, fontSize: 10.5 } }, ['第 ' + stepNo + ' 步', entry.at ? formatStamp(entry.at) : '', deepFormatDuration(entry.durationMs)].filter(Boolean).join(' · '))),
                    tools.length > 0 ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 4, marginTop: 5 } },
                      tools.map((tool, toolIndex) => {
                        const failed = tool.status === 'error'
                        return h('div', { key: 'tool-' + toolIndex, style: { fontSize: 11, padding: '5px 8px', borderRadius: 7, background: C.layer2, color: C.sub, minWidth: 0 } },
                          h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 } },
                            h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: 5, minWidth: 0 } },
                              h(DeepIcon, { name: failed ? 'alert' : 'check', size: 12, style: { color: failed ? C.err : C.ok } }),
                              h('span', { title: tool.label || tool.name, style: { color: C.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, tool.label || tool.name || '只读检索')),
                            h('span', { style: { flexShrink: 0, textAlign: 'right', color: failed ? C.err : C.sub } }, [tool.resultSummary ? String(tool.resultSummary) : '', deepFormatToolDuration(tool.durationMs)].filter(Boolean).join(' · '))),
                          h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '2px 10px', marginTop: 2, fontSize: 10.5, lineHeight: 1.55 } },
                            tool.name ? h('span', { style: { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace' } }, String(tool.name)) : null,
                            tool.argsSummary ? h('span', { style: { wordBreak: 'break-word' } }, '参数：' + String(tool.argsSummary)) : null))
                      })) : null))
              })),
          h('div', { style: { fontSize: 10.5, color: C.sub, marginTop: 8, lineHeight: 1.6 } },
            '说明：分析过程在独立 Agent 会话中运行，只装配只读健康工具；不调用文件、Shell、Web 或任何写工具。最终结果通过结构与证据校验后才会保存到独立的「深度分析」记录中。')))
    }

    // --------------------------------------------------------- history drawer
    function DeepHistoryDrawer(props) {
      const open = Boolean(props && props.open)
      const items = asArray(props && props.items).filter((item) => item && typeof item === 'object')
      const records = asArray(props && props.records)
      const drawerRef = useRef(null)
      const onCloseRef = useRef(props && props.onClose)
      onCloseRef.current = props && props.onClose

      useEffect(() => {
        if (!open) return
        if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return
        const onKey = (event) => {
          if (event.key === 'Escape') {
            try { event.stopPropagation() } catch {}
            if (typeof onCloseRef.current === 'function') onCloseRef.current()
            return
          }
          if (event.key !== 'Tab') return
          const root = drawerRef.current
          if (!root || typeof document === 'undefined') return
          let nodes = []
          try { nodes = Array.from(root.querySelectorAll('button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])')) } catch {}
          if (nodes.length === 0) {
            event.preventDefault()
            try { root.focus() } catch {}
            return
          }
          const first = nodes[0]
          const last = nodes[nodes.length - 1]
          const active = document.activeElement
          if (event.shiftKey) {
            if (active === first || active === root) { event.preventDefault(); try { last.focus() } catch {} }
          } else if (active === last || active === root) {
            event.preventDefault()
            try { first.focus() } catch {}
          }
        }
        window.addEventListener('keydown', onKey)
        const timer = setTimeout(() => {
          try { if (drawerRef.current && typeof drawerRef.current.focus === 'function') drawerRef.current.focus() } catch {}
        }, 20)
        return () => {
          if (typeof window.removeEventListener === 'function') window.removeEventListener('keydown', onKey)
          clearTimeout(timer)
        }
      }, [open])

      if (!open) return null
      return h('div', {
        style: { position: 'fixed', inset: 0, zIndex: 900, background: C.mask, display: 'flex', justifyContent: 'flex-end', alignItems: 'stretch' },
        onMouseDown: (event) => { if (event.target === event.currentTarget && typeof props.onClose === 'function') props.onClose() },
      },
        h('aside', {
          ref: drawerRef, tabIndex: -1, role: 'dialog', 'aria-modal': 'true', 'aria-label': '历史分析',
          style: { width: 'min(410px, 92vw)', height: '100%', boxSizing: 'border-box', overflow: 'auto', background: C.layer, borderLeft: '1px solid ' + C.border2, padding: '18px 16px', boxShadow: C.elevationProminent, color: C.text, outline: 'none' },
        },
          h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 4 } },
            h('h3', { style: { margin: 0, fontSize: 15, fontWeight: 650 } }, '历史分析'),
            h(Button, { small: true, onClick: props.onClose, 'aria-label': '关闭历史分析', title: '关闭历史分析' }, h(DeepIcon, { name: 'x', size: 12 }), '关闭')),
          h('div', { style: { color: C.sub, fontSize: 11, marginBottom: 12, lineHeight: 1.6 } },
            '每名成员保留最近 10 份深度分析；结果独立存档，不覆盖快速通道。当前共 ' + items.length + ' 条。'),
          props.error ? h('div', { role: 'alert', style: Object.assign({}, S.warnBox, { borderColor: C.err, color: C.err, fontSize: 11.5 }) }, '载入失败：' + props.error) : null,
          items.length === 0
            ? h('div', { style: { padding: '28px 6px', color: C.sub, fontSize: 12, lineHeight: 1.7 } }, '还没有历史分析记录。完成一次深度分析后，结果会保留在这里。')
            : items.map((item) => {
              const status = item.status === 'running' ? { label: '进行中', tone: 'brand' }
                : item.status === 'done' ? { label: '已完成', tone: 'ok' }
                  : item.status === 'error' ? { label: '未完成', tone: 'err' }
                    : { label: '已停止', tone: 'idle' }
              const selected = Boolean(props.viewId && item.id === props.viewId)
              const active = Boolean(props.activeId && item.id === props.activeId)
              const loading = Boolean(props.loadingId && item.id === props.loadingId)
              const risk = item.overallRiskLevel
              let snippet = item.summary ? String(item.summary) : item.resultSummary ? String(item.resultSummary) : ''
              if (!snippet && item.status === 'error') snippet = deepErrorInfo(item.error).title
              if (!snippet && item.status === 'cancelled') snippet = '已停止分析，未保存结论。'
              if (!snippet && item.status === 'running') snippet = '分析进行中，点击可查看实时进度。'
              const targetLabel = deepTargetShortForHistory(item, records)
              const meta = [
                targetLabel,
                deepModelText(item.model),
                deepFormatDuration(item.durationMs),
                risk ? '总体风险 ' + levelText(risk) : '',
              ].filter(Boolean).join(' · ')
              const canDelete = typeof props.onDelete === 'function' && item.id !== props.activeId && item.status !== 'running'
              return h('div', {
                key: item.id, style: {
                  border: '1px solid ' + (selected ? deepWithAlpha(C.brand, 45) : C.border),
                  background: selected ? 'color-mix(in srgb, ' + C.brand + ' 4%, ' + C.layer + ')' : C.layer,
                  borderRadius: 10, padding: '10px 11px', marginBottom: 8,
                },
              },
                h('button', {
                  type: 'button', className: 'hm-deep-focusable', 'aria-current': selected ? 'true' : undefined,
                  'aria-label': (formatStamp(item.createdAt) || '未知时间') + '，' + status.label + '，' + meta + (selected ? '，当前查看' : ''),
                  onClick: () => { if (!loading && typeof props.onPick === 'function') void props.onPick(item) },
                  style: { display: 'block', width: '100%', textAlign: 'left', border: 'none', background: 'transparent', padding: 0, color: C.text, fontFamily: 'inherit', cursor: loading ? 'default' : 'pointer', opacity: loading ? 0.65 : 1 },
                },
                  h('div', { style: { display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap', marginBottom: 3 } },
                    h('span', { style: { fontSize: 12, fontWeight: 650 } }, formatStamp(item.createdAt) || '未知时间'),
                    h(Chip, { tone: status.tone }, loading ? '载入中…' : status.label),
                    item.stale ? h(Chip, { tone: 'warn' }, '已过期') : null,
                    selected ? h(Chip, { tone: 'brand' }, '当前查看') : null,
                    active ? h(DeepLiveDot) : null),
                  h('div', { style: { fontSize: 11, color: C.sub, lineHeight: 1.55 } }, meta),
                  snippet ? h('div', { style: { fontSize: 11, color: C.sub, marginTop: 3, lineHeight: 1.55, whiteSpace: 'pre-wrap', wordBreak: 'break-word' } }, deepShortText(snippet, 110)) : null),
                canDelete ? h('div', { style: { display: 'flex', justifyContent: 'flex-end', marginTop: 5 } },
                  h(Button, { small: true, kind: 'danger', onClick: () => props.onDelete(item), 'aria-label': '删除这次深度分析' }, h(DeepIcon, { name: 'trash', size: 11 }), '删除')) : null)
            }),
          h('div', { style: { color: C.sub, fontSize: 10.5, marginTop: 10, lineHeight: 1.6 } },
            '删除只影响这一份深度分析，不会影响健康记录、快速建议或假设反馈。')))
    }

    // --------------------------------------------------- empty & unavailable
    function DeepEmptyState(props) {
      const suggestion = props && props.suggestion && typeof props.suggestion === 'object' ? props.suggestion : null
      const reasons = asArray(suggestion && suggestion.reasons).filter((reason) => reason && typeof reason === 'object')
      const busy = Boolean(props && props.busy)
      const stack = Boolean(props && props.stack)
      const features = [
        { key: 'search', icon: 'search', title: '查得更全', text: '按需翻阅完整历史记录、原始报告文本与相关记忆，不再只看固定窗口。' },
        { key: 'cross', icon: 'nodes', title: '交叉核对', text: '逐条标出支持与反证，区分用户记录的事实与推测；不确定时明确说明。' },
        { key: 'trace', icon: 'list', title: '可查过程、可回原文', text: '展示模型、步数、耗时与每条引用的来源；点击证据即可查看当时保存的原文。' },
      ]
      return h('div', null,
        h('div', {
          style: Object.assign({}, DS.card, {
            padding: '22px 20px 18px', borderColor: deepWithAlpha(C.brand, 18),
            background: 'radial-gradient(100% 150% at 100% 0%, ' + deepWithAlpha(C.brand, 7) + ' 0%, transparent 48%), linear-gradient(180deg, color-mix(in srgb, ' + C.brand + ' 3%, ' + C.layer + '), ' + C.layer + ' 60%)',
          }),
        },
          h('div', { style: { display: 'inline-flex', alignItems: 'center', gap: 6, color: C.brand, fontSize: 11, fontWeight: 600, marginBottom: 7 } }, h(DeepIcon, { name: 'sparkle', size: 14 }), '按需升级的 AI 复核'),
          h('h3', { style: { fontSize: 19, fontWeight: 650, margin: '0 0 7px', lineHeight: 1.4 } }, '快速结果不够确定时，让 Agent 把完整资料重新核对一遍'),
          h('p', { style: { fontSize: 13, color: C.sub, lineHeight: 1.75, maxWidth: 720, margin: '0 0 16px' } },
            '当快速结果提示信息不足、存在证据冲突，或出现多项需要尽快评估的方向时，深度分析会在独立会话里只读检索你的体检记录和长期记忆，交叉核对后给出带原文引用的复核结果。快速结果和急症提示保持不变。'),
          h('div', { style: { display: 'grid', gridTemplateColumns: stack ? 'minmax(0, 1fr)' : 'repeat(3, minmax(0, 1fr))', gap: 10, margin: '14px 0 16px' } },
            features.map((feature) => h('div', { key: feature.key, style: { border: '1px solid ' + C.border, borderRadius: 11, padding: '12px 12px 11px', background: 'color-mix(in srgb, ' + C.layer + ' 86%, transparent)' } },
              h('span', { 'aria-hidden': true, style: { width: 26, height: 26, borderRadius: 8, background: deepWithAlpha(C.brand, 10), color: C.brand, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', marginBottom: 7 } }, h(DeepIcon, { name: feature.icon, size: 14 })),
              h('h4', { style: { margin: '0 0 3px', fontSize: 12.5, fontWeight: 650 } }, feature.title),
              h('p', { style: { margin: 0, fontSize: 11.5, color: C.sub, lineHeight: 1.62 } }, feature.text)))),
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 9, flexWrap: 'wrap' } },
            h(Button, { kind: 'primary', disabled: busy, onClick: props.onStart }, busy ? h(DeepSpinner, { size: 11, color: C.onPrimary }) : h(DeepIcon, { name: 'sparkle', size: 13 }), busy ? '正在启动…' : '开始深度分析（Agent 模式）'),
            h('span', { style: { fontSize: 11, color: C.sub, display: 'inline-flex', alignItems: 'center', gap: 5, lineHeight: 1.5 } },
              h(DeepIcon, { name: 'shield', size: 13, style: { color: C.ok } }),
              '只读 · 不改建议、不改记录 · 不诊断 · 预计 1–15 分钟，后台低优先级运行，会多次调用模型')),
          reasons.length > 0 ? h('div', { style: { display: 'flex', alignItems: 'flex-start', gap: 7, flexWrap: 'wrap', padding: '9px 11px', borderRadius: 10, background: 'color-mix(in srgb, ' + C.warn + ' 6%, ' + C.layer2 + ')', border: '1px solid ' + deepWithAlpha(C.warn, 22), fontSize: 11.5, marginTop: 14, color: C.sub, lineHeight: 1.65 } },
            h('span', { 'aria-hidden': true, style: { color: C.warn, flexShrink: 0, marginTop: 1 } }, h(DeepIcon, { name: 'alert', size: 14 })),
            h('span', null, h('strong', { style: { color: C.text } }, '快速结果提示：'), '有值得进一步核对的信号（' + reasons.map((reason) => itemText(reason.label)).filter(Boolean).join('、') + '）。可以尝试深度分析，核对完整资料后再与医生讨论。')) : null),
        h('div', { style: Object.assign({}, DS.card, { padding: '13px 15px' }) },
          h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' } },
            h('div', { style: DS.cardTitle }, '快速通道保持自动运行'),
            h(Chip, { tone: 'idle' }, '不受深度分析影响')),
          h('div', { style: { color: C.sub, fontSize: 11, marginTop: 4, lineHeight: 1.7 } },
            '每次保存体检/日常记录或长期记忆后，本地急症规则与单轮模型建议仍会自动更新；深度分析不会被自动触发，只有你主动点击才开始。')))
    }

    function DeepUnavailableCard(props) {
      return h('div', { style: DS.card },
        h('div', { style: { display: 'flex', alignItems: 'flex-start', gap: 10 } },
          h('span', { 'aria-hidden': true, style: { width: 30, height: 30, borderRadius: 9, background: deepWithAlpha(C.warn, 10), color: C.warn, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 } }, h(DeepIcon, { name: 'alert', size: 16 })),
          h('div', { style: { minWidth: 0, flex: 1 } },
            h('div', { style: { fontSize: 14, fontWeight: 650, marginBottom: 4 } }, '当前无法使用深度分析'),
            h('div', { style: { color: C.text, fontSize: 13, lineHeight: 1.65, whiteSpace: 'pre-wrap', wordBreak: 'break-word' } }, props.reason || '当前没有可用的 Agent 服务，或模型不支持工具调用。'),
            h('div', { style: { color: C.sub, fontSize: 12, marginTop: 6, lineHeight: 1.65 } },
              '快速评估、规则预警与已有健康记录仍然可用。可以检查 DSH 的 Agent / 模型配置后重新检查；如已有深度分析结果，也可继续查看。'),
            h('div', { style: { display: 'flex', gap: 7, flexWrap: 'wrap', marginTop: 9 } },
              h(Button, { small: true, onClick: props.onRetry }, h(DeepIcon, { name: 'refresh', size: 12 }), '重新检查'),
              props.hasExisting ? h(Button, { small: true, kind: 'primary', onClick: props.onShowExisting }, '查看已有深度分析结果') : null))))
    }

    function DeepLiveStatus(props) {
      const view = props && props.view && typeof props.view === 'object' ? props.view : null
      let text = ''
      if (view) {
        if (view.status === 'running') {
          const progress = view.progress && typeof view.progress === 'object' ? view.progress : {}
          const counts = deepViewTraceCounts(view)
          const steps = Number(progress.steps)
          const tools = Number(progress.toolCalls)
          text = '深度分析进行中，第 ' + (Number.isFinite(steps) ? steps : counts.steps) + ' 步，已调用 ' + (Number.isFinite(tools) ? tools : counts.tools) + ' 次只读检索。'
        } else if (view.status === 'done') {
          const duration = deepFormatDuration(deepViewDurationMs(view))
          text = '深度分析已完成' + (duration ? '，用时 ' + duration : '') + '。'
        } else if (view.status === 'error') {
          text = '深度分析未完成，请查看原因。'
        } else if (view.status === 'cancelled') {
          text = '深度分析已停止，未保存结论。'
        }
      }
      return h('div', { role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true', style: DEEP_SR_ONLY }, text)
    }

    // ------------------------------------------------------- deep tab shell
    function DeepAnalysisTab(props) {
      const person = props && props.person && typeof props.person === 'object' ? props.person : {}
      const personId = person.id || (props && props.personId) || ''
      const personName = person.name || '当前成员'
      const deepState = props && props.deepState && typeof props.deepState === 'object' ? props.deepState : null
      const deepError = props && props.deepError ? String(props.deepError) : ''
      const records = asArray(props && props.records).filter((record) => record && typeof record === 'object')
      const rootRef = useRef(null)
      const width = useDeepElementWidth(rootRef)
      const narrow = width > 0 && width < 700
      const stack = width > 0 && width < 920
      const [selectedAnalysis, setSelectedAnalysis] = useState(null)
      const [historyOpen, setHistoryOpen] = useState(false)
      const [historyLoadingId, setHistoryLoadingId] = useState('')
      const [historyError, setHistoryError] = useState('')
      const [mapFilter, setMapFilter] = useState('all')
      const [mapMode, setMapMode] = useState('graph')
      const [selectedEvidenceId, setSelectedEvidenceId] = useState(null)
      const [selectedConclusionId, setSelectedConclusionId] = useState(null)
      const [showExisting, setShowExisting] = useState(false)
      const aliveRef = useRef(true)
      const pendingScrollRef = useRef(false)

      useEffect(() => {
        aliveRef.current = true
        return () => { aliveRef.current = false }
      }, [])

      const activeView = deepState && deepState.active && typeof deepState.active === 'object'
        ? deepState.active
        : (deepState && deepState.latest && deepState.latest.status === 'running' ? deepState.latest : null)
      const latestView = deepState && deepState.latest && typeof deepState.latest === 'object' ? deepState.latest : null
      const unavailable = Boolean(deepState && deepState.available === false)
      let historyList = deepState && Array.isArray(deepState.history) ? deepState.history.filter((item) => item && typeof item === 'object') : []
      if (latestView && latestView.id && !historyList.some((item) => item.id === latestView.id)) historyList = [latestView].concat(historyList)
      let view = selectedAnalysis || activeView || latestView || null
      if (activeView && view && view.id === activeView.id) view = activeView
      if (unavailable && !showExisting) view = null
      const hasExisting = Boolean(latestView) || historyList.length > 0

      useEffect(() => {
        if (!selectedAnalysis) return
        const id = selectedAnalysis.id
        if (activeView && activeView.id === id) return
        if (latestView && latestView.id === id) return
        const history = deepState && Array.isArray(deepState.history) ? deepState.history : null
        if (history && !history.some((item) => item && item.id === id)) {
          setSelectedAnalysis(null)
          setSelectedEvidenceId(null)
          setSelectedConclusionId(null)
        }
      }, [deepState, selectedAnalysis, activeView, latestView])

      useEffect(() => {
        if (!pendingScrollRef.current) return
        pendingScrollRef.current = false
        if (!narrow || typeof document === 'undefined') return
        const node = document.getElementById('hm-deep-inspector')
        if (node && typeof node.scrollIntoView === 'function') {
          try { node.scrollIntoView({ behavior: deepReducedMotion() ? 'auto' : 'smooth', block: 'start' }) } catch {}
        }
      }, [selectedEvidenceId, narrow])

      const closeHistory = useCallback(() => {
        setHistoryOpen(false)
        setHistoryError('')
        if (typeof window !== 'undefined' && typeof document !== 'undefined') {
          window.setTimeout(() => {
            try {
              const node = document.querySelector('[data-deep-history-trigger]')
              if (node && typeof node.focus === 'function') node.focus()
            } catch {}
          }, 20)
        }
      }, [])

      const refreshFromProps = () => {
        try {
          const result = props && typeof props.onRefresh === 'function' ? props.onRefresh() : null
          if (result && typeof result.catch === 'function') result.catch(() => {})
        } catch {}
      }
      const openHistory = () => {
        setHistoryError('')
        setHistoryOpen(true)
        refreshFromProps()
      }
      const historyButton = () => h(Button, {
        small: true, onClick: openHistory, 'data-deep-history-trigger': '1',
        'aria-label': '打开历史分析，共 ' + historyList.length + ' 条',
      }, h(DeepIcon, { name: 'history', size: 12 }), '历史分析 (' + historyList.length + ')')

      const selectEvidence = (id, opts) => {
        setSelectedConclusionId(null)
        setSelectedEvidenceId(id || null)
        if (opts && opts.scroll && id) pendingScrollRef.current = true
      }
      const selectConclusion = (id, evidenceId) => {
        setSelectedConclusionId(id || null)
        setSelectedEvidenceId(evidenceId || null)
      }
      const selectEvidenceFromDetail = (id) => selectEvidence(id, { scroll: true })
      const startNew = () => {
        setSelectedAnalysis(null)
        if (typeof props.onStartNew === 'function') props.onStartNew()
      }
      const rerun = (focus, target) => {
        setSelectedAnalysis(null)
        setMapFilter('all')
        setSelectedEvidenceId(null)
        setSelectedConclusionId(null)
        if (typeof props.onRerun === 'function') props.onRerun(focus || 'all', deepNormalizeTarget(target))
      }

      const pickHistory = async (summary) => {
        if (!summary || !summary.id) return
        if (activeView && summary.id === activeView.id) {
          setSelectedAnalysis(null)
          setMapFilter('all'); setSelectedEvidenceId(null); setSelectedConclusionId(null)
          closeHistory()
          return
        }
        if (latestView && summary.id === latestView.id) {
          setSelectedAnalysis(activeView && activeView.id !== latestView.id ? latestView : null)
          setMapFilter('all'); setSelectedEvidenceId(null); setSelectedConclusionId(null)
          closeHistory()
          return
        }
        const pid = personId || summary.personId || ''
        if (!pid) {
          setHistoryError('缺少成员信息，无法载入这条分析')
          return
        }
        setHistoryLoadingId(summary.id)
        setHistoryError('')
        try {
          const data = await api('deepAnalysis.get', { personId: pid, analysisId: summary.id })
          if (!aliveRef.current) return
          const analysis = data && data.analysis
          if (!analysis || !analysis.id) throw new Error('未返回有效的分析内容')
          setSelectedAnalysis(analysis)
          setMapFilter('all'); setSelectedEvidenceId(null); setSelectedConclusionId(null)
          closeHistory()
        } catch (failure) {
          if (!aliveRef.current) return
          setHistoryError((failure && failure.message) || String(failure))
        } finally {
          if (aliveRef.current) setHistoryLoadingId('')
        }
      }
      const requestDelete = (item) => {
        setHistoryOpen(false)
        setHistoryError('')
        if (typeof props.onDelete === 'function') props.onDelete(item)
      }

      const head = (metaParts, actions, extra) => h('div', { style: DS.head },
        h('div', { style: DS.headText },
          h('h2', { style: DS.title }, '深度分析', h(DeepAgentBadge), extra || null),
          h('div', { style: DS.meta }, deepMetaParts(metaParts))),
        actions && actions.length > 0 ? h('div', { style: DS.actions }, actions) : null)

      let body = null

      if (!deepState) {
        if (deepError) {
          body = h(React.Fragment, null,
            head([personName, '加载失败'], []),
            h('div', { style: DS.card },
              h('div', { role: 'alert', style: { display: 'flex', alignItems: 'flex-start', gap: 10 } },
                h('span', { 'aria-hidden': true, style: { width: 30, height: 30, borderRadius: 9, background: deepWithAlpha(C.err, 10), color: C.err, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 } }, h(DeepIcon, { name: 'alert', size: 16 })),
                h('div', { style: { minWidth: 0, flex: 1 } },
                  h('div', { style: { fontSize: 14, fontWeight: 650, marginBottom: 4 } }, '无法加载深度分析状态'),
                  h('div', { style: { color: C.text, fontSize: 13, lineHeight: 1.65, whiteSpace: 'pre-wrap', wordBreak: 'break-word' } }, deepError),
                  h('div', { style: { color: C.sub, fontSize: 12, marginTop: 6, lineHeight: 1.65 } }, '状态加载失败不会影响已有记录与快速建议；可能与此前加载失败或插件服务暂时不可用有关。'),
                  h('div', { style: { marginTop: 9 } }, h(Button, { small: true, onClick: refreshFromProps }, h(DeepIcon, { name: 'refresh', size: 12 }), '重新加载'))))))
        } else {
          body = h(React.Fragment, null,
            head([personName, '正在加载…'], []),
            h('div', { style: DS.card },
              h('div', { role: 'status', 'aria-live': 'polite', style: { display: 'flex', alignItems: 'center', gap: 8, color: C.sub, fontSize: 13 } }, h(DeepSpinner, { size: 14 }), '正在加载深度分析…')))
        }
      } else if (unavailable && !showExisting) {
        body = h(React.Fragment, null,
          head([personName, '暂不可用'], hasExisting ? [historyButton()] : []),
          h(DeepUnavailableCard, {
            reason: deepState.unavailableReason || '',
            onRetry: refreshFromProps,
            hasExisting,
            onShowExisting: () => setShowExisting(true),
          }))
      } else if (!view) {
        if (unavailable) {
          body = h(React.Fragment, null,
            head([personName, '暂不可用'], historyList.length > 0 ? [historyButton()] : []),
            h(DeepUnavailableCard, { reason: deepState.unavailableReason || '', onRetry: refreshFromProps, hasExisting: false }))
        } else {
          body = h(React.Fragment, null,
            head([personName, '尚无针对当前资料的深度分析结果'], historyList.length > 0 ? [historyButton()] : []),
            h(DeepEmptyState, { suggestion: deepState.suggestion, busy: Boolean(props.deepStarting), stack, onStart: startNew }))
        }
      } else if (view.status === 'running') {
        body = h(DeepRunningView, {
          view, personName, historyCount: historyList.length, onOpenHistory: openHistory, onCancel: props.onCancel,
        })
      } else if (view.status === 'done') {
        const result = view.result && typeof view.result === 'object' ? view.result : null
        const ctx = result ? buildDeepContext(result, view.evidence) : null
        const isHistorical = Boolean(latestView && view.id !== latestView.id)
        const canRerun = !unavailable && !activeView && !props.deepStarting
        const counts = deepViewTraceCounts(view)
        const durationText = deepFormatDuration(deepViewDurationMs(view))
        const citationsCount = result ? asArray(result.citations).length : 0
        const actions = [historyButton()]
        if (activeView && view.id !== activeView.id) {
          actions.push(h(Button, { small: true, kind: 'primary', onClick: () => setSelectedAnalysis(null) }, h(DeepIcon, { name: 'clock', size: 12 }), '查看运行进度'))
        }
        actions.push(h(Button, {
          small: true, disabled: !canRerun,
          title: unavailable ? '当前无法重新分析' : activeView ? '当前已有分析在运行' : '重新分析会再次调用模型并单独保存结果',
          onClick: () => rerun(view.focus, view.target),
        }, h(DeepIcon, { name: 'refresh', size: 12 }), '重新分析'))
        const meta = [
          personName,
          '目标：' + deepTargetLabel(view),
          deepModelText(view.model) ? '模型 ' + deepModelText(view.model) : null,
          counts.steps > 0 ? counts.steps + ' / ' + deepFirstPositive([view.budget && view.budget.maxSteps, view.progress && view.progress.maxSteps], 6) + ' 步' : null,
          counts.tools > 0 ? counts.tools + ' 次只读检索' : null,
          durationText ? '用时 ' + durationText : null,
          citationsCount > 0 ? '引用 ' + citationsCount + ' 条' : null,
          view.evidence && view.evidence.hash ? h(React.Fragment, null, '快照 ', h('span', { style: DS.mono }, deepShortHash(view.evidence.hash, 8))) : null,
          isHistorical ? '历史结果' : null,
        ]
        const staleBanner = view.stale ? h('div', {
          role: 'status',
          style: { border: '1px solid ' + deepWithAlpha(C.warn, 45), borderLeft: '4px solid ' + C.warn, borderRadius: 10, background: 'color-mix(in srgb, ' + C.warn + ' 7%, ' + C.layer + ')', padding: '10px 12px', marginBottom: 14, display: 'flex', alignItems: 'flex-start', gap: 10, flexWrap: 'wrap' },
        },
          h('span', { 'aria-hidden': true, style: { color: C.warn, flexShrink: 0, marginTop: 1 } }, h(DeepIcon, { name: 'alert', size: 16 })),
          h('div', { style: { flex: '1 1 240px', minWidth: 0 } },
            h('div', { style: { fontSize: 13, fontWeight: 650 } }, '这份结果基于旧资料'),
            h('div', { style: { fontSize: 12, color: C.sub, marginTop: 2, lineHeight: 1.65 } },
              deepStaleText(view) + '。你仍可查看下方结果' + (view.evidence && view.evidence.snapshotAt ? '（快照时间 ' + formatStamp(view.evidence.snapshotAt) + '）' : '') + '，或基于最新资料重新分析。')),
          h(Button, {
            small: true, disabled: !canRerun, title: unavailable ? '当前无法重新分析' : activeView ? '当前已有分析在运行' : undefined,
            onClick: () => rerun(view.focus, view.target), style: { alignSelf: 'center' },
          }, h(DeepIcon, { name: 'refresh', size: 12 }), '基于最新资料重新分析')) : null
        const missingResult = h('div', { style: DS.card },
          h('div', { role: 'alert', style: { display: 'flex', alignItems: 'flex-start', gap: 10 } },
            h('span', { 'aria-hidden': true, style: { width: 30, height: 30, borderRadius: 9, background: deepWithAlpha(C.warn, 10), color: C.warn, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 } }, h(DeepIcon, { name: 'alert', size: 16 })),
            h('div', { style: { minWidth: 0, flex: 1 } },
              h('div', { style: { fontSize: 14, fontWeight: 650, marginBottom: 4 } }, '这份分析缺少可展示的结构化结果'),
              h('div', { style: { color: C.sub, fontSize: 12.5, lineHeight: 1.65 } }, '分析记录存在，但结果内容为空或已损坏。已有健康记录与快速建议不受影响；可以重新分析生成新结果。'),
              h('div', { style: { marginTop: 9 } }, h(Button, { small: true, kind: 'primary', disabled: !canRerun, onClick: () => rerun(view.focus, view.target) }, h(DeepIcon, { name: 'refresh', size: 12 }), '重新分析')))))
        body = h(React.Fragment, null,
          head(meta, actions),
          staleBanner,
          result && ctx ? h(React.Fragment, null,
            h(DeepSummaryCard, { view, result }),
            h('div', {
              role: 'note',
              style: { fontSize: 12, color: C.sub, lineHeight: 1.65, margin: '0 0 12px', padding: '7px 10px', border: `1px solid ${C.border}`, borderRadius: 8, background: C.layer },
            }, '本次复核的线索已并入「健康线索」，健康建议仍在本页查看。'),
            h(DeepEvidenceMap, {
              key: 'map-' + view.id, ctx, viewId: view.id, filter: mapFilter, onFilterChange: setMapFilter,
              mode: mapMode, onModeChange: setMapMode, narrow, stack,
              selectedEvidenceId, selectedConclusionId, onSelectEvidence: selectEvidence, onSelectConclusion: selectConclusion,
              onOpenSource: props.onOpenSource,
            }),
            h('div', { style: { display: 'grid', gridTemplateColumns: stack ? 'minmax(0, 1fr)' : 'minmax(0, 1.12fr) minmax(0, 0.88fr)', gap: 14, alignItems: 'start', marginBottom: 14 } },
            h(DeepTimelineStrip, { ctx, selectedEvidenceId, onSelectEvidence: selectEvidenceFromDetail }),
              h(DeepSystemMatrix, { ctx })),
            h(DeepAdviceSections, { ctx, twoUp: width >= 760, onSelectEvidence: selectEvidenceFromDetail }),
            h(DeepTraceAccordion, { key: 'trace-' + view.id, view })) : missingResult)
      } else {
        const cancelled = view.status === 'cancelled'
        const info = cancelled
          ? { title: '已停止分析，不保存结论', body: '已停止分析，本次没有保存半成品结论；已有记录、快速建议与急症提示均不受影响。', raw: '', code: '' }
          : deepErrorInfo(view.error)
        const counts = deepViewTraceCounts(view)
        const durationText = deepFormatDuration(deepViewDurationMs(view))
        const trace = asArray(view.trace)
        const canRetry = !unavailable && !activeView && !props.deepStarting
        const actions = [historyButton()]
        if (activeView && view.id !== activeView.id) {
          actions.push(h(Button, { small: true, kind: 'primary', onClick: () => setSelectedAnalysis(null) }, h(DeepIcon, { name: 'clock', size: 12 }), '查看运行进度'))
        }
        const meta = [
          personName,
          '目标：' + deepTargetLabel(view),
          deepModelText(view.model) ? '模型 ' + deepModelText(view.model) : null,
          view.evidence && view.evidence.hash ? h(React.Fragment, null, '快照 ', h('span', { style: DS.mono }, deepShortHash(view.evidence.hash, 8))) : null,
          view.status === 'error' ? '未完成' : '已停止',
        ]
        const iconColor = cancelled ? C.idle : C.err
        const errorCard = h('div', { style: DS.card },
          h('div', { style: { display: 'flex', alignItems: 'flex-start', gap: 10 } },
            h('span', { 'aria-hidden': true, style: { width: 30, height: 30, borderRadius: 9, background: deepWithAlpha(iconColor, 10), color: iconColor, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 } }, h(DeepIcon, { name: cancelled ? 'stop' : 'alert', size: 16 })),
            h('div', { style: { minWidth: 0, flex: 1 } },
              h('div', { style: { fontSize: 14, fontWeight: 650, marginBottom: 4 } }, info.title),
              h('div', { style: { fontSize: 13, lineHeight: 1.65, color: C.text, whiteSpace: 'pre-wrap', wordBreak: 'break-word' } }, info.body),
              info.raw && info.raw !== info.title && info.raw !== info.body
                ? h('div', { style: { fontSize: 11.5, color: C.sub, marginTop: 4, lineHeight: 1.6, whiteSpace: 'pre-wrap', wordBreak: 'break-word' } }, '详情：' + info.raw)
                : null,
              h('div', { style: { color: C.sub, fontSize: 11.5, marginTop: 6, lineHeight: 1.6 } },
                [cancelled ? '用户停止' : '未生成有效结论', durationText ? '用时 ' + durationText : '', counts.steps > 0 ? '模型步数 ' + counts.steps : '', counts.tools > 0 ? '只读检索 ' + counts.tools + ' 次' : '', view.createdAt ? '开始于 ' + formatStamp(view.createdAt) : ''].filter(Boolean).join(' · ')),
              h('div', { style: { color: C.sub, fontSize: 12, marginTop: 6, lineHeight: 1.65 } }, '已有健康记录、快速建议与急症提示不受影响。'),
              h('div', { style: { display: 'flex', gap: 7, flexWrap: 'wrap', alignItems: 'center', marginTop: 9 } },
                h(Button, { small: true, kind: 'primary', disabled: !canRetry, title: unavailable ? '当前无法重新分析' : activeView ? '当前已有分析在运行' : undefined, onClick: () => rerun(view.focus, view.target) }, h(DeepIcon, { name: 'refresh', size: 12 }), '重试'),
                trace.length > 0 ? h('span', { style: DS.tiny }, '可在下方查看已完成步骤与工具摘要') : null))))
        body = h(React.Fragment, null,
          head(meta, actions),
          errorCard,
          trace.length > 0 ? h(DeepTraceAccordion, { key: 'trace-' + view.id, view }) : null)
      }

      let topNotice = null
      if (deepState && deepError) {
        topNotice = h('div', { role: 'status', style: Object.assign({}, S.warnBox, { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 12 }) },
          h('span', { style: { flex: '1 1 220px' } }, '无法刷新深度分析状态：' + deepError + '。当前显示的是上次加载的结果。'),
          h(Button, { small: true, onClick: refreshFromProps }, '重新加载'))
      } else if (unavailable && showExisting) {
        topNotice = h('div', { role: 'status', style: Object.assign({}, S.warnBox, { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 12 }) },
          h('span', { style: { flex: '1 1 220px' } }, '深度分析当前不可用；以下为已有结果，暂时无法重新分析。'),
          h(Button, { small: true, onClick: () => setShowExisting(false) }, '返回'))
      }

      return h('div', { ref: rootRef, style: { minWidth: 0 } },
        topNotice,
        view ? h(DeepLiveStatus, { view }) : null,
        body,
        h(DeepHistoryDrawer, {
          open: historyOpen, items: historyList, viewId: view ? view.id : '', activeId: activeView ? activeView.id : '',
          loadingId: historyLoadingId, error: historyError, onClose: closeHistory,
          records,
          onPick: (item) => { void pickHistory(item) },
          onDelete: typeof props.onDelete === 'function' ? requestDelete : null,
        }))
    }

    function MealsTab(props) {
      const personId = props.personId
      const today = props.today || ''
      const [data, setData] = useState(null)
      const [loading, setLoading] = useState(true)
      const [error, setError] = useState('')
      const [busy, setBusy] = useState('')
      const [draft, setDraft] = useState(null)
      const [editingId, setEditingId] = useState('')
      const [upload, setUpload] = useState({ dataUrl: '', name: '', mediaType: '', date: today, mealType: 'lunch', note: '' })
      const [profileOpen, setProfileOpen] = useState(false)
      const [profileForm, setProfileForm] = useState(null)
      const [retentionForm, setRetentionForm] = useState(null)

      const load = useCallback(async () => {
        setLoading(true)
        setError('')
        try {
          const state = await api('meal.state', { personId })
          setData(state)
          setUpload((value) => Object.assign({}, value, { date: value.date || state.today || today }))
        } catch (failure) {
          setError(failure.message || String(failure))
        } finally {
          setLoading(false)
        }
      }, [personId, today])

      useEffect(() => { load() }, [load])

      const fail = (failure) => {
        const message = failure && failure.message ? failure.message : String(failure)
        setError(message)
        props.onNotice?.('err', message)
      }
      const mealTypes = data && Array.isArray(data.mealTypes) ? data.mealTypes : []
      const emptyItem = () => ({ name: '', portion: '', ingredients: [], kcalMin: 0, kcalMax: 0, protein: 0, carbs: 0, fat: 0, fiber: 0, sodium: 0, sugar: 0 })
      const blankDraft = () => ({ date: data?.today || today, mealType: 'lunch', note: '', confidence: 'medium', uncertainties: [], questions: [], items: [emptyItem()] })
      const draftTotals = (items) => (Array.isArray(items) ? items : []).reduce((acc, item) => {
        acc.kcalMin += Number(item.kcalMin) || 0
        acc.kcalMax += Number(item.kcalMax) || 0
        acc.protein += Number(item.protein) || 0
        acc.carbs += Number(item.carbs) || 0
        acc.fat += Number(item.fat) || 0
        acc.fiber += Number(item.fiber) || 0
        acc.sodium += Number(item.sodium) || 0
        acc.sugar += Number(item.sugar) || 0
        return acc
      }, { kcalMin: 0, kcalMax: 0, protein: 0, carbs: 0, fat: 0, fiber: 0, sodium: 0, sugar: 0 })
      const round = (value) => Math.round((Number(value) || 0) * 10) / 10
      const updateDraft = (patch) => setDraft((value) => Object.assign({}, value, patch))
      const updateItem = (index, patch) => setDraft((value) => Object.assign({}, value, { items: value.items.map((item, i) => i === index ? Object.assign({}, item, patch) : item) }))
      const addItem = () => setDraft((value) => Object.assign({}, value, { items: value.items.concat([emptyItem()]) }))
      const removeItem = (index) => setDraft((value) => Object.assign({}, value, { items: value.items.filter((_, i) => i !== index) }))

      const choosePhoto = (file) => {
        if (!file) return
        const allowed = ['image/jpeg', 'image/png', 'image/webp']
        if (!allowed.includes(file.type)) {
          fail(new Error('仅支持 JPG、PNG、WebP 照片'))
          return
        }
        if (file.size > 8 * 1024 * 1024) {
          fail(new Error('照片不能超过 8MB'))
          return
        }
        const reader = new FileReader()
        reader.onload = () => setUpload((value) => Object.assign({}, value, { dataUrl: String(reader.result || ''), name: file.name, mediaType: file.type }))
        reader.onerror = () => fail(new Error('读取照片失败，请重试'))
        reader.readAsDataURL(file)
      }

      const analyze = async () => {
        if (!upload.dataUrl) { fail(new Error('请先选择一张餐食照片')); return }
        setBusy('analyze')
        setError('')
        try {
          const result = await api('meal.analyze', {
            personId,
            image: { name: upload.name, mediaType: upload.mediaType, base64: upload.dataUrl.split(',')[1] || '' },
            date: upload.date, mealType: upload.mealType, note: upload.note,
          })
          setDraft(Object.assign({}, result.draft, { date: upload.date, mealType: upload.mealType, note: upload.note }))
          setEditingId('')
          props.onNotice?.('ok', '照片识别完成，请核对后保存')
        } catch (failure) { fail(failure) } finally { setBusy('') }
      }

      const saveDraft = async () => {
        if (!draft) return
        const items = draft.items.filter((item) => String(item.name || '').trim().length > 0)
        if (items.length === 0) { fail(new Error('请至少填写一种食物')); return }
        setBusy('save')
        setError('')
        try {
          const payload = { personId, date: draft.date, mealType: draft.mealType, note: draft.note, items, confidence: draft.confidence, generateAdvice: true }
          let result
          if (editingId) result = await api('meal.update', Object.assign({}, payload, { mealId: editingId }))
          else result = await api('meal.save', Object.assign({}, payload, { draftId: draft.draftId, uncertainties: draft.uncertainties, questions: draft.questions }))
          setData(result.state)
          setDraft(null)
          setEditingId('')
          setUpload((value) => Object.assign({}, value, { dataUrl: '', name: '', mediaType: '', note: '' }))
          const warnings = Array.isArray(result.warnings) ? result.warnings : []
          props.onNotice?.(warnings.length ? 'err' : 'ok', warnings.length ? warnings.join('；') : '饮食已保存')
        } catch (failure) { fail(failure) } finally { setBusy('') }
      }

      const deleteMeal = async (meal) => {
        if (typeof window !== 'undefined' && typeof window.confirm === 'function' && !window.confirm('确定删除这条饮食记录吗？')) return
        setBusy('delete-' + meal.id)
        try {
          const result = await api('meal.delete', { personId, mealId: meal.id })
          setData(result.state)
          props.onNotice?.('ok', '饮食记录已删除')
        } catch (failure) { fail(failure) } finally { setBusy('') }
      }
      const regenerate = async (meal) => {
        setBusy('advice-' + meal.id)
        try {
          const result = await api('meal.advice', { personId, mealId: meal.id })
          setData(result.state)
          props.onNotice?.('ok', '建议已更新')
        } catch (failure) { fail(failure) } finally { setBusy('') }
      }
      const startEdit = (meal) => {
        setDraft({ date: meal.date, mealType: meal.mealType, note: meal.note || '', confidence: meal.confidence || 'medium', uncertainties: meal.uncertainties || [], questions: meal.questions || [], items: (meal.items || []).map((item) => Object.assign({}, emptyItem(), item)) })
        setEditingId(meal.id)
        setError('')
      }
      const openProfile = () => {
        const profile = data?.profile || {}
        setProfileForm({ allergies: (profile.allergies || []).join('，'), restrictions: (profile.restrictions || []).join('，'), goals: (profile.goals || []).join('，'), conditions: (profile.conditions || []).join('，'), notes: profile.notes || '' })
        const retention = data?.retention || {}
        setRetentionForm({ detailDays: Number(retention.detailDays) || 90, photoDays: Number(retention.photoDays) || 30, weeklyWeeks: Number(retention.weeklyWeeks) || 12 })
        setProfileOpen(true)
      }
      const saveProfile = async () => {
        setBusy('profile')
        const split = (value) => String(value || '').split(/[,，;；\n]/).map((part) => part.trim()).filter(Boolean)
        try {
          const state = await api('meal.profile.update', { personId, profile: { allergies: split(profileForm.allergies), restrictions: split(profileForm.restrictions), goals: split(profileForm.goals), conditions: split(profileForm.conditions), notes: profileForm.notes || '' }, retention: retentionForm })
          setData(state)
          setProfileOpen(false)
          props.onNotice?.('ok', '饮食档案与保存周期已更新')
        } catch (failure) { fail(failure) } finally { setBusy('') }
      }
      const weeklyReview = async () => {
        setBusy('weekly')
        try {
          const result = await api('meal.weeklyReview', { personId })
          setData(result.state)
          props.onNotice?.('ok', '本周饮食回顾已生成')
        } catch (failure) { fail(failure) } finally { setBusy('') }
      }

      const renderAdvice = (advice, idPrefix) => h(MealAdviceCard, { advice, idPrefix })

      const inputRow = (label, value, onChange, type) => h(Field, { label }, h(TextInput, { type: type || 'text', value: value === undefined || value === null ? '' : value, onChange: (next) => onChange(type === 'number' ? (next === '' ? 0 : Number(next)) : next) }))
      const draftItemRow = (item, index) => h('div', { key: index, style: Object.assign({}, S.listItem, { padding: '8px 0' }) },
        h('div', { style: { flex: 1, minWidth: 0 } },
          h('div', { style: S.row },
            h('div', { style: { flex: 1 } }, inputRow('食物名称', item.name, (value) => updateItem(index, { name: value }))),
            h('div', { style: { width: 110 } }, inputRow('份量', item.portion, (value) => updateItem(index, { portion: value })))),
          h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: '0 8px' } },
            inputRow('热量下限', item.kcalMin, (value) => updateItem(index, { kcalMin: value }), 'number'),
            inputRow('热量上限', item.kcalMax, (value) => updateItem(index, { kcalMax: value }), 'number'),
            inputRow('蛋白质 g', item.protein, (value) => updateItem(index, { protein: value }), 'number'),
            inputRow('碳水 g', item.carbs, (value) => updateItem(index, { carbs: value }), 'number'),
            inputRow('脂肪 g', item.fat, (value) => updateItem(index, { fat: value }), 'number'),
            inputRow('纤维 g', item.fiber, (value) => updateItem(index, { fiber: value }), 'number'),
            inputRow('钠 mg', item.sodium, (value) => updateItem(index, { sodium: value }), 'number'),
            inputRow('糖 g', item.sugar, (value) => updateItem(index, { sugar: value }), 'number'))),
        draft.items.length > 1 ? h(Button, { small: true, kind: 'danger', onClick: () => removeItem(index) }, '移除') : null)
      const draftEditor = draft ? h('div', { style: S.card },
        h('div', { style: S.cardHead },
          h('div', { style: S.cardTitle }, editingId ? '编辑饮食记录' : draft.draftId ? '核对照片识别结果' : '手动补录饮食'),
          h(Button, { small: true, onClick: () => { setDraft(null); setEditingId('') } }, '放弃')),
        h('div', { style: S.grid3 },
          inputRow('日期', draft.date, (value) => updateDraft({ date: value }), 'date'),
          h(Field, { label: '餐次' }, h('select', { style: S.input, value: draft.mealType, onChange: (event) => updateDraft({ mealType: event.target.value }) }, mealTypes.map((type) => h('option', { key: type.key, value: type.key }, type.label)))),
          inputRow('备注', draft.note, (value) => updateDraft({ note: value }))),
        (draft.questions && draft.questions.length > 0) || (draft.uncertainties && draft.uncertainties.length > 0)
          ? h('div', { style: Object.assign({}, S.muted, { marginTop: 8 }) },
              (draft.questions || []).map((question, index) => h('div', { key: 'q' + index }, '需确认：' + question)),
              (draft.uncertainties || []).map((item, index) => h('div', { key: 'u' + index }, '不确定：' + item)))
          : null,
        h('div', { style: { marginTop: 10 } },
          (draft.items || []).map(draftItemRow),
          h(Button, { small: true, onClick: addItem }, '添加食物')),
        h('div', { style: Object.assign({}, S.muted, { marginTop: 8 }) }, '合计估算：' + draftTotals(draft.items).kcalMin + '–' + draftTotals(draft.items).kcalMax + ' kcal，蛋白质 ' + round(draftTotals(draft.items).protein) + ' g，碳水 ' + round(draftTotals(draft.items).carbs) + ' g，脂肪 ' + round(draftTotals(draft.items).fat) + ' g；估算值可在保存前修正。'),
        h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 10 } },
          h(Button, { kind: 'primary', disabled: busy === 'save', onClick: saveDraft }, busy === 'save' ? '保存中…' : '保存餐食并生成建议'))) : null

      const summaryCard = (windowDays, title) => {
        const summary = data && data.summaries ? data.summaries[windowDays] : null
        if (!summary) return null
        return h('div', { key: windowDays, style: S.stat },
          h('div', { style: S.statLabel }, title),
          h('div', { style: S.statValue }, summary.mealCount + ' 餐'),
          h('div', { style: S.muted }, '日均 ' + Math.round(summary.avgKcalPerDay || 0) + ' kcal · ' + summary.recordedDays + ' 天有记录'))
      }
      const meal = (item) => h('div', { key: item.id, style: S.card },
        h('div', { style: S.cardHead },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } },
            h('strong', null, item.date + ' · ' + (item.mealTypeLabel || item.mealType)),
            h(Chip, { tone: item.confidence === 'low' ? 'warn' : 'idle' }, item.confidence === 'high' ? '识别可信' : item.confidence === 'low' ? '需重点核对' : '估算'),
            item.corrected ? h(Chip, { tone: 'brand' }, '已修正') : null,
            h('span', { style: S.muted }, Math.round(item.totals?.kcalMin || 0) + '–' + Math.round(item.totals?.kcalMax || 0) + ' kcal')),
          h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
            h(Button, { small: true, disabled: Boolean(busy), onClick: () => regenerate(item) }, busy === 'advice-' + item.id ? '生成中…' : '重新生成建议'),
            h(Button, { small: true, onClick: () => startEdit(item) }, '编辑'),
            h(Button, { small: true, kind: 'danger', disabled: Boolean(busy), onClick: () => deleteMeal(item) }, '删除'))),
        h('div', { style: { display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-start' } },
          item.photoUrl ? h('img', { src: item.photoUrl, alt: '餐食照片', style: { width: 112, height: 112, objectFit: 'cover', borderRadius: 8, border: '1px solid ' + C.border } }) : null,
          h('div', { style: { flex: 1, minWidth: 220 } },
            (item.items || []).map((food, index) => h('div', { key: index, style: Object.assign({}, S.muted, { color: C.text }) }, (food.name || '未命名食物') + (food.portion ? '（' + food.portion + '）' : '') + ' · ' + Math.round(food.kcalMin || 0) + '–' + Math.round(food.kcalMax || 0) + ' kcal')),
            h('div', { style: Object.assign({}, S.muted, { marginTop: 4 }) }, '蛋白质 ' + round(item.totals?.protein) + ' g · 碳水 ' + round(item.totals?.carbs) + ' g · 脂肪 ' + round(item.totals?.fat) + ' g · 钠 ' + Math.round(item.totals?.sodium || 0) + ' mg'),
            item.note ? h('div', { style: Object.assign({}, S.muted, { marginTop: 4 }) }, '备注：' + item.note) : null,
            item.photoExpired ? h('div', { style: Object.assign({}, S.muted, { marginTop: 4 }) }, '照片已按保存周期删除，营养估算仍保留。') : null)),
        renderAdvice(item.advice, 'meal-' + item.id))

      if (loading && !data) return h('div', { style: S.empty }, '正在加载饮食记忆…')
      return h('div', null,
        error ? h('div', { style: S.warnBox }, error) : null,
        h('div', { style: S.card },
          h('div', { style: S.cardHead },
            h('div', { style: S.cardTitle }, '饮食记忆'),
            h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
              h(Button, { small: true, onClick: () => setDraft(blankDraft()) }, '手动补录'),
              h(Button, { small: true, onClick: openProfile }, '档案与保存周期'))),
          h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 10 } },
            summaryCard(7, '近 7 天'), summaryCard(30, '近 30 天'), summaryCard(90, '近 90 天')),
          data?.profile && (data.profile.allergies?.length > 0 || data.profile.restrictions?.length > 0 || data.profile.goals?.length > 0 || data.profile.conditions?.length > 0)
            ? h('div', { style: Object.assign({}, S.muted, { marginTop: 8 }) }, '饮食档案：' + [
                data.profile.allergies?.length ? '过敏 ' + data.profile.allergies.join('、') : '',
                data.profile.restrictions?.length ? '限制 ' + data.profile.restrictions.join('、') : '',
                data.profile.goals?.length ? '目标 ' + data.profile.goals.join('、') : '',
                data.profile.conditions?.length ? '需注意 ' + data.profile.conditions.join('、') : '',
              ].filter(Boolean).join('；'))
            : null,
          h('div', { style: Object.assign({}, S.muted, { marginTop: 8 }) }, '照片识别只生成草稿，核对并保存后才会写入饮食时间线；照片与明细按所设周期自动清理，周汇总与周回顾保留。')),
        profileOpen && profileForm && retentionForm ? h('div', { style: S.card },
          h('div', { style: S.cardTitle, marginBottom: 6 }, '饮食档案与保存周期'),
          h('div', { style: S.grid2 },
            inputRow('过敏原（逗号分隔）', profileForm.allergies, (value) => setProfileForm(Object.assign({}, profileForm, { allergies: value }))),
            inputRow('饮食限制/偏好', profileForm.restrictions, (value) => setProfileForm(Object.assign({}, profileForm, { restrictions: value }))),
            inputRow('饮食目标', profileForm.goals, (value) => setProfileForm(Object.assign({}, profileForm, { goals: value }))),
            inputRow('需要特别注意的情况', profileForm.conditions, (value) => setProfileForm(Object.assign({}, profileForm, { conditions: value })))),
          inputRow('其他备注', profileForm.notes, (value) => setProfileForm(Object.assign({}, profileForm, { notes: value }))),
          h('div', { style: S.grid3 },
            h(Field, { label: '明细保存天数' }, h('select', { style: S.input, value: retentionForm.detailDays, onChange: (event) => setRetentionForm(Object.assign({}, retentionForm, { detailDays: Number(event.target.value) })) }, (data?.retentionOptions?.detailDays || [0, 30, 90, 365]).map((value) => h('option', { key: value, value }, value === 0 ? '不保存明细' : value + ' 天')))),
            h(Field, { label: '照片保存天数' }, h('select', { style: S.input, value: retentionForm.photoDays, onChange: (event) => setRetentionForm(Object.assign({}, retentionForm, { photoDays: Number(event.target.value) })) }, (data?.retentionOptions?.photoDays || [0, 30, 90, 365]).map((value) => h('option', { key: value, value }, value === 0 ? '不保存照片' : value + ' 天')))),
            h(Field, { label: '周汇总保留' }, h('select', { style: S.input, value: retentionForm.weeklyWeeks, onChange: (event) => setRetentionForm(Object.assign({}, retentionForm, { weeklyWeeks: Number(event.target.value) })) }, (data?.retentionOptions?.weeklyWeeks || [4, 12, 26, 52]).map((value) => h('option', { key: value, value }, value + ' 周'))))),
          h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 10 } },
            h(Button, { onClick: () => setProfileOpen(false), disabled: busy === 'profile' }, '取消'),
            h(Button, { kind: 'primary', onClick: saveProfile, disabled: busy === 'profile' }, busy === 'profile' ? '保存中…' : '保存设置'))) : null,
        h('div', { style: S.card },
          h('div', { style: S.cardHead }, h('div', { style: S.cardTitle }, '拍照记录一餐')),
          h('div', { style: S.grid3 },
            h(Field, { label: '餐食照片' }, h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp', onChange: (event) => choosePhoto(event.target.files && event.target.files[0]) })),
            inputRow('日期', upload.date, (value) => setUpload(Object.assign({}, upload, { date: value })), 'date'),
            h(Field, { label: '餐次' }, h('select', { style: S.input, value: upload.mealType, onChange: (event) => setUpload(Object.assign({}, upload, { mealType: event.target.value })) }, mealTypes.map((type) => h('option', { key: type.key, value: type.key }, type.label))))),
          inputRow('备注（可选）', upload.note, (value) => setUpload(Object.assign({}, upload, { note: value }))),
          upload.dataUrl ? h('img', { src: upload.dataUrl, alt: '待识别餐食预览', style: { maxWidth: 180, maxHeight: 180, objectFit: 'cover', borderRadius: 8, marginTop: 8, border: '1px solid ' + C.border } }) : null,
          h('div', { style: { display: 'flex', justifyContent: 'flex-end', marginTop: 10 } },
            h(Button, { kind: 'primary', disabled: busy === 'analyze' || !upload.dataUrl, onClick: analyze }, busy === 'analyze' ? '识别中…' : '开始识别（生成草稿）'))),
        draftEditor,
        data && data.weekly && data.weekly.length > 0 ? h('div', { style: S.card },
          h('div', { style: S.cardHead },
            h('div', { style: S.cardTitle }, '周汇总与饮食回顾'),
            h(Button, { small: true, disabled: busy === 'weekly', onClick: weeklyReview }, busy === 'weekly' ? '生成中…' : '生成本周饮食回顾')),
          data.weekly.slice().reverse().slice(0, 8).map((week) => h('div', { key: week.weekStart, style: Object.assign({}, S.listItem, { flexDirection: 'column', gap: 4 }) },
            h('div', { style: S.row }, h('strong', null, week.weekStart + ' 起一周'), h('span', { style: S.muted }, (week.mealCount || 0) + ' 餐 · 日均约 ' + Math.round(week.avgKcalPerDay || 0) + ' kcal' + (week.highSodiumCount ? ' · 高钠餐 ' + week.highSodiumCount : '') + (week.highSugarCount ? ' · 高糖餐 ' + week.highSugarCount : ''))),
            week.review ? renderAdvice(Object.assign({}, week.review, { disclaimer: week.review.disclaimer || '周回顾为生活方式参考，不能替代医生或注册营养师建议。' }), 'week-' + week.weekStart) : h('div', { style: S.muted }, '本周回顾尚未生成。')))) : null,
        h('div', { style: S.card },
          h('div', { style: S.cardHead },
            h('div', { style: S.cardTitle }, '饮食时间线（' + (data?.meals?.length || 0) + '）'),
            h(Button, { small: true, onClick: load }, '刷新')),
          data && data.meals && data.meals.length > 0 ? data.meals.map(meal) : h('div', { style: S.muted }, '暂无饮食记录。上传照片或手动补录一餐开始记录。')))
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
      const [deepState, setDeepState] = useState(null)
      const [deepError, setDeepError] = useState('')
      const [deepStarting, setDeepStarting] = useState(false)
      const [deepStartError, setDeepStartError] = useState('')
      const [deepConfirm, setDeepConfirm] = useState(null)
      const [deepDismissed, setDeepDismissed] = useState('')
      const [summaryModal, setSummaryModal] = useState(null)
      const noticeTimer = useRef(null)
      const memoryRequestRef = useRef(0)
      const deepRequestRef = useRef(0)
      const deepActiveRef = useRef(null)
      const selectedIdRef = useRef(selectedId)
      const deepAliveRef = useRef(true)

      useEffect(() => {
        deepAliveRef.current = true
        return () => {
          deepAliveRef.current = false
          deepRequestRef.current += 1
        }
      }, [])

      const showNotice = useCallback((kind, text) => {
        setNotice({ kind, text })
        if (noticeTimer.current) clearTimeout(noticeTimer.current)
        noticeTimer.current = setTimeout(() => setNotice(null), 5000)
      }, [])

      const openSummary = useCallback(async () => {
        if (!selectedId) return
        setBusyText('正在生成就医摘要…')
        try {
          const data = await api('summary.export', { personId: selectedId })
          setSummaryModal(data)
        } catch (error) {
          showNotice('err', '生成摘要失败：' + ((error && error.message) || String(error)))
        } finally {
          setBusyText('')
        }
      }, [selectedId, showNotice])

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

      // Deep-analysis state is per member. The request sequence discards stale
      // replies when the member switches, and the previous active id lets us
      // detect a real active -> done/error transition (never on first load).
      const loadDeep = useCallback(async (personId) => {
        if (!personId) {
          deepRequestRef.current += 1
          deepActiveRef.current = null
          setDeepState(null)
          setDeepError('')
          return null
        }
        // A slow reply for a previous member must never overwrite the panel.
        if (selectedIdRef.current !== personId) return null
        const seq = deepRequestRef.current + 1
        deepRequestRef.current = seq
        try {
          const data = await api('deepAnalysis.state', { personId })
          if (seq !== deepRequestRef.current || deepAliveRef.current === false) return null
          const nextActive = data && data.active && typeof data.active === 'object' ? data.active : null
          const nextActiveId = (nextActive ? String(nextActive.id || '') : '')
            || (data && data.latest && data.latest.status === 'running' ? String(data.latest.id || '') : '')
          const previousActiveId = deepActiveRef.current
          if (previousActiveId && nextActiveId !== previousActiveId) {
            let finished = null
            if (data && data.latest && data.latest.id === previousActiveId) finished = data.latest
            if (!finished && data && Array.isArray(data.history)) finished = data.history.find((item) => item && item.id === previousActiveId) || null
            const finishedStatus = finished && finished.status ? finished.status : ''
            if (finishedStatus === 'done') {
              const duration = deepFormatDuration(deepViewDurationMs(finished))
              showNotice('ok', '深度分析已完成' + (duration ? ' · 用时 ' + duration : ''))
            } else if (finishedStatus === 'error') {
              showNotice('err', '深度分析未完成：' + deepErrorInfo(finished.error).title)
            }
          }
          deepActiveRef.current = nextActiveId || null
          setDeepState(data || null)
          setDeepError('')
          return data
        } catch (error) {
          if (seq !== deepRequestRef.current || deepAliveRef.current === false) return null
          setDeepError((error && error.message) || String(error))
          return null
        }
      }, [showNotice])

      const refreshMemoryAndDeep = useCallback(async (personId) => {
        if (!personId) return null
        const memoryData = await loadMemory(personId)
        if (selectedIdRef.current === personId) void loadDeep(personId)
        return memoryData
      }, [loadMemory, loadDeep])

      /** Apply a state returned by a mutation (capture/update/delete/refresh/feedback) directly. */
      const applyMemoryState = useCallback((nextState, personId) => {
        if (!nextState || typeof nextState !== 'object' || !personId) return false
        if (nextState.personId && nextState.personId !== personId) return false
        memoryRequestRef.current += 1
        setMemory(nextState)
        setMemoryError('')
        if (selectedIdRef.current === personId) void loadDeep(personId)
        return true
      }, [loadDeep])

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

      // Switching members resets deep-analysis state immediately and invalidates
      // any in-flight state response (the run itself keeps going server-side).
      useEffect(() => {
        selectedIdRef.current = selectedId
        deepRequestRef.current += 1
        deepActiveRef.current = null
        setDeepState(null)
        setDeepError('')
        setDeepStarting(false)
        setDeepStartError('')
        setDeepConfirm(null)
        setDeepDismissed('')
        if (selectedId) void loadDeep(selectedId)
      }, [selectedId, loadDeep])

      const deepRunningId = deepState && deepState.active && deepState.active.id
        ? String(deepState.active.id)
        : deepState && deepState.latest && deepState.latest.status === 'running' ? String(deepState.latest.id || '') : ''

      useEffect(() => {
        if (!selectedId || !deepRunningId) return
        let cancelled = false
        let inFlight = false
        let ticks = 0
        const timer = setInterval(() => {
          if (cancelled || inFlight) return
          ticks += 1
          // Background-friendly polling: 2 s while visible, ~6 s while hidden.
          if (typeof document !== 'undefined' && document.hidden && ticks % 3 !== 0) return
          inFlight = true
          Promise.resolve(loadDeep(selectedId)).catch(() => {}).finally(() => { inFlight = false })
        }, 2000)
        return () => {
          cancelled = true
          clearInterval(timer)
        }
      }, [selectedId, deepRunningId, loadDeep])

      // When the automatic fast evaluation finishes, its suggestion may change;
      // refresh the deep state without waiting for another mutation.
      const previousAnalysisStatusRef = useRef('')
      useEffect(() => {
        const previous = previousAnalysisStatusRef.current
        previousAnalysisStatusRef.current = analysisStatus
        if (!selectedId) return
        if ((previous === 'pending' || previous === 'running') && (analysisStatus === 'done' || analysisStatus === 'error')) {
          void loadDeep(selectedId)
        }
      }, [analysisStatus, selectedId, loadDeep])

      const refreshAll = useCallback(async () => {
        const data = await loadState()
        if (selectedId) await Promise.all([loadDetail(selectedId), loadMemory(selectedId), loadDeep(selectedId)])
        return data
      }, [loadState, loadDetail, loadMemory, loadDeep, selectedId])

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

      // ------------------------------------------------- deep action flows
      const deepReady = useCallback(() => {
        if (!selectedId) return false
        if (!deepState) {
          showNotice('err', deepError ? '深度分析状态加载失败：' + deepError : '深度分析状态仍在加载，请稍候再试')
          return false
        }
        if (deepState.available === false) {
          showNotice('err', deepState.unavailableReason || '当前无法使用深度分析（没有可用的 Agent 服务或模型不支持工具调用）')
          return false
        }
        return true
      }, [selectedId, deepState, deepError, showNotice])

      const openDeepFor = useCallback((focus, target, fromNudge) => {
        if (!deepReady()) return
        if (deepState.active) {
          setTab('deep')
          return
        }
        const wantedTarget = deepNormalizeTarget(target)
        const latest = deepState.latest
        if (deepLatestMatchesTarget(latest, wantedTarget)) {
          setTab('deep')
          return
        }
        const suggestion = deepState.suggestion && typeof deepState.suggestion === 'object' ? deepState.suggestion : null
        const reason = fromNudge && suggestion && suggestion.recommended === true
          ? { kind: 'suggestion', reasons: asArray(suggestion.reasons) }
          : { kind: 'manual' }
        setDeepStartError('')
        setDeepConfirm({
          focus: focus === 'advice' || focus === 'hypotheses' ? focus : 'all',
          target: wantedTarget,
          reason,
          force: Boolean(latest && latest.status === 'done'),
        })
      }, [deepReady, deepState])

      const requestDeepRerun = useCallback((focus, target) => {
        if (!deepReady()) return
        if (deepState.active) {
          setTab('deep')
          return
        }
        const latest = deepState.latest
        setDeepStartError('')
        setDeepConfirm({
          focus: focus === 'advice' || focus === 'hypotheses' ? focus : 'all',
          target: deepNormalizeTarget(target),
          reason: { kind: 'manual' },
          force: Boolean(latest && latest.status === 'done'),
        })
      }, [deepReady, deepState])

      const startDeep = useCallback(async () => {
        const request = deepConfirm
        if (!request || !selectedId || deepStarting) return
        const personId = selectedId
        setDeepStarting(true)
        setDeepStartError('')
        try {
          const payload = { personId, target: request.target, focus: request.focus, reason: request.reason }
          if (request.force) payload.force = true
          const data = await api('deepAnalysis.start', payload)
          if (!deepAliveRef.current || selectedIdRef.current !== personId) return
          const analysis = data && data.analysis && typeof data.analysis === 'object' ? data.analysis : null
          if (!analysis) throw new Error('插件未返回分析结果')
          setDeepConfirm(null)
          setDeepStartError('')
          deepActiveRef.current = analysis.status === 'running' ? String(analysis.id || '') || null : null
          setDeepState((current) => {
            if (!current) return current
            const next = Object.assign({}, current)
            if (analysis.status === 'running') {
              next.active = analysis
            } else {
              next.active = null
              next.latest = analysis
            }
            return next
          })
          setTab('deep')
          if (analysis.status === 'done') {
            const duration = deepFormatDuration(deepViewDurationMs(analysis))
            showNotice('ok', '深度分析已完成' + (duration ? ' · 用时 ' + duration : ''))
          } else if (analysis.status === 'error') {
            showNotice('err', '深度分析未完成：' + deepErrorInfo(analysis.error).title)
          }
          void loadDeep(personId)
        } catch (error) {
          if (!deepAliveRef.current || selectedIdRef.current !== personId) return
          const message = (error && error.message) || String(error)
          setDeepStartError(message)
          showNotice('err', '无法开始深度分析：' + message)
          void loadDeep(personId)
        } finally {
          if (deepAliveRef.current && selectedIdRef.current === personId) setDeepStarting(false)
        }
      }, [deepConfirm, selectedId, deepStarting, showNotice, loadDeep])

      const cancelDeep = useCallback(async (analysisId) => {
        if (!selectedId || !analysisId) return false
        const personId = selectedId
        try {
          const data = await api('deepAnalysis.cancel', { personId, analysisId })
          if (!deepAliveRef.current || selectedIdRef.current !== personId) return false
          const analysis = data && data.analysis && typeof data.analysis === 'object' ? data.analysis : null
          const stillRunning = Boolean(analysis && analysis.status === 'running')
          if (!stillRunning) {
            deepActiveRef.current = null
            if (analysis) {
              setDeepState((current) => {
                if (!current) return current
                const next = Object.assign({}, current)
                if (current.active && current.active.id === analysis.id) next.active = null
                if (!current.active || current.active.id === analysis.id) next.latest = analysis
                return next
              })
            }
          }
          await loadDeep(personId)
          if (!deepAliveRef.current || selectedIdRef.current !== personId) return true
          if (stillRunning) {
            showNotice('err', '停止请求已发送，分析仍在收尾，请稍候…')
            return false
          }
          showNotice('ok', analysis && analysis.status === 'done' ? '深度分析已完成' : '已停止深度分析，未保存结论')
          return true
        } catch (error) {
          if (deepAliveRef.current && selectedIdRef.current === personId) showNotice('err', '停止分析失败：' + ((error && error.message) || String(error)))
          return false
        }
      }, [selectedId, loadDeep, showNotice])

      const openDeepSource = useCallback((kind) => {
        setTab(kind === 'memory' ? 'memory' : 'history')
      }, [])

      const askDeleteDeep = useCallback((summary) => {
        if (!selectedId || !summary || !summary.id) return
        const personId = selectedId
        setConfirm({
          title: '删除深度分析记录',
          text: '确定删除 ' + (formatStamp(summary.createdAt) || '这次') + ' 的深度分析吗？删除后不可恢复；不会影响健康记录、快速建议或假设反馈。',
          onConfirm: async () => {
            setConfirm(null)
            try {
              await api('deepAnalysis.delete', { personId, analysisId: summary.id })
              if (deepAliveRef.current && selectedIdRef.current === personId) {
                await loadDeep(personId)
                showNotice('ok', '已删除这条深度分析记录')
              }
            } catch (error) {
              if (deepAliveRef.current) showNotice('err', '删除失败：' + ((error && error.message) || String(error)))
            }
          },
        })
      }, [selectedId, loadDeep, showNotice])

      const person = detail && detail.person
      const advice = detail && detail.advice
      const modelText = view.model && view.model.model ? `${view.model.provider} / ${view.model.model}${view.model.imageSupported === false ? '（不支持图片）' : ''}` : view.model && view.model.error ? view.model.error : '—'
      const scopedMemory = memory && (!memory.personId || memory.personId === (person && person.id)) ? memory : null
      const visibleAlerts = scopedMemory ? asArray(scopedMemory.alerts).filter((alert) => alert && typeof alert === 'object') : []
      const deepSuggestion = deepState && deepState.suggestion && typeof deepState.suggestion === 'object' ? deepState.suggestion : null
      const deepNudgeSig = deepState ? [
        person ? person.id : selectedId || '',
        deepRunningId || '',
        deepState.latest ? deepState.latest.id || '' : '',
        deepState.latest ? deepState.latest.status || '' : '',
        deepState.latest && deepState.latest.stale ? 'stale' : '',
        deepState.latest && deepState.latest.staleReason ? deepState.latest.staleReason : '',
        deepState.latest && deepState.latest.evidence && deepState.latest.evidence.hash ? deepState.latest.evidence.hash : '',
        deepSuggestion && deepSuggestion.recommended ? 'rec' : 'no',
        asArray(deepSuggestion && deepSuggestion.reasons).map((reason) => (reason && reason.code) || '').join(','),
      ].join('|') : ''
      const adviceRecords = detail && Array.isArray(detail.records) ? detail.records : []
      let adviceLatestRecord = null
      adviceRecords.forEach((record) => {
        if (!record || !record.id) return
        if (!adviceLatestRecord || String(record.date || '').localeCompare(String(adviceLatestRecord.date || '')) >= 0) adviceLatestRecord = record
      })
      const adviceTarget = adviceLatestRecord ? { kind: 'record', recordId: adviceLatestRecord.id } : { kind: 'person' }
      const tabs = [
        ['overview', '概览'],
        ['followups', '复查提醒'],
        ['comparison', '指标对比'],
        ['meals', '饮食记忆'],
        ['memory', '长期记忆'],
        ['hypotheses', '健康线索'],
        ['history', '历史记录'],
        ['advice', '健康建议'],
        ['deep', '深度分析'],
      ]
      const deepCommonProps = {
        deepState, deepStarting, deepDismissedSig: deepDismissed, deepNudgeSig,
        onDeepDismiss: setDeepDismissed,
        onOpenDeep: () => setTab('deep'),
      }

      let tabContent = null
      if (person) {
        if (tab === 'overview') {
          tabContent = h(OverviewTab, { detail, advice, deepState, today: view.today || '', onOpenTab: setTab, onExportSummary: openSummary })
        } else if (tab === 'followups') {
          tabContent = h(FollowupsTab, { key: person.id, detail, today: view.today || '', onRefresh: refreshAll, onNotice: showNotice, onExport: openSummary })
        } else if (tab === 'comparison') {
          tabContent = h(ComparisonTab, { key: person.id, detail })
        } else if (tab === 'meals') {
          tabContent = h(MealsTab, { key: person.id, personId: person.id, today: view.today || '', onNotice: showNotice })
        } else if (tab === 'memory') {
          tabContent = h(MemoryTab, {
            key: person.id,
            personId: person.id,
            memory: scopedMemory,
            memoryError,
            today: view.today || '',
            onRefresh: () => refreshMemoryAndDeep(person.id),
            onState: (state) => applyMemoryState(state, person.id),
            showNotice,
          })
        } else if (tab === 'hypotheses') {
          tabContent = h(HypothesesTab, Object.assign({
            key: person.id,
            personId: person.id,
            memory: scopedMemory,
            memoryError,
            onRefresh: () => refreshMemoryAndDeep(person.id),
            onState: (state) => applyMemoryState(state, person.id),
            showNotice,
            globalAlerts: true,
            onDeepStart: (fromNudge) => openDeepFor('hypotheses', { kind: 'person' }, fromNudge === true),
          }, deepCommonProps))
        } else if (tab === 'history') {
          tabContent = h(HistoryTab, { detail, onRefresh: refreshAll, onDeleteRecord: deleteRecord, onBusy: setBusyText, onError: (text) => showNotice('err', text) })
        } else if (tab === 'advice') {
          tabContent = h(AdviceTab, Object.assign({
            advice, onRegenerate: regenerate, busy: busyText.length > 0,
            onDeepStart: (fromNudge) => openDeepFor('advice', adviceTarget, fromNudge === true),
          }, deepCommonProps))
        } else if (tab === 'deep') {
          tabContent = h(DeepAnalysisTab, {
            key: person.id,
            person,
            personId: person.id,
            records: detail && Array.isArray(detail.records) ? detail.records : [],
            deepState,
            deepError,
            deepStarting,
            onRefresh: () => loadDeep(person.id),
            onStartNew: () => openDeepFor('all', { kind: 'person' }, false),
            onRerun: requestDeepRerun,
            onCancel: cancelDeep,
            onOpenSource: openDeepSource,
            onDelete: askDeleteDeep,
          })
        }
      }
      return h('div', { style: S.page },
        h('style', null, DEEP_CSS),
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
          person ? h('div', { style: S.tabs, role: 'tablist', 'aria-label': '健康管理分区' },
            tabs.map(([key, label]) => {
              const active = tab === key
              const isDeep = key === 'deep'
              const running = isDeep && Boolean(deepRunningId)
              return h('button', {
                key, id: 'hm-tab-' + key, type: 'button', role: 'tab', tabIndex: active ? 0 : -1,
                'aria-selected': active ? 'true' : 'false', 'aria-controls': 'hm-tabpanel-' + key,
                'aria-label': isDeep ? '深度分析（Agent 模式）' + (running ? '，运行中' : '') : undefined,
                style: Object.assign({}, S.tab(active), isDeep ? { display: 'inline-flex', alignItems: 'center', gap: 5 } : {}),
                onClick: () => setTab(key),
                onKeyDown: (event) => {
                  if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft' && event.key !== 'Home' && event.key !== 'End') return
                  event.preventDefault()
                  const currentIndex = tabs.findIndex((entry) => entry[0] === key)
                  let nextIndex = currentIndex
                  if (event.key === 'ArrowRight') nextIndex = (currentIndex + 1) % tabs.length
                  else if (event.key === 'ArrowLeft') nextIndex = (currentIndex - 1 + tabs.length) % tabs.length
                  else if (event.key === 'Home') nextIndex = 0
                  else if (event.key === 'End') nextIndex = tabs.length - 1
                  const nextKey = tabs[nextIndex][0]
                  setTab(nextKey)
                  if (typeof document !== 'undefined') {
                    try {
                      const node = document.getElementById('hm-tab-' + nextKey)
                      if (node && typeof node.focus === 'function') node.focus()
                    } catch {}
                  }
                },
              },
                running && !deepStarting ? h('span', { 'aria-hidden': true, className: 'hm-deep-breathe', style: { width: 6, height: 6, borderRadius: '50%', background: C.brand, display: 'inline-block', flexShrink: 0 } }) : null,
                isDeep ? h(DeepIcon, { name: 'sparkle', size: 13, style: { color: active ? C.brand : C.sub } }) : null,
                label,
                isDeep ? h('span', { style: { display: 'inline-flex', alignItems: 'center', padding: '0 6px', borderRadius: 999, fontSize: 10, lineHeight: '16px', fontWeight: 600, color: C.brand, background: deepWithAlpha(C.brand, 12), border: '1px solid ' + deepWithAlpha(C.brand, 24), whiteSpace: 'nowrap' } }, 'Agent') : null)
            })) : null,
          h('div', { style: S.scroll },
            h('div', Object.assign({}, S.content, tab === 'deep' ? { maxWidth: 1040 } : {}, person ? { role: 'tabpanel', id: 'hm-tabpanel-' + tab, 'aria-labelledby': 'hm-tab-' + tab } : {}),
              !person ? h('div', { style: S.empty }, view.status === 'loading' ? '加载中…' : '先在左侧添加一个成员，或选择已有成员。')
                : h(React.Fragment, null,
                  visibleAlerts.length > 0 ? h(AlertsBanner, { alerts: visibleAlerts }) : null,
                  tabContent)))),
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
        deepConfirm && person ? h(DeepConfirmDialog, {
          person,
          records: detail && Array.isArray(detail.records) ? detail.records : [],
          memory: scopedMemory,
          target: deepConfirm.target,
          focus: deepConfirm.focus,
          defaultModel: deepState && deepState.model ? deepState.model : view.model,
          latest: deepState ? deepState.latest : null,
          available: deepState ? deepState.available !== false : true,
          unavailableReason: deepState && deepState.unavailableReason ? deepState.unavailableReason : '',
          busy: deepStarting,
          error: deepStartError,
          onClose: () => { if (!deepStarting) { setDeepConfirm(null); setDeepStartError('') } },
          onConfirm: () => { void startDeep() },
        }) : null,
        summaryModal ? h(Modal, { title: '就医摘要', onClose: () => setSummaryModal(null), width: 880 },
          h('div', { style: { display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 } },
            h(Button, { small: true, kind: 'primary', onClick: () => downloadTextFile(summaryModal.filename, summaryModal.markdown, 'text/markdown;charset=utf-8') }, '下载 Markdown'),
            h(Button, { small: true, onClick: () => downloadTextFile(summaryModal.htmlFilename || String(summaryModal.filename || '就医摘要').replace(/\.md$/, '.html'), summaryModal.html, 'text/html;charset=utf-8') }, '下载 HTML'),
            h(Button, { small: true, onClick: () => {
              if (typeof document === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined' || typeof window === 'undefined') return
              const blob = new Blob([summaryModal.html || ''], { type: 'text/html;charset=utf-8' })
              const url = URL.createObjectURL(blob)
              window.open(url, '_blank', 'noopener,noreferrer')
              setTimeout(() => { try { URL.revokeObjectURL(url) } catch {} }, 60000)
            } }, '新窗口打开（可打印为 PDF）')),
          h('div', { style: S.muted, marginBottom: 8 }, '以下为摘要预览。导出文件仅基于本成员已有的健康记录、复查待办与记忆生成，请核对后再带给医生。'),
          h('pre', { style: { margin: 0, padding: 12, borderRadius: 8, border: `1px solid ${C.border}`, background: C.layer2, color: C.text, fontSize: 12, lineHeight: 1.6, whiteSpace: 'pre-wrap', wordBreak: 'break-word', maxHeight: '55vh', overflow: 'auto', fontFamily: 'inherit' } }, summaryModal.markdown || '')) : null,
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
