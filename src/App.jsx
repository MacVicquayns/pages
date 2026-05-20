import { useState, useEffect, useRef, useCallback } from 'react'
import {
  parseID3Tags, checkC2PA,
  analyzeSpectral, analyzeFrequencies, analyzeProsody,
  computeAIScore, generateTextReport, generateSummary,
  formatDuration, formatBytes
} from './analysis.js'
import { drawWaveform, drawSpectrogram } from './canvas.js'

const ACCEPT = '.mp3,.wav,.m4a,.ogg,.flac,audio/mpeg,audio/wav,audio/mp4,audio/ogg,audio/flac,audio/x-flac'
const MAX_SIZE = 50 * 1024 * 1024

function sleep(ms) { return new Promise(r => setTimeout(r, ms)) }

// ─── Colour tokens ────────────────────────────────────────────────────────────
const C = {
  bg: '#0D0D0D', bg2: '#141414', bg3: '#1A1A1A', bg4: '#1E1E1E',
  border: '#2A2A2A', border2: '#333333',
  accent: '#00A3FF', accentDim: 'rgba(0,163,255,0.12)',
  danger: '#FF4444', dangerDim: 'rgba(255,68,68,0.12)',
  success: '#00FF88', successDim: 'rgba(0,255,136,0.12)',
  warn: '#FFB800', warnDim: 'rgba(255,184,0,0.12)',
  text: '#FFFFFF', text2: '#AAAAAA', text3: '#555555',
}

const MODULES = [
  { id: 'metadata',   label: 'C2PA & Metadata Scanner' },
  { id: 'spectral',   label: 'Spectral Analysis' },
  { id: 'frequency',  label: 'Frequency Analysis (FFT)' },
  { id: 'prosody',    label: 'Prosody & Pitch Detection' },
  { id: 'signatures', label: 'AI Signature Matching' },
]

// ─── Utilities ────────────────────────────────────────────────────────────────

function verdictColor(v) {
  if (v === 'AI_GENERATED') return C.danger
  if (v === 'HUMAN') return C.success
  return C.warn
}

function verdictBg(v) {
  if (v === 'AI_GENERATED') return C.dangerDim
  if (v === 'HUMAN') return C.successDim
  return C.warnDim
}

function verdictLabel(v) {
  if (v === 'AI_GENERATED') return 'AI GENERATED'
  if (v === 'HUMAN') return 'HUMAN'
  return 'INCONCLUSIVE'
}

// ─── Sub-components ───────────────────────────────────────────────────────────

function Icon({ d, size = 16, stroke = C.text2, fill = 'none', strokeWidth = 1.5 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill={fill}
      stroke={stroke} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round">
      <path d={d} />
    </svg>
  )
}

function PrivacyBadge() {
  return (
    <div style={{
      display: 'flex', alignItems: 'center', gap: 6, padding: '4px 10px',
      background: C.successDim, border: `1px solid ${C.success}22`,
      borderRadius: 20, fontSize: 11, color: C.success, fontWeight: 500,
    }}>
      <svg width={10} height={10} viewBox="0 0 24 24" fill={C.success}>
        <path d="M12 2L3 7v5c0 5.25 3.75 10.15 9 11.35C17.25 22.15 21 17.25 21 12V7L12 2z"/>
      </svg>
      100% LOCAL · NO DATA LEAVES YOUR DEVICE
    </div>
  )
}

function Spinner({ size = 18, color = C.accent }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none"
      stroke={color} strokeWidth={2.5} strokeLinecap="round"
      style={{ animation: 'spin 0.8s linear infinite' }}>
      <circle cx="12" cy="12" r="10" strokeOpacity={0.2}/>
      <path d="M12 2a10 10 0 0 1 10 10" />
    </svg>
  )
}

function ProgressBar({ value, color = C.accent, height = 4, animated = false }) {
  return (
    <div style={{ background: C.bg3, borderRadius: 99, height, overflow: 'hidden' }}>
      <div style={{
        width: `${Math.min(100, value)}%`, height: '100%',
        background: `linear-gradient(90deg, ${color}CC, ${color})`,
        borderRadius: 99,
        transition: animated ? 'none' : 'width 0.4s ease',
        boxShadow: `0 0 6px ${color}66`,
      }} />
    </div>
  )
}

function Card({ children, style }) {
  return (
    <div style={{
      background: C.bg4, border: `1px solid ${C.border}`,
      borderRadius: 10, padding: 20, ...style
    }}>
      {children}
    </div>
  )
}

function Tag({ label, color = C.accent }) {
  return (
    <span style={{
      fontSize: 10, fontWeight: 700, letterSpacing: 1,
      color, background: `${color}18`,
      padding: '2px 7px', borderRadius: 4,
      border: `1px solid ${color}33`,
      fontFamily: 'var(--mono)',
    }}>
      {label}
    </span>
  )
}

// ─── Upload View ─────────────────────────────────────────────────────────────

function UploadView({ onFile, error, onClearError }) {
  const [drag, setDrag] = useState(false)
  const ref = useRef()

  const accept = (file) => {
    onClearError()
    if (!file) return
    if (file.size > MAX_SIZE) {
      onClearError(`File too large: ${formatBytes(file.size)}. Max 50 MB.`); return
    }
    onFile(file)
  }

  return (
    <div style={{ animation: 'slideIn 0.35s ease-out' }}>
      <div
        onDrop={e => { e.preventDefault(); setDrag(false); accept(e.dataTransfer.files[0]) }}
        onDragOver={e => { e.preventDefault(); setDrag(true) }}
        onDragLeave={() => setDrag(false)}
        onClick={() => ref.current.click()}
        style={{
          border: `2px dashed ${drag ? C.accent : C.border2}`,
          borderRadius: 16, padding: '64px 40px', textAlign: 'center',
          cursor: 'pointer', transition: 'all 0.2s',
          background: drag ? C.accentDim : C.bg2,
          position: 'relative', overflow: 'hidden',
        }}
      >
        {drag && (
          <div style={{
            position: 'absolute', inset: 0, background: C.accentDim,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            zIndex: 1,
          }}>
            <span style={{ color: C.accent, fontSize: 24, fontWeight: 700 }}>Drop to Analyze</span>
          </div>
        )}

        <div style={{ marginBottom: 20 }}>
          <svg width={64} height={64} viewBox="0 0 64 64" fill="none" style={{ opacity: 0.6 }}>
            <circle cx={32} cy={32} r={31} stroke={C.accent} strokeWidth={1} strokeDasharray="4 3"/>
            <path d="M20 38 Q32 16 44 38" stroke={C.accent} strokeWidth={1.5} fill="none" strokeLinecap="round"/>
            <path d="M16 42 Q32 10 48 42" stroke={C.accent} strokeWidth={1} strokeOpacity={0.4} fill="none" strokeLinecap="round"/>
            <path d="M24 34 Q32 22 40 34" stroke={C.accent} strokeWidth={2} fill="none" strokeLinecap="round"/>
            <circle cx={32} cy={38} r={2.5} fill={C.accent}/>
          </svg>
        </div>

        <div style={{ fontSize: 20, fontWeight: 600, marginBottom: 8 }}>
          Drop audio file here
        </div>
        <div style={{ color: C.text2, marginBottom: 20 }}>
          or click to browse your files
        </div>

        <div style={{ display: 'flex', gap: 6, justifyContent: 'center', flexWrap: 'wrap', marginBottom: 24 }}>
          {['MP3', 'WAV', 'M4A', 'OGG', 'FLAC'].map(f => (
            <Tag key={f} label={f} color={C.text3} />
          ))}
        </div>

        <div style={{ color: C.text3, fontSize: 12 }}>Maximum file size: 50 MB</div>

        <input ref={ref} type="file" accept={ACCEPT} style={{ display: 'none' }}
          onChange={e => accept(e.target.files[0])} />
      </div>

      {error && (
        <div style={{
          marginTop: 16, padding: '12px 16px', background: C.dangerDim,
          border: `1px solid ${C.danger}44`, borderRadius: 8,
          color: C.danger, fontSize: 13, display: 'flex', alignItems: 'center', gap: 8,
        }}>
          <span>⚠</span> {error}
        </div>
      )}
    </div>
  )
}

