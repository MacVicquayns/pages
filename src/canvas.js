export function drawWaveform(canvas, audioBuffer, flaggedGaps = [], playhead = -1) {
  if (!canvas || !audioBuffer) return
  const ctx = canvas.getContext('2d')
  const { width, height } = canvas
  const data = audioBuffer.getChannelData(0)
  const step = Math.max(1, Math.ceil(data.length / width))

  ctx.clearRect(0, 0, width, height)

  // Background
  ctx.fillStyle = '#141414'
  ctx.fillRect(0, 0, width, height)

  // Flagged silence gaps
  for (const gap of flaggedGaps) {
    const x1 = (gap.start / audioBuffer.duration) * width
    const x2 = ((gap.start + gap.duration) / audioBuffer.duration) * width
    ctx.fillStyle = 'rgba(255, 68, 68, 0.18)'
    ctx.fillRect(x1, 0, Math.max(1, x2 - x1), height)
  }

  // Grid lines
  ctx.strokeStyle = '#1E1E1E'
  ctx.lineWidth = 1
  for (let i = 1; i < 4; i++) {
    const y = (height / 4) * i
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(width, y); ctx.stroke()
  }

  // Center line
  ctx.strokeStyle = '#2A2A2A'
  ctx.lineWidth = 1
  ctx.beginPath(); ctx.moveTo(0, height / 2); ctx.lineTo(width, height / 2); ctx.stroke()

  // Waveform fill (subtle)
  const gradient = ctx.createLinearGradient(0, 0, 0, height)
  gradient.addColorStop(0, 'rgba(0,163,255,0.06)')
  gradient.addColorStop(0.5, 'rgba(0,163,255,0.14)')
  gradient.addColorStop(1, 'rgba(0,163,255,0.06)')

  ctx.fillStyle = gradient
  ctx.beginPath()
  ctx.moveTo(0, height / 2)
  for (let x = 0; x < width; x++) {
    let max = -1
    for (let j = 0; j < step; j++) {
      const v = data[x * step + j]
      if (v !== undefined && Math.abs(v) > Math.abs(max)) max = v
    }
    ctx.lineTo(x, height / 2 - max * (height / 2 - 4))
  }
  for (let x = width - 1; x >= 0; x--) {
    let min = 1
    for (let j = 0; j < step; j++) {
      const v = data[x * step + j]
      if (v !== undefined && v < min) min = v
    }
    ctx.lineTo(x, height / 2 - min * (height / 2 - 4))
  }
  ctx.closePath()
  ctx.fill()

  // Waveform stroke
  ctx.strokeStyle = '#00A3FF'
  ctx.lineWidth = 1
  ctx.beginPath()
  for (let x = 0; x < width; x++) {
    let min = 1, max = -1
    for (let j = 0; j < step; j++) {
      const v = data[x * step + j]
      if (v !== undefined) {
        if (v < min) min = v
        if (v > max) max = v
      }
    }
    const yTop = height / 2 - max * (height / 2 - 4)
    const yBot = height / 2 - min * (height / 2 - 4)
    if (x === 0) ctx.moveTo(0, yTop)
    ctx.lineTo(x, yTop)
    ctx.lineTo(x, yBot)
  }
  ctx.stroke()

  // Playhead
  if (playhead >= 0 && audioBuffer.duration > 0) {
    const px = (playhead / audioBuffer.duration) * width
    ctx.strokeStyle = 'rgba(255,255,255,0.9)'
    ctx.lineWidth = 1.5
    ctx.setLineDash([4, 4])
    ctx.beginPath(); ctx.moveTo(px, 0); ctx.lineTo(px, height); ctx.stroke()
    ctx.setLineDash([])

    // Playhead circle
    ctx.fillStyle = '#FFFFFF'
    ctx.beginPath()
    ctx.arc(px, 10, 5, 0, Math.PI * 2)
    ctx.fill()
  }
}

export function drawSpectrogram(canvas, frames, binCount) {
  if (!canvas || !frames || frames.length === 0) return
  const ctx = canvas.getContext('2d')
  const { width, height } = canvas

  ctx.clearRect(0, 0, width, height)
  ctx.fillStyle = '#0D0D0D'
  ctx.fillRect(0, 0, width, height)

  const fw = width / frames.length
  const bh = height / Math.min(binCount || frames[0].length, frames[0].length)

  for (let xi = 0; xi < frames.length; xi++) {
    const frame = frames[xi]
    const maxBin = Math.min(frame.length, binCount || frame.length)
    for (let yi = 0; yi < maxBin; yi++) {
      const v = frame[yi] / 255
      const flipped = height - yi * bh

      let r, g, b
      if (v < 0.2) {
        r = 0; g = 0; b = Math.round(v * 5 * 120)
      } else if (v < 0.5) {
        const t = (v - 0.2) / 0.3
        r = 0; g = Math.round(t * 163); b = Math.round(120 + t * 92)
      } else if (v < 0.75) {
        const t = (v - 0.5) / 0.25
        r = Math.round(t * 0); g = Math.round(163 + t * 92); b = 255
      } else {
        const t = (v - 0.75) / 0.25
        r = Math.round(t * 255); g = 255; b = Math.round(255 - t * 200)
      }

      ctx.fillStyle = `rgb(${r},${g},${b})`
      ctx.fillRect(xi * fw, flipped - bh, fw + 0.5, bh + 0.5)
    }
  }
}

export function drawMiniWaveform(canvas, rmsProfile) {
  if (!canvas || !rmsProfile || rmsProfile.length === 0) return
  const ctx = canvas.getContext('2d')
  const { width, height } = canvas
  const max = Math.max(...rmsProfile, 0.001)

  ctx.clearRect(0, 0, width, height)
  ctx.fillStyle = '#141414'
  ctx.fillRect(0, 0, width, height)

  const bw = width / rmsProfile.length
  const grad = ctx.createLinearGradient(0, 0, width, 0)
  grad.addColorStop(0, '#00A3FF')
  grad.addColorStop(1, '#00FF88')
  ctx.fillStyle = grad

  for (let i = 0; i < rmsProfile.length; i++) {
    const h = Math.max(1, (rmsProfile[i] / max) * height)
    ctx.fillRect(i * bw, height - h, Math.max(1, bw - 1), h)
  }
}
