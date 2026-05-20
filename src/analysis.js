// ─── Metadata ────────────────────────────────────────────────────────────────

export function parseID3Tags(buffer) {
  const view = new DataView(buffer)
  const tags = {}

  // ID3v2 header check: "ID3"
  if (
    view.getUint8(0) !== 0x49 ||
    view.getUint8(1) !== 0x44 ||
    view.getUint8(2) !== 0x33
  ) return tags

  const version = view.getUint8(3)
  tags._id3Version = `2.${version}.${view.getUint8(4)}`

  const tagSize =
    ((view.getUint8(6) & 0x7f) << 21) |
    ((view.getUint8(7) & 0x7f) << 14) |
    ((view.getUint8(8) & 0x7f) << 7) |
    (view.getUint8(9) & 0x7f)

  let offset = 10
  const end = Math.min(tagSize + 10, buffer.byteLength)

  while (offset < end - 10) {
    try {
      let frameId, frameSize
      if (version >= 3) {
        frameId = String.fromCharCode(
          view.getUint8(offset), view.getUint8(offset + 1),
          view.getUint8(offset + 2), view.getUint8(offset + 3)
        )
        frameSize = view.getUint32(offset + 4)
        offset += 10
      } else {
        frameId = String.fromCharCode(
          view.getUint8(offset), view.getUint8(offset + 1), view.getUint8(offset + 2)
        )
        frameSize =
          (view.getUint8(offset + 3) << 16) |
          (view.getUint8(offset + 4) << 8) |
          view.getUint8(offset + 5)
        offset += 6
      }

      if (!frameId.trim() || frameId[0] === '\0' || frameSize === 0 || frameSize > 500000) break

      const raw = new Uint8Array(buffer, offset, Math.min(frameSize, end - offset))

      if (frameId[0] === 'T') {
        const enc = raw[0]
        let text = ''
        if (enc === 0 || enc === 3) {
          text = new TextDecoder('utf-8').decode(raw.slice(1))
        } else {
          text = new TextDecoder('utf-16le').decode(raw.slice(3))
        }
        text = text.replace(/\0/g, '').trim()
        if (text) tags[frameId] = text
      } else if (frameId === 'COMM') {
        const enc = raw[0]
        const data = raw.slice(4)
        const text = new TextDecoder('utf-8').decode(data).replace(/\0/g, '').trim()
        if (text) tags.COMM = text
      } else if (frameId === 'APIC') {
        tags.APIC = '[Embedded image]'
      } else if (frameId === 'GEOB') {
        tags.GEOB = '[General encapsulated object]'
      }

      offset += frameSize
    } catch {
      break
    }
  }

  return tags
}

export function checkC2PA(buffer) {
  const bytes = new Uint8Array(buffer)
  const markers = []
  const limit = Math.min(bytes.length - 4, 200000)

  const patterns = [
    { label: 'C2PA Content Credentials', seq: [0x63, 0x32, 0x70, 0x61] },
    { label: 'CAI Manifest', seq: [0x43, 0x41, 0x49, 0x20] },
    { label: 'JUMBF Box', seq: [0x6A, 0x75, 0x6D, 0x62] },
    { label: 'XMP Metadata', seq: [0x3C, 0x78, 0x3A, 0x78] },
  ]

  for (let i = 0; i < limit; i++) {
    for (const p of patterns) {
      if (bytes[i] === p.seq[0] && bytes[i+1] === p.seq[1] &&
          bytes[i+2] === p.seq[2] && bytes[i+3] === p.seq[3]) {
        markers.push({ type: p.label, offset: `0x${i.toString(16).toUpperCase()}` })
      }
    }
  }

  return markers
}

// ─── Spectral Analysis ───────────────────────────────────────────────────────