// ─── Analyzing View ───────────────────────────────────────────────────────────

function AnalyzingView({ filename, progress, modules }) {
  const [dots, setDots] = useState(0)
  useEffect(() => {
    const t = setInterval(() => setDots(d => (d + 1) % 4), 400)
    return () => clearInterval(t)
  }, [])

  const overall = Object.values(progress).filter(v => v === 'complete').length / modules.length

  return (
    <div style={{ animation: 'slideIn 0.3s ease-out', maxWidth: 560, margin: '0 auto' }}>
      <div style={{ textAlign: 'center', marginBottom: 36 }}>
        <div style={{ position: 'relative', display: 'inline-block', marginBottom: 20 }}>
          <svg width={80} height={80} viewBox="0 0 80 80">
            <circle cx={40} cy={40} r={36} stroke={C.bg3} strokeWidth={3} fill="none"/>
            <circle cx={40} cy={40} r={36} stroke={C.accent} strokeWidth={3} fill="none"
              strokeDasharray={`${2 * Math.PI * 36 * overall} ${2 * Math.PI * 36 * (1-overall)}`}
              strokeDashoffset={2 * Math.PI * 36 * 0.25}
              style={{ transition: 'stroke-dasharray 0.4s ease' }}/>
          </svg>
          <div style={{
            position: 'absolute', inset: 0, display: 'flex', alignItems: 'center',
            justifyContent: 'center', fontSize: 15, fontWeight: 700, color: C.accent,
            fontFamily: 'var(--mono)',
          }}>
            {Math.round(overall * 100)}%
          </div>
        </div>

        <div style={{ fontSize: 22, fontWeight: 700, marginBottom: 6 }}>
          Analyzing{'.'.repeat(dots)}
        </div>
        <div style={{ color: C.text2, fontSize: 13, fontFamily: 'var(--mono)' }}>
          {filename}
        </div>
      </div>

      <ProgressBar value={overall * 100} height={3} />

      <div style={{ marginTop: 28, display: 'flex', flexDirection: 'column', gap: 10 }}>
        {modules.map(m => {
          const state = progress[m.id] || 'pending'
          return (
            <div key={m.id} style={{
              display: 'flex', alignItems: 'center', gap: 14, padding: '12px 16px',
              background: C.bg2, borderRadius: 8,
              border: `1px solid ${state === 'running' ? C.accent + '40' : C.border}`,
              transition: 'all 0.2s',
            }}>
              <div style={{ width: 20, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                {state === 'complete' && (
                  <svg width={18} height={18} viewBox="0 0 24 24" fill="none"
                    stroke={C.success} strokeWidth={2.5} strokeLinecap="round">
                    <circle cx={12} cy={12} r={10}/>
                    <path d="M8 12l3 3 5-6"/>
                  </svg>
                )}
                {state === 'running' && <Spinner size={18} />}
                {state === 'pending' && (
                  <div style={{ width: 8, height: 8, borderRadius: '50%', background: C.border2 }} />
                )}
              </div>
              <div>
                <div style={{
                  fontSize: 13, fontWeight: state === 'running' ? 600 : 400,
                  color: state === 'complete' ? C.text : state === 'running' ? C.accent : C.text3,
                }}>
                  {m.label}
                </div>
              </div>
              {state === 'running' && (
                <div style={{ marginLeft: 'auto' }}>
                  <div style={{ width: 80 }}><ProgressBar value={60} animated /></div>
                </div>
              )}
            </div>
          )
        })}
      </div>

      <div style={{ marginTop: 24, textAlign: 'center', color: C.text3, fontSize: 12 }}>
        Analysis cannot be cancelled — preventing partial reads
      </div>
    </div>
  )
}

// ─── Waveform Panel ───────────────────────────────────────────────────────────

function WaveformPanel({ audioBuffer, silenceGaps, isPlaying, playhead, onToggle, onSeek, showSpec, onToggleSpec, specFrames }) {
  const waveRef = useRef()
  const specRef = useRef()

  useEffect(() => {
    if (!showSpec && waveRef.current && audioBuffer) {
      const flags = (silenceGaps || []).map(g => ({ start: g.start, duration: g.duration }))
      drawWaveform(waveRef.current, audioBuffer, flags, isPlaying ? playhead : -1)
    }
  }, [audioBuffer, silenceGaps, playhead, isPlaying, showSpec])

  useEffect(() => {
    if (showSpec && specRef.current && specFrames) {
      drawSpectrogram(specRef.current, specFrames, specFrames[0]?.length)
    }
  }, [showSpec, specFrames])

  const handleCanvasClick = (e) => {
    if (!audioBuffer) return
    const rect = waveRef.current.getBoundingClientRect()
    const ratio = (e.clientX - rect.left) / rect.width
    onSeek(ratio * audioBuffer.duration)
  }

  return (
    <Card style={{ padding: 0, overflow: 'hidden' }}>
      <div style={{ padding: '12px 16px', borderBottom: `1px solid ${C.border}`, display: 'flex', alignItems: 'center', gap: 12 }}>
        <span style={{ fontSize: 12, fontWeight: 600, color: C.text2, letterSpacing: 0.5, textTransform: 'uppercase' }}>
          Waveform
        </span>
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
          <button
            onClick={onToggleSpec}
            style={{
              fontSize: 11, padding: '3px 10px', borderRadius: 5, fontWeight: 600,
              background: showSpec ? C.accentDim : C.bg3,
              color: showSpec ? C.accent : C.text2,
              border: `1px solid ${showSpec ? C.accent + '44' : C.border}`,
            }}>
            {showSpec ? 'Waveform' : 'Spectrogram'}
          </button>
          {(silenceGaps?.length > 0) && (
            <Tag label={`${silenceGaps.length} GAPS FLAGGED`} color={C.danger} />
          )}
        </div>
      </div>

      <div style={{ position: 'relative', background: C.bg2 }}>
        <canvas
          ref={waveRef}
          width={900} height={120}
          style={{ width: '100%', height: 120, display: showSpec ? 'none' : 'block', cursor: 'pointer' }}
          onClick={handleCanvasClick}
        />
        <canvas
          ref={specRef}
          width={900} height={120}
          style={{ width: '100%', height: 120, display: showSpec ? 'block' : 'none' }}
        />
      </div>

      <div style={{ padding: '12px 16px', display: 'flex', alignItems: 'center', gap: 16 }}>
        <button
          onClick={onToggle}
          style={{
            width: 36, height: 36, borderRadius: '50%',
            background: C.accent, color: '#000', border: 'none',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontSize: 13, fontWeight: 700,
            boxShadow: `0 0 12px ${C.accent}66`,
          }}>
          {isPlaying ? '⏸' : '▶'}
        </button>
        <div style={{ flex: 1 }}>
          <ProgressBar value={audioBuffer ? (playhead / audioBuffer.duration) * 100 : 0} height={3} />
        </div>
        <div style={{ fontFamily: 'var(--mono)', fontSize: 12, color: C.text2, minWidth: 80, textAlign: 'right' }}>
          {formatDuration(playhead)} / {audioBuffer ? formatDuration(audioBuffer.duration) : '0:00'}
        </div>
      </div>
    </Card>
  )
}

// ─── Verdict Banner ───────────────────────────────────────────────────────────

function VerdictBanner({ verdict, confidence, overallScore }) {
  const color = verdictColor(verdict)
  const bg = verdictBg(verdict)
  const label = verdictLabel(verdict)

  return (
    <div style={{
      background: bg, border: `1px solid ${color}33`,
      borderRadius: 12, padding: '28px 32px',
      display: 'flex', alignItems: 'center', gap: 32,
      animation: 'slideIn 0.4s ease-out',
    }}>
      <div style={{ flexShrink: 0 }}>
        <svg width={56} height={56} viewBox="0 0 56 56">
          <circle cx={28} cy={28} r={27} stroke={color} strokeWidth={1.5} fill={`${color}18`}/>
          <circle cx={28} cy={28} r={27} stroke={color} strokeWidth={2.5} fill="none"
            strokeDasharray={`${2 * Math.PI * 27 * confidence / 100} 999`}
            strokeDashoffset={2 * Math.PI * 27 * 0.25}
            style={{ transition: 'stroke-dasharray 1s ease' }}/>
          {verdict === 'AI_GENERATED' && (
            <text x={28} y={33} textAnchor="middle" fill={color} fontSize={18} fontWeight={700} fontFamily="var(--mono)">AI</text>
          )}
          {verdict === 'HUMAN' && (
            <text x={28} y={33} textAnchor="middle" fill={color} fontSize={11} fontWeight={700} fontFamily="var(--mono)">HUM</text>
          )}
          {verdict === 'INCONCLUSIVE' && (
            <text x={28} y={33} textAnchor="middle" fill={color} fontSize={18} fontWeight={700} fontFamily="var(--mono)">?</text>
          )}
        </svg>
      </div>

      <div style={{ flex: 1 }}>
        <div style={{ fontSize: 11, letterSpacing: 2, color, fontWeight: 700, fontFamily: 'var(--mono)', marginBottom: 6 }}>
          VERDICT
        </div>
        <div style={{ fontSize: 36, fontWeight: 800, color, lineHeight: 1, marginBottom: 8, letterSpacing: -0.5 }}>
          {label}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <div style={{ fontSize: 14, color: C.text2 }}>
            Detection confidence:&nbsp;
            <span style={{ color, fontWeight: 700, fontFamily: 'var(--mono)', fontSize: 16 }}>
              {confidence}%
            </span>
          </div>
          <Tag
            label={verdict === 'AI_GENERATED' ? 'HIGH RISK' : verdict === 'HUMAN' ? 'LIKELY AUTHENTIC' : 'MANUAL REVIEW NEEDED'}
            color={color}
          />
        </div>
      </div>

      <div style={{ flexShrink: 0, textAlign: 'right' }}>
        <div style={{ fontSize: 11, color: C.text3, marginBottom: 4, fontFamily: 'var(--mono)' }}>AI SCORE</div>
        <div style={{ fontSize: 40, fontWeight: 800, fontFamily: 'var(--mono)', color }}>
          {Math.round(overallScore * 100)}
        </div>
        <div style={{ fontSize: 10, color: C.text3, fontFamily: 'var(--mono)' }}>/100</div>
      </div>
    </div>
  )
}

// ─── Signal Row ───────────────────────────────────────────────────────────────

function SignalRow({ signal }) {
  const pct = Math.round(signal.score * 100)
  const color = signal.flagged
    ? pct > 70 ? C.danger : C.warn
    : C.success

  return (
    <div style={{
      padding: '12px 16px', borderBottom: `1px solid ${C.border}`,
      display: 'grid', gridTemplateColumns: '180px 1fr 48px',
      alignItems: 'center', gap: 16,
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <div style={{
          width: 6, height: 6, borderRadius: '50%', flexShrink: 0,
          background: signal.flagged ? color : C.success,
          boxShadow: signal.flagged ? `0 0 6px ${color}` : undefined,
        }} />
        <span style={{ fontSize: 12, fontWeight: 500, color: C.text }}>{signal.name}</span>
        {signal.critical && <Tag label="CRITICAL" color={C.danger} />}
      </div>
      <div>
        <ProgressBar value={pct} color={color} height={5} />
        <div style={{ marginTop: 5, fontSize: 11, color: C.text2 }}>{signal.label}</div>
      </div>
      <div style={{ fontFamily: 'var(--mono)', fontSize: 14, fontWeight: 700, color, textAlign: 'right' }}>
        {pct}%
      </div>
    </div>
  )
}

// ─── Technical Report ─────────────────────────────────────────────────────────

function TechnicalReport({ results }) {
  const [open, setOpen] = useState(false)

  const Row = ({ label, value, mono = false, flag = false }) => (
    <div style={{
      display: 'flex', justifyContent: 'space-between', alignItems: 'baseline',
      padding: '6px 0', borderBottom: `1px solid ${C.bg3}`, gap: 12,
    }}>
      <span style={{ fontSize: 11, color: C.text3, fontFamily: 'var(--mono)', flexShrink: 0 }}>{label}</span>
      <span style={{
        fontSize: 12, fontFamily: mono ? 'var(--mono)' : undefined,
        color: flag ? C.danger : C.text2, wordBreak: 'break-all', textAlign: 'right',
      }}>{value}</span>
    </div>
  )

  return (
    <Card>
      <button
        onClick={() => setOpen(o => !o)}
        style={{
          width: '100%', background: 'none', color: C.text,
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          fontSize: 13, fontWeight: 600,
        }}
      >
        <span>Technical Report</span>
        <span style={{ color: C.text3, fontSize: 18, lineHeight: 1 }}>{open ? '−' : '+'}</span>
      </button>

      {open && (
        <div style={{ marginTop: 16, animation: 'fadeIn 0.2s' }}>

          <div style={{ marginBottom: 20 }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: C.accent, letterSpacing: 1, marginBottom: 8, fontFamily: 'var(--mono)' }}>
              FILE INFO
            </div>
            <Row label="filename" value={results.file.name} />
            <Row label="size" value={formatBytes(results.file.size)} mono />
            <Row label="duration" value={`${results.file.duration.toFixed(3)}s (${formatDuration(results.file.duration)})`} mono />
            <Row label="sample_rate" value={`${results.file.sampleRate} Hz`} mono />
            <Row label="channels" value={results.file.channels} mono />
            <Row label="format" value={results.file.type || 'unknown'} mono />
            <Row label="analyzed_at" value={new Date(results.timestamp).toISOString()} mono />
          </div>

          <div style={{ marginBottom: 20 }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: C.accent, letterSpacing: 1, marginBottom: 8, fontFamily: 'var(--mono)' }}>
              EMBEDDED METADATA (ID3)
            </div>
            {Object.keys(results.metadata).length === 0
              ? <div style={{ color: C.text3, fontSize: 12, fontFamily: 'var(--mono)' }}>// no metadata found</div>
              : Object.entries(results.metadata).map(([k, v]) => (
                <Row key={k} label={k} value={v} mono
                  flag={['TIT2','TPE1','COMM','TENC','TSSE'].includes(k) && /ai|synth|tts|generated/i.test(v)} />
              ))
            }
          </div>

          <div style={{ marginBottom: 20 }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: C.accent, letterSpacing: 1, marginBottom: 8, fontFamily: 'var(--mono)' }}>
              C2PA / CONTENT CREDENTIALS
            </div>
            {results.c2paMarkers.length === 0
              ? <div style={{ color: C.text3, fontSize: 12, fontFamily: 'var(--mono)' }}>// no C2PA markers detected</div>
              : results.c2paMarkers.map((m, i) => (
                <Row key={i} label={m.type} value={`offset ${m.offset}`} mono flag />
              ))
            }
          </div>

          <div style={{ marginBottom: 20 }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: C.accent, letterSpacing: 1, marginBottom: 8, fontFamily: 'var(--mono)' }}>
              SPECTRAL METRICS
            </div>
            <Row label="dynamic_range_db" value={`${results.spectral.dynamicRangeDb} dB`} mono flag={results.spectral.dynamicRangeDb < 12} />
            <Row label="spectral_flatness" value={results.spectral.spectralFlatness} mono flag={results.spectral.spectralFlatness > 0.65} />
            <Row label="avg_rms" value={results.spectral.avgRMS} mono />
            <Row label="avg_zcr" value={results.spectral.avgZCR} mono />
            <Row label="silence_gaps" value={results.spectral.silenceGapCount} mono />
            <Row label="silence_regularity" value={`${(results.spectral.silenceRegularity * 100).toFixed(1)}%`} mono flag={results.spectral.silenceRegularity > 0.65} />
          </div>

          {results.spectral.silenceGaps.length > 0 && (
            <div style={{ marginBottom: 20 }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: C.accent, letterSpacing: 1, marginBottom: 8, fontFamily: 'var(--mono)' }}>
                SILENCE GAP LIST (first {Math.min(20, results.spectral.silenceGaps.length)})
              </div>
              <div style={{ fontFamily: 'var(--mono)', fontSize: 11, color: C.text2, background: C.bg3, padding: 12, borderRadius: 6, maxHeight: 200, overflow: 'auto' }}>
                {results.spectral.silenceGaps.slice(0, 20).map((g, i) => (
                  <div key={i}>{`[${i.toString().padStart(2,'0')}] t=${g.start.toFixed(3)}s  dur=${g.duration.toFixed(3)}s`}</div>
                ))}
              </div>
            </div>
          )}

          {results.prosody && (
            <div style={{ marginBottom: 20 }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: C.accent, letterSpacing: 1, marginBottom: 8, fontFamily: 'var(--mono)' }}>
                PROSODY METRICS
              </div>
              <Row label="mean_pitch" value={`${results.prosody.pitchMean} Hz`} mono />
              <Row label="pitch_stddev" value={`${results.prosody.pitchStd} Hz`} mono />
              <Row label="pitch_cv" value={`${results.prosody.pitchCV} (lower → more robotic)`} mono flag={results.prosody.pitchCV < 0.10} />
              <Row label="energy_cv" value={results.prosody.energyCV} mono />
              <Row label="pitch_samples" value={results.prosody.pitchSamples} mono />
              <Row label="naturalness_index" value={results.prosody.naturalness} mono />
            </div>
          )}

          {results.freq?.bands && (
            <div style={{ marginBottom: 20 }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: C.accent, letterSpacing: 1, marginBottom: 8, fontFamily: 'var(--mono)' }}>
                FREQUENCY BAND ENERGY
              </div>
              {results.freq.bands.map(b => (
                <div key={b.name} style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 4 }}>
                  <span style={{ fontSize: 11, fontFamily: 'var(--mono)', color: C.text3, width: 90, flexShrink: 0 }}>{b.name}</span>
                  <div style={{ flex: 1 }}>
                    <ProgressBar value={b.energy / 2.55} height={4} color={C.accent} />
                  </div>
                  <span style={{ fontSize: 11, fontFamily: 'var(--mono)', color: C.text2, width: 40, textAlign: 'right' }}>
                    {b.energy.toFixed(1)}
                  </span>
                </div>
              ))}
            </div>
          )}

        </div>
      )}
    </Card>
  )
}

// ─── Recommendations ─────────────────────────────────────────────────────────

function Recommendations({ verdict }) {
  const items = verdict === 'AI_GENERATED' ? [
    { icon: '🎙', text: 'Record a new take with a real human voice in a treated room' },
    { icon: '🎚', text: 'Apply moderate compression (ratio 2:1–4:1) with natural attack/release' },
    { icon: '📝', text: 'Add natural breathing, hesitations, and prosodic variation to the script' },
    { icon: '🔊', text: 'Include subtle room ambience — pure silence between words is a red flag' },
    { icon: '🏷', text: 'Embed honest metadata with your DAW and creation date' },
    { icon: '🔏', text: 'Sign with C2PA credentials if distributing on compliant platforms' },
  ] : verdict === 'HUMAN' ? [
    { icon: '✅', text: 'No AI synthesis signatures detected — file should pass platform checks' },
    { icon: '🔏', text: 'Consider adding C2PA content credentials for permanent provenance' },
    { icon: '🏷', text: 'Ensure metadata includes correct authorship and creation date' },
    { icon: '📁', text: 'Archive the original uncompressed source file for future verification' },
  ] : [
    { icon: '🔍', text: 'Results are borderline — submit to a second independent detector' },
    { icon: '📊', text: 'Request the original session file or source stems from the creator' },
    { icon: '🎤', text: 'Ask for a short fresh recording for direct acoustic comparison' },
    { icon: '🏷', text: 'Check if creation metadata can be independently verified' },
    { icon: '🔏', text: 'Look for platform-level C2PA or blockchain provenance attestation' },
  ]

  const color = verdictColor(verdict)

  return (
    <Card>
      <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 16 }}>Recommendations</div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {items.map((item, i) => (
          <div key={i} style={{
            display: 'flex', gap: 12, padding: '10px 14px',
            background: C.bg3, borderRadius: 8, alignItems: 'flex-start',
            borderLeft: `3px solid ${color}66`,
          }}>
            <span style={{ fontSize: 16, flexShrink: 0 }}>{item.icon}</span>
            <span style={{ fontSize: 13, color: C.text2, lineHeight: 1.5 }}>{item.text}</span>
          </div>
        ))}
      </div>
    </Card>
  )
}