export async function analyzeSpectral(audioBuffer, onProgress) {
  const ch = audioBuffer.getChannelData(0)
  const sr = audioBuffer.sampleRate
  const frameSize = 2048
  const hop = 1024
  const total = Math.floor((ch.length - frameSize) / hop)

  const rmsArr = []
  const zcrArr = []
  const silenceGaps = []
  let inSilence = false
  let silenceStart = 0

  for (let i = 0; i < total; i++) {
    const s = i * hop
    let sumSq = 0, zcr = 0
    for (let j = 0; j < frameSize; j++) {
      const v = ch[s + j]
      sumSq += v * v
      if (j > 0 && ((ch[s+j] >= 0) !== (ch[s+j-1] >= 0))) zcr++
    }
    const rms = Math.sqrt(sumSq / frameSize)
    rmsArr.push(rms)
    zcrArr.push(zcr / frameSize)

    const t = s / sr
    if (rms < 0.0008) {
      if (!inSilence) { inSilence = true; silenceStart = t }
    } else {
      if (inSilence) {
        const dur = t - silenceStart
        if (dur > 0.04) silenceGaps.push({ start: +silenceStart.toFixed(3), duration: +dur.toFixed(3) })
        inSilence = false
      }
    }

    if (onProgress && i % 500 === 0) {
      onProgress(i / total)
      await new Promise(r => setTimeout(r, 0))
    }
  }

  const nonSilent = rmsArr.filter(r => r > 0.0008).sort((a, b) => a - b)
  let dynamicRangeDb = 0
  if (nonSilent.length > 20) {
    const lo = nonSilent[Math.floor(nonSilent.length * 0.05)]
    const hi = nonSilent[Math.floor(nonSilent.length * 0.95)]
    dynamicRangeDb = hi > 0 ? +(20 * Math.log10(hi / Math.max(lo, 1e-6))).toFixed(1) : 0
  }

  const avgRMS = rmsArr.reduce((a, b) => a + b, 0) / rmsArr.length
  const rmsVar = rmsArr.reduce((a, v) => a + (v - avgRMS) ** 2, 0) / rmsArr.length
  const spectralFlatness = +Math.max(0, 1 - Math.sqrt(rmsVar) / Math.max(avgRMS, 1e-6)).toFixed(4)

  const silenceRegularity = calcRegularity(silenceGaps.map(g => g.duration))

  const avgZCR = zcrArr.reduce((a, b) => a + b, 0) / zcrArr.length

  return {
    dynamicRangeDb,
    spectralFlatness,
    avgRMS: +avgRMS.toFixed(6),
    avgZCR: +avgZCR.toFixed(4),
    silenceGaps: silenceGaps.slice(0, 30),
    silenceGapCount: silenceGaps.length,
    silenceRegularity: +silenceRegularity.toFixed(3),
    rmsProfile: downsample(rmsArr, 300),
  }
}

function downsample(arr, n) {
  const step = Math.max(1, Math.floor(arr.length / n))
  const out = []
  for (let i = 0; i < arr.length; i += step) out.push(arr[i])
  return out
}

// ─── FFT-based frequency analysis via OfflineAudioContext ────────────────────

export async function analyzeFrequencies(audioBuffer, onProgress) {
  const sr = audioBuffer.sampleRate
  const fftSize = 2048
  const binWidth = sr / fftSize
  const analysisDuration = Math.min(audioBuffer.duration, 60)
  const frameInterval = 0.2  // every 200ms
  const frameCount = Math.floor(analysisDuration / frameInterval)
  const frameSamples = Math.floor(frameInterval * sr)

  const spectrumAccum = new Float64Array(fftSize / 2)
  const frames = []
  let processed = 0

  for (let fi = 0; fi < frameCount; fi++) {
    const startSample = Math.floor(fi * frameInterval * sr)
    if (startSample + frameSamples > audioBuffer.length) break

    try {
      const ctx = new OfflineAudioContext(1, frameSamples, sr)
      const buf = ctx.createBuffer(1, frameSamples, sr)
      buf.copyToChannel(audioBuffer.getChannelData(0).slice(startSample, startSample + frameSamples), 0)

      const src = ctx.createBufferSource()
      src.buffer = buf
      const analyser = ctx.createAnalyser()
      analyser.fftSize = fftSize
      src.connect(analyser)
      analyser.connect(ctx.destination)
      src.start(0)

      await ctx.startRendering()

      const fd = new Uint8Array(analyser.frequencyBinCount)
      analyser.getByteFrequencyData(fd)

      for (let i = 0; i < fd.length; i++) spectrumAccum[i] += fd[i]

      if (frames.length < 60) frames.push(Array.from(fd))
      processed++
    } catch { /* skip bad frames */ }

    if (onProgress && fi % 5 === 0) {
      onProgress(fi / frameCount)
      await new Promise(r => setTimeout(r, 0))
    }
  }

  if (processed === 0) return null

  const avgSpectrum = Array.from(spectrumAccum).map(v => v / processed)

  const bands = analyzeBands(avgSpectrum, binWidth)

  return { avgSpectrum, frames, bands, binWidth, sampleRate: sr }
}