// ─── History Panel ────────────────────────────────────────────────────────────

function HistoryPanel({ history, onSelect, current }) {
  if (history.length === 0) return (
    <div style={{ padding: '20px 16px', color: C.text3, fontSize: 12, textAlign: 'center' }}>
      No analysis history yet
    </div>
  )

  return (
    <div>
      {history.map(h => {
        const color = verdictColor(h.verdict)
        const isActive = current && current.file?.name === h.name
        return (
          <button key={h.id} onClick={() => onSelect(h)} style={{
            width: '100%', background: isActive ? C.accentDim : 'none',
            border: 'none', borderBottom: `1px solid ${C.border}`,
            padding: '12px 16px', textAlign: 'left', cursor: 'pointer',
            display: 'flex', flexDirection: 'column', gap: 4,
          }}>
            <div style={{ fontSize: 12, color: C.text, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {h.name}
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <Tag label={verdictLabel(h.verdict)} color={color} />
              <span style={{ fontSize: 11, color: C.text3 }}>{h.confidence}% conf.</span>
            </div>
            <div style={{ fontSize: 10, color: C.text3 }}>
              {new Date(h.timestamp).toLocaleTimeString()}
            </div>
          </button>
        )
      })}
    </div>
  )
}

// ─── Batch Queue ──────────────────────────────────────────────────────────────

function BatchQueue({ queue, onAdd, onAnalyze, analyzing }) {
  const ref = useRef()

  return (
    <Card>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
        <span style={{ fontSize: 13, fontWeight: 600 }}>Batch Queue</span>
        <button onClick={() => ref.current.click()} style={{
          fontSize: 12, padding: '5px 12px', borderRadius: 6,
          background: C.accentDim, color: C.accent,
          border: `1px solid ${C.accent}44`, fontWeight: 600,
        }}>
          + Add Files
        </button>
        <input ref={ref} type="file" accept={ACCEPT} multiple style={{ display: 'none' }}
          onChange={e => onAdd(Array.from(e.target.files))} />
      </div>

      {queue.length === 0 ? (
        <div style={{ color: C.text3, fontSize: 12, textAlign: 'center', padding: '20px 0' }}>
          No files queued
        </div>
      ) : (
        <>
          {queue.map((item, i) => (
            <div key={i} style={{
              display: 'flex', alignItems: 'center', gap: 10, padding: '8px 0',
              borderBottom: `1px solid ${C.border}`,
            }}>
              <div style={{ width: 6, height: 6, borderRadius: '50%', flexShrink: 0,
                background: item.status === 'complete' ? C.success : item.status === 'running' ? C.accent : C.text3 }} />
              <div style={{ flex: 1, overflow: 'hidden' }}>
                <div style={{ fontSize: 12, color: C.text, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {item.file.name}
                </div>
                <div style={{ fontSize: 11, color: C.text3 }}>{formatBytes(item.file.size)}</div>
              </div>
              {item.result && (
                <Tag
                  label={verdictLabel(item.result.aiScore.verdict)}
                  color={verdictColor(item.result.aiScore.verdict)}
                />
              )}
              {item.status === 'running' && <Spinner size={14} />}
            </div>
          ))}
          <button
            onClick={onAnalyze}
            disabled={analyzing || queue.every(q => q.status !== 'pending')}
            style={{
              marginTop: 14, width: '100%', padding: '10px', borderRadius: 8,
              background: analyzing ? C.bg3 : C.accent, color: analyzing ? C.text3 : '#000',
              fontWeight: 700, fontSize: 13, border: 'none',
            }}>
            {analyzing ? 'Analyzing…' : `Analyze ${queue.filter(q => q.status === 'pending').length} Files`}
          </button>
        </>
      )}
    </Card>
  )
}

// ─── Comparison View ──────────────────────────────────────────────────────────

function ComparisonView({ left, right }) {
  if (!left || !right) return null
  const leftColor = verdictColor(left.aiScore.verdict)
  const rightColor = verdictColor(right.aiScore.verdict)

  const metrics = [
    { label: 'AI Score', l: left.aiScore.overallScore * 100, r: right.aiScore.overallScore * 100, higherBad: true },
    { label: 'Dynamic Range', l: left.spectral.dynamicRangeDb, r: right.spectral.dynamicRangeDb, higherBad: false },
    { label: 'Pitch CV', l: (left.prosody?.pitchCV ?? 0) * 100, r: (right.prosody?.pitchCV ?? 0) * 100, higherBad: false },
    { label: 'Silence Regularity', l: left.spectral.silenceRegularity * 100, r: right.spectral.silenceRegularity * 100, higherBad: true },
    { label: 'Spectral Flatness', l: left.spectral.spectralFlatness * 100, r: right.spectral.spectralFlatness * 100, higherBad: true },
  ]

  return (
    <div style={{ display: 'grid', gridTemplateColumns: '1fr auto 1fr', gap: 0 }}>
      {metrics.map(m => {
        const lWins = m.higherBad ? m.l < m.r : m.l > m.r
        return (
          <div key={m.label} style={{ display: 'contents' }}>
            <div style={{ padding: '8px 12px', textAlign: 'right' }}>
              <span style={{ fontFamily: 'var(--mono)', fontSize: 13, color: lWins ? C.success : C.text2 }}>
                {m.l.toFixed(1)}
              </span>
            </div>
            <div style={{ padding: '8px 8px', textAlign: 'center', borderLeft: `1px solid ${C.border}`, borderRight: `1px solid ${C.border}` }}>
              <span style={{ fontSize: 11, color: C.text3 }}>{m.label}</span>
            </div>
            <div style={{ padding: '8px 12px' }}>
              <span style={{ fontFamily: 'var(--mono)', fontSize: 13, color: !lWins ? C.success : C.text2 }}>
                {m.r.toFixed(1)}
              </span>
            </div>
          </div>
        )
      })}
    </div>
  )
}

// ─── Results View ─────────────────────────────────────────────────────────────

function ResultsView({
  results, audioBuffer, isPlaying, playhead,
  onTogglePlay, onSeek, showSpec, onToggleSpec, specFrames,
  onExport, onCopy, onReset, copyDone
}) {
  const { aiScore, spectral, prosody, file } = results

  return (
    <div style={{ animation: 'slideIn 0.3s ease-out', display: 'flex', flexDirection: 'column', gap: 20 }}>

      {/* File info strip */}
      <div style={{
        display: 'flex', gap: 20, padding: '10px 16px',
        background: C.bg2, borderRadius: 8, border: `1px solid ${C.border}`,
        flexWrap: 'wrap', alignItems: 'center',
      }}>
        <div>
          <div style={{ fontSize: 11, color: C.text3 }}>File</div>
          <div style={{ fontSize: 13, fontWeight: 600 }}>{file.name}</div>
        </div>
        <div style={{ width: 1, background: C.border, alignSelf: 'stretch' }} />
        <div><div style={{ fontSize: 11, color: C.text3 }}>Size</div><div style={{ fontSize: 13 }}>{formatBytes(file.size)}</div></div>
        <div><div style={{ fontSize: 11, color: C.text3 }}>Duration</div><div style={{ fontSize: 13 }}>{formatDuration(file.duration)}</div></div>
        <div><div style={{ fontSize: 11, color: C.text3 }}>Sample Rate</div><div style={{ fontSize: 13 }}>{file.sampleRate} Hz</div></div>
        <div><div style={{ fontSize: 11, color: C.text3 }}>Channels</div><div style={{ fontSize: 13 }}>{file.channels === 1 ? 'Mono' : 'Stereo'}</div></div>
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
          <button onClick={onReset} style={{
            fontSize: 12, padding: '5px 12px', borderRadius: 6,
            background: C.bg3, color: C.text2, border: `1px solid ${C.border}`, fontWeight: 500,
          }}>
            ← New File
          </button>
        </div>
      </div>

      {/* Section 1 — Verdict */}
      <VerdictBanner
        verdict={aiScore.verdict}
        confidence={aiScore.confidence}
        overallScore={aiScore.overallScore}
      />

      {/* Waveform */}
      <WaveformPanel
        audioBuffer={audioBuffer}
        silenceGaps={spectral.silenceGaps}
        isPlaying={isPlaying}
        playhead={playhead}
        onToggle={onTogglePlay}
        onSeek={onSeek}
        showSpec={showSpec}
        onToggleSpec={onToggleSpec}
        specFrames={specFrames}
      />

      {/* Section 2 — Risk Breakdown */}
      <Card style={{ padding: 0 }}>
        <div style={{ padding: '14px 20px', borderBottom: `1px solid ${C.border}`, fontSize: 13, fontWeight: 600 }}>
          Signal Breakdown
        </div>
        {aiScore.signals.map(s => <SignalRow key={s.id} signal={s} />)}
      </Card>

      {/* Section 3 — Technical Report */}
      <TechnicalReport results={results} />

      {/* Section 4 — Recommendations */}
      <Recommendations verdict={aiScore.verdict} />

      {/* Export bar */}
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        <button onClick={onExport} style={{
          flex: 1, padding: '11px 16px', borderRadius: 8,
          background: C.accentDim, color: C.accent,
          border: `1px solid ${C.accent}44`, fontWeight: 600, fontSize: 13,
        }}>
          ↓ Export Report (.txt)
        </button>
        <button onClick={onCopy} style={{
          flex: 1, padding: '11px 16px', borderRadius: 8,
          background: copyDone ? C.successDim : C.bg2,
          color: copyDone ? C.success : C.text2,
          border: `1px solid ${copyDone ? C.success + '44' : C.border}`,
          fontWeight: 600, fontSize: 13, transition: 'all 0.2s',
        }}>
          {copyDone ? '✓ Copied!' : '⎘ Copy Summary'}
        </button>
      </div>
    </div>
  )
}

// ─── Main App ─────────────────────────────────────────────────────────────────

export default function App() {
  const [view, setView]             = useState('upload')  // upload | analyzing | results
  const [tab, setTab]               = useState('single')  // single | batch | comparison
  const [error, setError]           = useState(null)
  const [currentFile, setCurrentFile] = useState(null)
  const [moduleProgress, setModuleProgress] = useState({})
  const [results, setResults]       = useState(null)
  const [history, setHistory]       = useState([])
  const [batchQueue, setBatchQueue] = useState([])
  const [batchAnalyzing, setBatchAnalyzing] = useState(false)
  const [compLeft, setCompLeft]     = useState(null)
  const [compRight, setCompRight]   = useState(null)
  const [showHistory, setShowHistory] = useState(false)
  const [showSpec, setShowSpec]     = useState(false)
  const [specFrames, setSpecFrames] = useState(null)
  const [isPlaying, setIsPlaying]   = useState(false)
  const [playhead, setPlayhead]     = useState(0)
  const [copyDone, setCopyDone]     = useState(false)

  const audioCtxRef    = useRef(null)
  const audioBufferRef = useRef(null)
  const sourceRef      = useRef(null)
  const rafRef         = useRef(null)
  const playOffsetRef  = useRef(0)
  const playStartRef   = useRef(0)

  const getCtx = useCallback(() => {
    if (!audioCtxRef.current) {
      audioCtxRef.current = new (window.AudioContext || window.webkitAudioContext)()
    }
    return audioCtxRef.current
  }, [])

  const runAnalysis = useCallback(async (file) => {
    setCurrentFile(file)
    setView('analyzing')
    setError(null)
    const prog = {}
    MODULES.forEach(m => { prog[m.id] = 'pending' })
    setModuleProgress({ ...prog })

    try {
      const arrayBuffer = await file.arrayBuffer()

      // Metadata
      setModuleProgress(p => ({ ...p, metadata: 'running' }))
      const metadata   = parseID3Tags(arrayBuffer)
      const c2paMarkers = checkC2PA(arrayBuffer)
      setModuleProgress(p => ({ ...p, metadata: 'complete' }))

      // Decode
      const ctx = getCtx()
      if (ctx.state === 'suspended') await ctx.resume()
      let audioBuf
      try {
        audioBuf = await ctx.decodeAudioData(arrayBuffer.slice(0))
      } catch {
        const off = new OfflineAudioContext(1, 44100, 44100)
        audioBuf = await off.decodeAudioData(arrayBuffer.slice(0))
      }
      audioBufferRef.current = audioBuf

      // Spectral
      setModuleProgress(p => ({ ...p, spectral: 'running' }))
      const spectral = await analyzeSpectral(audioBuf)
      setModuleProgress(p => ({ ...p, spectral: 'complete' }))

      // Frequency / FFT
      setModuleProgress(p => ({ ...p, frequency: 'running' }))
      const freq = await analyzeFrequencies(audioBuf)
      if (freq) setSpecFrames(freq.frames)
      setModuleProgress(p => ({ ...p, frequency: 'complete' }))

      // Prosody
      setModuleProgress(p => ({ ...p, prosody: 'running' }))
      const prosody = await analyzeProsody(audioBuf)
      setModuleProgress(p => ({ ...p, prosody: 'complete' }))

      // AI score
      setModuleProgress(p => ({ ...p, signatures: 'running' }))
      await sleep(200)
      const aiScore = computeAIScore(spectral, freq, prosody, metadata, c2paMarkers)
      setModuleProgress(p => ({ ...p, signatures: 'complete' }))

      const full = {
        file: {
          name: file.name, size: file.size, type: file.type,
          duration: audioBuf.duration, sampleRate: audioBuf.sampleRate,
          channels: audioBuf.numberOfChannels,
        },
        metadata, c2paMarkers, spectral, freq, prosody, aiScore,
        timestamp: new Date().toISOString(),
      }

      setResults(full)
      setHistory(prev => [
        { id: Date.now(), name: file.name, verdict: aiScore.verdict, confidence: aiScore.confidence, timestamp: full.timestamp, results: full },
        ...prev.slice(0, 9),
      ])
      setView('results')

    } catch (err) {
      console.error(err)
      setError(`Analysis failed: ${err.message}`)
      setView('upload')
    }
  }, [getCtx])

  const togglePlay = useCallback(() => {
    const buf = audioBufferRef.current
    if (!buf) return
    const ctx = getCtx()

    if (isPlaying) {
      sourceRef.current?.stop()
      sourceRef.current = null
      playOffsetRef.current = ctx.currentTime - playStartRef.current
      setIsPlaying(false)
      cancelAnimationFrame(rafRef.current)
      return
    }

    if (ctx.state === 'suspended') ctx.resume()
    const src = ctx.createBufferSource()
    src.buffer = buf
    src.connect(ctx.destination)
    const offset = playOffsetRef.current % buf.duration
    src.start(0, offset)
    src.onended = () => {
      setIsPlaying(false)
      setPlayhead(0)
      playOffsetRef.current = 0
      cancelAnimationFrame(rafRef.current)
    }
    sourceRef.current = src
    playStartRef.current = ctx.currentTime - offset
    setIsPlaying(true)

    const tick = () => {
      const t = ctx.currentTime - playStartRef.current
      setPlayhead(t)
      rafRef.current = requestAnimationFrame(tick)
    }
    rafRef.current = requestAnimationFrame(tick)
  }, [isPlaying, getCtx])

  const handleSeek = useCallback((t) => {
    const buf = audioBufferRef.current
    if (!buf) return
    const clamped = Math.max(0, Math.min(t, buf.duration))
    if (isPlaying) {
      sourceRef.current?.stop()
      sourceRef.current = null
      cancelAnimationFrame(rafRef.current)
      setIsPlaying(false)
    }
    playOffsetRef.current = clamped
    setPlayhead(clamped)
  }, [isPlaying])

  const handleExport = useCallback(() => {
    if (!results) return
    const txt = generateTextReport(results)
    const url = URL.createObjectURL(new Blob([txt], { type: 'text/plain' }))
    const a = document.createElement('a')
    a.href = url
    a.download = `audioverify_${results.file.name}_${Date.now()}.txt`
    a.click()
    URL.revokeObjectURL(url)
  }, [results])

  const handleCopy = useCallback(() => {
    if (!results) return
    navigator.clipboard.writeText(generateSummary(results)).then(() => {
      setCopyDone(true)
      setTimeout(() => setCopyDone(false), 2500)
    })
  }, [results])

  const handleReset = useCallback(() => {
    if (isPlaying) { sourceRef.current?.stop(); setIsPlaying(false) }
    cancelAnimationFrame(rafRef.current)
    playOffsetRef.current = 0
    setPlayhead(0)
    setView('upload')
    setResults(null)
    setCurrentFile(null)
    setSpecFrames(null)
  }, [isPlaying])

  const handleBatchAdd = useCallback((files) => {
    setBatchQueue(q => [
      ...q,
      ...files.map(f => ({ file: f, status: 'pending', result: null }))
    ])
  }, [])

  const handleBatchAnalyze = useCallback(async () => {
    setBatchAnalyzing(true)
    for (let i = 0; i < batchQueue.length; i++) {
      if (batchQueue[i].status !== 'pending') continue
      setBatchQueue(q => q.map((item, idx) => idx === i ? { ...item, status: 'running' } : item))
      try {
        const file = batchQueue[i].file
        const ab = await file.arrayBuffer()
        const metadata = parseID3Tags(ab)
        const c2pa = checkC2PA(ab)
        const ctx = getCtx()
        const buf = await ctx.decodeAudioData(ab.slice(0))
        const spectral = await analyzeSpectral(buf)
        const freq = await analyzeFrequencies(buf)
        const prosody = await analyzeProsody(buf)
        const aiScore = computeAIScore(spectral, freq, prosody, metadata, c2pa)
        const res = {
          file: { name: file.name, size: file.size, type: file.type, duration: buf.duration, sampleRate: buf.sampleRate, channels: buf.numberOfChannels },
          metadata, c2paMarkers: c2pa, spectral, freq, prosody, aiScore,
          timestamp: new Date().toISOString(),
        }
        setBatchQueue(q => q.map((item, idx) => idx === i ? { ...item, status: 'complete', result: res } : item))
        setHistory(prev => [
          { id: Date.now() + i, name: file.name, verdict: aiScore.verdict, confidence: aiScore.confidence, timestamp: res.timestamp, results: res },
          ...prev,
        ])
      } catch {
        setBatchQueue(q => q.map((item, idx) => idx === i ? { ...item, status: 'error' } : item))
      }
    }
    setBatchAnalyzing(false)
  }, [batchQueue, getCtx])

  // ── Render ──────────────────────────────────────────────────────────────────
  return (
    <div style={{ background: C.bg, minHeight: '100vh', color: C.text, fontFamily: 'var(--sans)' }}>

      {/* ── Header ── */}
      <header style={{
        borderBottom: `1px solid ${C.border}`,
        background: `${C.bg2}E8`, backdropFilter: 'blur(12px)',
        position: 'sticky', top: 0, zIndex: 100,
      }}>
        <div style={{ maxWidth: 1200, margin: '0 auto', padding: '0 24px', height: 56, display: 'flex', alignItems: 'center', gap: 20 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0 }}>
            <svg width={28} height={28} viewBox="0 0 28 28" fill="none">
              <circle cx={14} cy={14} r={13} stroke={C.accent} strokeWidth={1.5}/>
              <path d="M7 14 Q10 7 14 14 Q18 21 21 14" stroke={C.accent} strokeWidth={2} fill="none" strokeLinecap="round"/>
              <circle cx={14} cy={14} r={2} fill={C.accent}/>
            </svg>
            <span style={{ fontSize: 17, fontWeight: 800, letterSpacing: -0.3 }}>AudioVerify</span>
            <Tag label="v1.0" color={C.text3} />
          </div>

          <div style={{ display: 'flex', gap: 2, background: C.bg3, borderRadius: 8, padding: 3 }}>
            {['single', 'batch', 'comparison'].map(t => (
              <button key={t} onClick={() => setTab(t)} style={{
                padding: '5px 14px', borderRadius: 6, fontSize: 12, fontWeight: 600,
                background: tab === t ? C.bg4 : 'none',
                color: tab === t ? C.text : C.text3,
                border: tab === t ? `1px solid ${C.border2}` : '1px solid transparent',
                textTransform: 'capitalize',
              }}>
                {t}
              </button>
            ))}
          </div>

          <div style={{ marginLeft: 'auto', display: 'flex', gap: 12, alignItems: 'center' }}>
            <PrivacyBadge />
            <button
              onClick={() => setShowHistory(h => !h)}
              style={{
                fontSize: 12, padding: '5px 12px', borderRadius: 6, fontWeight: 600,
                background: showHistory ? C.accentDim : C.bg3,
                color: showHistory ? C.accent : C.text2,
                border: `1px solid ${showHistory ? C.accent + '44' : C.border}`,
              }}>
              History {history.length > 0 && `(${history.length})`}
            </button>
          </div>
        </div>
      </header>

      {/* ── Body ── */}
      <div style={{ maxWidth: 1200, margin: '0 auto', padding: '28px 24px', display: 'flex', gap: 24 }}>

        {/* ── Main content ── */}
        <main style={{ flex: 1, minWidth: 0 }}>

          {/* Single file tab */}
          {tab === 'single' && (
            <>
              {view === 'upload' && (
                <UploadView
                  onFile={runAnalysis}
                  error={error}
                  onClearError={(msg) => setError(msg || null)}
                />
              )}
              {view === 'analyzing' && (
                <AnalyzingView
                  filename={currentFile?.name}
                  progress={moduleProgress}
                  modules={MODULES}
                />
              )}
              {view === 'results' && results && (
                <ResultsView
                  results={results}
                  audioBuffer={audioBufferRef.current}
                  isPlaying={isPlaying}
                  playhead={playhead}
                  onTogglePlay={togglePlay}
                  onSeek={handleSeek}
                  showSpec={showSpec}
                  onToggleSpec={() => setShowSpec(s => !s)}
                  specFrames={specFrames}
                  onExport={handleExport}
                  onCopy={handleCopy}
                  onReset={handleReset}
                  copyDone={copyDone}
                />
              )}
            </>
          )}

          {/* Batch tab */}
          {tab === 'batch' && (
            <div>
              <BatchQueue
                queue={batchQueue}
                onAdd={handleBatchAdd}
                onAnalyze={handleBatchAnalyze}
                analyzing={batchAnalyzing}
              />
              {batchQueue.filter(q => q.result).length > 0 && (
                <div style={{ marginTop: 20 }}>
                  <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 12, color: C.text2 }}>Batch Results</div>
                  {batchQueue.filter(q => q.result).map((item, i) => (
                    <div key={i} style={{
                      marginBottom: 8, padding: '12px 16px',
                      background: verdictBg(item.result.aiScore.verdict),
                      border: `1px solid ${verdictColor(item.result.aiScore.verdict)}33`,
                      borderRadius: 8, display: 'flex', alignItems: 'center', gap: 16,
                    }}>
                      <div style={{ flex: 1 }}>
                        <div style={{ fontSize: 13, fontWeight: 600 }}>{item.file.name}</div>
                        <div style={{ fontSize: 11, color: C.text2 }}>{formatBytes(item.file.size)} · {formatDuration(item.result.file.duration)}</div>
                      </div>
                      <Tag label={verdictLabel(item.result.aiScore.verdict)} color={verdictColor(item.result.aiScore.verdict)} />
                      <span style={{ fontFamily: 'var(--mono)', color: verdictColor(item.result.aiScore.verdict), fontSize: 14, fontWeight: 700 }}>
                        {item.result.aiScore.confidence}%
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Comparison tab */}
          {tab === 'comparison' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
                {[
                  { label: 'File A', state: compLeft, onSet: setCompLeft },
                  { label: 'File B', state: compRight, onSet: setCompRight },
                ].map(({ label, state, onSet }) => {
                  const ref2 = { current: null }
                  return (
                    <div key={label}>
                      <div style={{ fontSize: 11, fontWeight: 700, color: C.text3, letterSpacing: 1, marginBottom: 8 }}>{label}</div>
                      {state ? (
                        <Card style={{ padding: 14 }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                            <span style={{ fontSize: 12, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {state.file.name}
                            </span>
                            <button onClick={() => onSet(null)} style={{ background: 'none', color: C.text3, fontSize: 14, padding: 2 }}>✕</button>
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                            <Tag label={verdictLabel(state.aiScore.verdict)} color={verdictColor(state.aiScore.verdict)} />
                            <span style={{ fontFamily: 'var(--mono)', color: verdictColor(state.aiScore.verdict), fontSize: 14, fontWeight: 700 }}>
                              {state.aiScore.confidence}%
                            </span>
                          </div>
                        </Card>
                      ) : (
                        <CompUploadZone label={label} onResult={onSet} getCtx={getCtx} />
                      )}
                    </div>
                  )
                })}
              </div>

              {compLeft && compRight && (
                <Card>
                  <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 16 }}>Side-by-Side Comparison</div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 80px 1fr', marginBottom: 8 }}>
                    <div style={{ fontSize: 11, fontWeight: 700, color: C.text3, textAlign: 'right', padding: '0 12px' }}>File A</div>
                    <div />
                    <div style={{ fontSize: 11, fontWeight: 700, color: C.text3, padding: '0 12px' }}>File B</div>
                  </div>
                  <ComparisonView left={compLeft} right={compRight} />
                </Card>
              )}
            </div>
          )}
        </main>

        {/* ── History sidebar ── */}
        {showHistory && (
          <aside style={{
            width: 240, flexShrink: 0,
            background: C.bg2, border: `1px solid ${C.border}`,
            borderRadius: 10, overflow: 'hidden',
            height: 'fit-content', position: 'sticky', top: 76,
            animation: 'slideIn 0.2s ease-out',
          }}>
            <div style={{ padding: '12px 16px', borderBottom: `1px solid ${C.border}`, fontSize: 12, fontWeight: 700, color: C.text2, letterSpacing: 0.5 }}>
              SESSION HISTORY
            </div>
            <HistoryPanel
              history={history}
              current={results}
              onSelect={(h) => {
                setResults(h.results)
                setTab('single')
                setView('results')
                setShowHistory(false)
              }}
            />
          </aside>
        )}
      </div>
    </div>
  )
}

// ─── Comparison upload zone ───────────────────────────────────────────────────

function CompUploadZone({ label, onResult, getCtx }) {
  const ref = useRef()

  const handle = async (file) => {
    if (!file) return
    try {
      const ab = await file.arrayBuffer()
      const metadata = parseID3Tags(ab)
      const c2pa = checkC2PA(ab)
      const ctx = getCtx()
      const buf = await ctx.decodeAudioData(ab.slice(0))
      const spectral = await analyzeSpectral(buf)
      const freq = await analyzeFrequencies(buf)
      const prosody = await analyzeProsody(buf)
      const aiScore = computeAIScore(spectral, freq, prosody, metadata, c2pa)
      onResult({
        file: { name: file.name, size: file.size, type: file.type, duration: buf.duration, sampleRate: buf.sampleRate, channels: buf.numberOfChannels },
        metadata, c2paMarkers: c2pa, spectral, freq, prosody, aiScore,
        timestamp: new Date().toISOString(),
      })
    } catch (e) {
      console.error(e)
    }
  }

  return (
    <div
      onClick={() => ref.current.click()}
      style={{
        border: `2px dashed ${C.border2}`, borderRadius: 10,
        padding: 32, textAlign: 'center', cursor: 'pointer',
        background: C.bg2, color: C.text3, fontSize: 13,
      }}
    >
      Click to upload {label}
      <input ref={ref} type="file" accept={ACCEPT} style={{ display: 'none' }}
        onChange={e => handle(e.target.files[0])} />
    </div>
  )
}