function analyzeBands(spectrum, binWidth) {
  const defs = [
    { name: 'Sub Bass',   min: 20,   max: 60   },
    { name: 'Bass',       min: 60,   max: 250  },
    { name: 'Low Mid',    min: 250,  max: 500  },
    { name: 'Mid',        min: 500,  max: 2000 },
    { name: 'Upper Mid',  min: 2000, max: 4000 },
    { name: 'Presence',   min: 4000, max: 6000 },
    { name: 'Brilliance', min: 6000, max: 10000 },
    { name: 'Air',        min: 10000, max: 20000 },
  ]

  return defs.map(b => {
    const s = Math.floor(b.min / binWidth)
    const e = Math.min(Math.floor(b.max / binWidth), spectrum.length - 1)
    const slice = spectrum.slice(s, e + 1)
    const avg = slice.length ? slice.reduce((a, v) => a + v, 0) / slice.length : 0
    return { ...b, energy: +avg.toFixed(2) }
  })
}

// ─── Prosody Analysis ────────────────────────────────────────────────────────

export async function analyzeProsody(audioBuffer, onProgress) {
  const ch = audioBuffer.getChannelData(0)
  const sr = audioBuffer.sampleRate
  const frameSize = 4096
  const hop = 2048
  const total = Math.floor((ch.length - frameSize) / hop)

  const pitches = []
  const energies = []

  for (let i = 0; i < Math.min(total, 600); i++) {
    const s = i * hop
    const frame = ch.slice(s, s + frameSize)
    const rms = Math.sqrt(frame.reduce((a, v) => a + v * v, 0) / frameSize)
    energies.push(rms)

    if (rms > 0.003) {
      const p = estimatePitch(frame, sr)
      if (p > 0) pitches.push(p)
    }

    if (onProgress && i % 100 === 0) {
      onProgress(i / Math.min(total, 600))
      await new Promise(r => setTimeout(r, 0))
    }
  }

  const pitchMean = pitches.length
    ? pitches.reduce((a, b) => a + b, 0) / pitches.length
    : 0
  const pitchStd = pitches.length
    ? Math.sqrt(pitches.reduce((a, v) => a + (v - pitchMean) ** 2, 0) / pitches.length)
    : 0
  const pitchCV = pitchMean > 0 ? pitchStd / pitchMean : 0

  const energyMean = energies.reduce((a, b) => a + b, 0) / Math.max(energies.length, 1)
  const energyStd = Math.sqrt(
    energies.reduce((a, v) => a + (v - energyMean) ** 2, 0) / Math.max(energies.length, 1)
  )
  const energyCV = energyMean > 0 ? energyStd / energyMean : 0

  return {
    pitchMean: +pitchMean.toFixed(1),
    pitchStd: +pitchStd.toFixed(1),
    pitchCV: +pitchCV.toFixed(4),
    pitchSamples: pitches.length,
    energyCV: +energyCV.toFixed(4),
    pitchProfile: downsample(pitches, 120),
    energyProfile: downsample(energies, 200),
    naturalness: +Math.min(1, pitchCV * 4).toFixed(3),
  }
}

function estimatePitch(frame, sr) {
  const minP = Math.floor(sr / 500)
  const maxP = Math.floor(sr / 60)
  let best = 0, bestCorr = 0

  let norm = 0
  for (let i = 0; i < frame.length; i++) norm += frame[i] * frame[i]
  if (norm < 1e-8) return 0

  for (let p = minP; p < Math.min(maxP, frame.length >> 1); p++) {
    let corr = 0
    for (let i = 0; i < frame.length - p; i++) corr += frame[i] * frame[i + p]
    const nc = corr / norm
    if (nc > bestCorr) { bestCorr = nc; best = p }
  }

  return bestCorr > 0.25 && best > 0 ? +(sr / best).toFixed(1) : 0
}

// ─── AI Score ────────────────────────────────────────────────────────────────

const AI_TOOL_KEYWORDS = [
  'elevenlabs', 'openai', 'azure cognitive', 'amazon polly', 'google text',
  'bark', 'coqui', 'tortoise', 'vall-e', 'voicebox', 'resemble',
  'speechify', 'murf', 'descript', 'play.ht', 'lovo', 'synthesys',
  'naturalreaders', 'balabolka', 'festival', 'espeak', 'festival'
]

export function computeAIScore(spectral, freq, prosody, metadata, c2pa) {
  const signals = []

  // 1 – Dynamic range
  const dr = spectral.dynamicRangeDb
  if (dr < 6)       signals.push({ id:'dr', name:'Dynamic Range', score:0.92, weight:0.22, label:'Extreme compression – strongly indicates AI', flagged:true })
  else if (dr < 12) signals.push({ id:'dr', name:'Dynamic Range', score:0.65, weight:0.22, label:`${dr} dB – below typical human speech (15–30 dB)`, flagged:true })
  else if (dr < 18) signals.push({ id:'dr', name:'Dynamic Range', score:0.30, weight:0.22, label:`${dr} dB – slightly narrow`, flagged:false })
  else              signals.push({ id:'dr', name:'Dynamic Range', score:0.08, weight:0.22, label:`${dr} dB – natural human range`, flagged:false })

  // 2 – Silence regularity
  const sr = spectral.silenceRegularity
  const sc = spectral.silenceGapCount
  if (sr > 0.82 && sc > 4) signals.push({ id:'silence', name:'Pause Regularity', score:0.88, weight:0.18, label:'Unnaturally metronomic pause pattern', flagged:true })
  else if (sr > 0.60 && sc > 2) signals.push({ id:'silence', name:'Pause Regularity', score:0.50, weight:0.18, label:'Moderately regular pauses', flagged:true })
  else signals.push({ id:'silence', name:'Pause Regularity', score:0.12, weight:0.18, label:'Natural irregular pauses', flagged:false })

  // 3 – Pitch variation
  if (prosody) {
    const pCV = prosody.pitchCV
    if (pCV < 0.05)       signals.push({ id:'pitch', name:'Pitch Variation', score:0.90, weight:0.25, label:'Near-zero pitch variance – robotic monotone', flagged:true })
    else if (pCV < 0.10)  signals.push({ id:'pitch', name:'Pitch Variation', score:0.60, weight:0.25, label:'Very limited pitch range', flagged:true })
    else if (pCV < 0.18)  signals.push({ id:'pitch', name:'Pitch Variation', score:0.30, weight:0.25, label:'Narrow but plausible pitch range', flagged:false })
    else                  signals.push({ id:'pitch', name:'Pitch Variation', score:0.08, weight:0.25, label:'Natural expressive pitch variation', flagged:false })
  }

  // 4 – Spectral flatness
  const sf = spectral.spectralFlatness
  if (sf > 0.75)      signals.push({ id:'flat', name:'Spectral Uniformity', score:0.80, weight:0.14, label:'Suspiciously flat frequency profile', flagged:true })
  else if (sf > 0.55) signals.push({ id:'flat', name:'Spectral Uniformity', score:0.45, weight:0.14, label:'Somewhat homogeneous spectrum', flagged:false })
  else                signals.push({ id:'flat', name:'Spectral Uniformity', score:0.10, weight:0.14, label:'Natural frequency variation', flagged:false })

  // 5 – AI frequency fingerprint (8–12 kHz band)
  if (freq && freq.bands) {
    const brilliance = freq.bands.find(b => b.name === 'Brilliance')
    const air = freq.bands.find(b => b.name === 'Air')
    if (brilliance && air) {
      const ratio = air.energy > 0 ? brilliance.energy / air.energy : 1
      if (ratio > 3.5) signals.push({ id:'hf', name:'HF Fingerprint (8–12 kHz)', score:0.78, weight:0.12, label:'Elevated 8–12 kHz energy consistent with ElevenLabs/OpenAI TTS', flagged:true })
      else             signals.push({ id:'hf', name:'HF Fingerprint (8–12 kHz)', score:0.15, weight:0.12, label:'Normal high-frequency distribution', flagged:false })
    }
  }

  // 6 – Metadata
  const metaStr = JSON.stringify(metadata).toLowerCase()
  const hasAITool = AI_TOOL_KEYWORDS.some(k => metaStr.includes(k))
  if (hasAITool) {
    signals.push({ id:'meta', name:'AI Tool in Metadata', score:1.0, weight:0.60, label:'AI generation software identified in file metadata', flagged:true, critical:true })
  } else if (c2pa && c2pa.length > 0) {
    signals.push({ id:'meta', name:'C2PA Credential Found', score:0.5, weight:0.10, label:'C2PA content credential detected – inspect provenance', flagged:true })
  } else if (Object.keys(metadata).length === 0) {
    signals.push({ id:'meta', name:'Metadata Absent', score:0.35, weight:0.06, label:'No embedded metadata – common in AI-generated files', flagged:false })
  } else {
    signals.push({ id:'meta', name:'Metadata Present', score:0.05, weight:0.06, label:'Standard metadata embedded', flagged:false })
  }

  const totalW = signals.reduce((a, s) => a + s.weight, 0)
  const weighted = signals.reduce((a, s) => a + s.score * s.weight, 0) / totalW
  const hasCritical = signals.some(s => s.critical && s.score > 0.9)

  let verdict, confidence
  if (hasCritical || weighted > 0.72) {
    verdict = 'AI_GENERATED'
    confidence = Math.min(97, Math.round(weighted * 100 + (hasCritical ? 15 : 0)))
  } else if (weighted > 0.42) {
    verdict = 'INCONCLUSIVE'
    confidence = Math.round(40 + Math.abs(weighted - 0.5) * 120)
  } else {
    verdict = 'HUMAN'
    confidence = Math.min(96, Math.round((1 - weighted) * 108))
  }

  return { verdict, confidence, signals, overallScore: +weighted.toFixed(4) }
}

// ─── Report generation ───────────────────────────────────────────────────────

export function generateTextReport(r) {
  const sep = '─'.repeat(60)
  const lines = [
    'AUDIOVERIFY — AI AUDIO DETECTION REPORT',
    sep,
    `File        : ${r.file.name}`,
    `Analyzed    : ${new Date(r.timestamp).toLocaleString()}`,
    `Size        : ${(r.file.size / 1024).toFixed(1)} KB`,
    `Duration    : ${r.file.duration.toFixed(2)}s`,
    `Sample Rate : ${r.file.sampleRate} Hz`,
    `Channels    : ${r.file.channels}`,
    sep,
    `VERDICT: ${r.aiScore.verdict.replace('_', ' ')}`,
    `Confidence  : ${r.aiScore.confidence}%`,
    sep,
    'SIGNAL BREAKDOWN',
    ...r.aiScore.signals.map(s =>
      `  ${s.name.padEnd(28)} ${(s.score * 100).toFixed(0).padStart(3)}%  ${s.label}`
    ),
    sep,
    'METADATA',
    Object.keys(r.metadata).length
      ? Object.entries(r.metadata).map(([k, v]) => `  ${k}: ${v}`).join('\n')
      : '  (none found)',
    sep,
    'C2PA / CONTENT CREDENTIALS',
    r.c2paMarkers.length
      ? r.c2paMarkers.map(m => `  ${m.type} @ offset ${m.offset}`).join('\n')
      : '  No C2PA markers detected',
    sep,
    'SPECTRAL DATA',
    `  Dynamic Range  : ${r.spectral.dynamicRangeDb} dB`,
    `  Spectral Flat. : ${r.spectral.spectralFlatness}`,
    `  Avg RMS        : ${r.spectral.avgRMS}`,
    `  Silence Gaps   : ${r.spectral.silenceGapCount} detected`,
    `  Silence Regularity: ${(r.spectral.silenceRegularity * 100).toFixed(1)}%`,
    sep,
    'PROSODY DATA',
    `  Mean Pitch  : ${r.prosody?.pitchMean ?? 'N/A'} Hz`,
    `  Pitch StdDev: ${r.prosody?.pitchStd ?? 'N/A'} Hz`,
    `  Pitch CV    : ${r.prosody?.pitchCV ?? 'N/A'} (lower = more robotic)`,
    `  Energy CV   : ${r.prosody?.energyCV ?? 'N/A'}`,
    sep,
    'Privacy: All analysis performed locally. No audio transmitted.',
    sep,
  ]
  return lines.join('\n')
}

export function generateSummary(r) {
  const v = r.aiScore.verdict === 'AI_GENERATED' ? 'AI Generated'
    : r.aiScore.verdict === 'HUMAN' ? 'Human' : 'Inconclusive'
  return `AudioVerify Report — ${r.file.name}\n` +
    `Verdict: ${v} (${r.aiScore.confidence}% confidence)\n` +
    `Dynamic Range: ${r.spectral.dynamicRangeDb} dB | ` +
    `Pitch CV: ${r.prosody?.pitchCV ?? 'N/A'} | ` +
    `Silence Regularity: ${(r.spectral.silenceRegularity * 100).toFixed(0)}%\n` +
    `Analyzed: ${new Date(r.timestamp).toLocaleString()}`
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function calcRegularity(values) {
  if (values.length < 3) return 0
  const mean = values.reduce((a, b) => a + b, 0) / values.length
  const variance = values.reduce((a, v) => a + (v - mean) ** 2, 0) / values.length
  const cv = mean > 0 ? Math.sqrt(variance) / mean : 1
  return Math.max(0, 1 - Math.min(1, cv * 1.5))
}

export function formatDuration(secs) {
  const m = Math.floor(secs / 60)
  const s = Math.floor(secs % 60)
  return `${m}:${s.toString().padStart(2, '0')}`
}

export function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`
}
