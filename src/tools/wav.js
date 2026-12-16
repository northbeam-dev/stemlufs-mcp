import fs from 'node:fs';
import path from 'node:path';

const AUDIO_FORMAT_NAMES = {
  1: 'PCM (uncompressed)',
  3: 'IEEE Float',
  6: 'A-law',
  7: 'mu-law',
  65534: 'WAVE_FORMAT_EXTENSIBLE',
};

const MAX_HEADER_SCAN_BYTES = 1024 * 1024; // 1 MB max chunk walk
const MAX_SAMPLE_SCAN_BYTES = 65536; // 64 KB bounded sample probe

function round2(n) {
  return Math.round(n * 100) / 100;
}

function channelLabel(channels) {
  if (channels === 1) return 'mono';
  if (channels === 2) return 'stereo';
  return `${channels}-channel`;
}

function analyzeSampleBytes(buf, audioFormat, bitsPerSample, blockAlign) {
  const usableBytes = buf.length - (buf.length % blockAlign);
  if (usableBytes <= 0) {
    return {
      bytes_inspected: 0,
      has_non_zero_audio: false,
      peak_normalized: 0,
      digital_clipping_detected: false,
      note: 'No complete sample frames available in inspected slice.',
    };
  }

  let peak = 0;
  let clippedSamples = 0;
  const bytesPerSample = bitsPerSample / 8;

  if (audioFormat === 1 && (bitsPerSample === 16 || bitsPerSample === 24 || bitsPerSample === 32)) {
    const maxVal =
      bitsPerSample === 16
        ? 32768
        : bitsPerSample === 24
          ? 8388608
          : 2147483648;
    for (let i = 0; i + bytesPerSample <= usableBytes; i += bytesPerSample) {
      let sample = 0;
      if (bitsPerSample === 16) {
        sample = buf.readInt16LE(i);
      } else if (bitsPerSample === 24) {
        const b0 = buf[i];
        const b1 = buf[i + 1];
        const b2 = buf[i + 2];
        let val = b0 | (b1 << 8) | (b2 << 16);
        if (val & 0x800000) val |= ~0xffffff;
        sample = val;
      } else {
        sample = buf.readInt32LE(i);
      }
      const norm = Math.abs(sample) / maxVal;
      if (norm > peak) peak = norm;
      if (norm >= 0.9999) clippedSamples += 1;
    }
  } else if (audioFormat === 3 && bitsPerSample === 32) {
    for (let i = 0; i + 4 <= usableBytes; i += 4) {
      const sample = Math.abs(buf.readFloatLE(i));
      if (Number.isFinite(sample)) {
        if (sample > peak) peak = sample;
        if (sample >= 0.9999) clippedSamples += 1;
      }
    }
  } else {
    let nonZero = false;
    for (let i = 0; i < usableBytes; i += 1) {
      if (buf[i] !== 0) {
        nonZero = true;
        break;
      }
    }
    return {
      bytes_inspected: usableBytes,
      has_non_zero_audio: nonZero,
      peak_normalized: null,
      digital_clipping_detected: null,
      note: `Raw non-zero byte check completed for format=${audioFormat}, bit_depth=${bitsPerSample}.`,
    };
  }

  return {
    bytes_inspected: usableBytes,
    has_non_zero_audio: peak > 0,
    peak_normalized: Math.round(peak * 10000) / 10000,
    peak_dbfs_sample_slice: peak > 0 ? round2(20 * Math.log10(peak)) : null,
    digital_clipping_detected: clippedSamples > 0,
    clipped_samples_in_slice: clippedSamples,
    note:
      peak === 0
        ? 'Leading audio slice is digital silence (all zeros); verify start trim or full-file audio.'
        : clippedSamples > 0
          ? `Detected ${clippedSamples} full-scale sample(s) (>= 0 dBFS) in leading slice; verify True Peak headroom.`
          : 'Leading sample slice contains valid non-zero PCM audio with headroom below 0 dBFS.',
  };
}

function evaluateDistributorSpecs(meta, targetDistributor) {
  const checks = [];

  const isPcm = meta.audio_format_code === 1 || meta.audio_format_code === 65534;
  const standardBitDepth = meta.bit_depth === 16 || meta.bit_depth === 24;

  if (targetDistributor === 'all' || targetDistributor === 'distrokid') {
    const issues = [];
    const warnings = [];
    if (!isPcm) {
      issues.push(`Format is ${meta.audio_format}; DistroKid expects uncompressed PCM WAV.`);
    }
    if (![44100, 48000, 88200, 96000].includes(meta.sample_rate_hz)) {
      issues.push(`Sample rate ${meta.sample_rate_hz} Hz is non-standard; export at 44.1 kHz (preferred) or 48 kHz.`);
    } else if (meta.sample_rate_hz !== 44100) {
      warnings.push(`Sample rate is ${meta.sample_rate_hz} Hz; 44.1 kHz / 16-24 bit is the safest universal streaming master spec.`);
    }
    if (!standardBitDepth) {
      issues.push(`Bit depth is ${meta.bit_depth}-bit; export as 16-bit or 24-bit PCM WAV.`);
    }
    if (meta.channels !== 2 && meta.channels !== 1) {
      issues.push(`Channel count is ${meta.channels}; stereo (2 channels) is required for standard music releases.`);
    } else if (meta.channels === 1) {
      warnings.push('File is mono; most music distributors recommend stereo WAV unless mono is intentional.');
    }

    checks.push({
      distributor: 'distrokid',
      name: 'DistroKid / Streaming Standard (44.1 kHz / 16-24 bit PCM WAV)',
      status: issues.length > 0 ? 'FAIL' : warnings.length > 0 ? 'WARN' : 'PASS',
      issues,
      warnings,
    });
  }

  if (targetDistributor === 'all' || targetDistributor === 'acx') {
    const issues = [];
    const warnings = [];
    if (!isPcm) {
      issues.push(`Format is ${meta.audio_format}; use uncompressed PCM WAV before final ACX 192 kbps CBR MP3 encoding.`);
    }
    if (meta.sample_rate_hz !== 44100) {
      issues.push(`ACX requires 44.1 kHz sample rate (found ${meta.sample_rate_hz} Hz).`);
    }
    if (!standardBitDepth) {
      issues.push(`Found ${meta.bit_depth}-bit WAV; use 16-bit or 24-bit PCM WAV as your ACX mastering source.`);
    }
    if (meta.channels > 2 || meta.channels < 1) {
      issues.push(`ACX requires consistent mono (preferred) or stereo files (found ${meta.channels} channels).`);
    } else if (meta.channels === 2) {
      warnings.push('Stereo WAV detected: ACX accepts stereo if every chapter is stereo, though mono is strongly recommended for audiobooks.');
    }

    checks.push({
      distributor: 'acx',
      name: 'ACX Audiobook Master Spec (44.1 kHz / 16-24 bit WAV source)',
      status: issues.length > 0 ? 'FAIL' : warnings.length > 0 ? 'WARN' : 'PASS',
      issues,
      warnings,
    });
  }

  return checks;
}

export function inspectWavHeader(args = {}) {
  if (typeof args.file_path !== 'string' || !args.file_path.trim()) {
    throw new Error('Invalid parameter "file_path": expected a non-empty local path to a .wav file.');
  }
  const targetDistributor = (args.target_distributor || 'all').toLowerCase();
  if (!['distrokid', 'acx', 'all'].includes(targetDistributor)) {
    throw new Error('Invalid parameter "target_distributor": expected "distrokid", "acx", or "all".');
  }
  const verifySampleBytes = args.verify_sample_bytes !== false;

  const resolvedPath = path.resolve(args.file_path);
  let stat;
  try {
    stat = fs.statSync(resolvedPath);
  } catch (err) {
    throw new Error(`Unable to read file "${resolvedPath}": ${err.message}`);
  }
  if (!stat.isFile()) {
    throw new Error(`Path "${resolvedPath}" is not a regular file.`);
  }
  if (stat.size < 44) {
    throw new Error(`File "${resolvedPath}" is too small (${stat.size} bytes) to be a valid RIFF/WAVE file (minimum 44 bytes).`);
  }

  const fd = fs.openSync(resolvedPath, 'r');
  try {
    const headerBuf = Buffer.alloc(12);
    fs.readSync(fd, headerBuf, 0, 12, 0);

    const riffId = headerBuf.toString('ascii', 0, 4);
    const riffSize = headerBuf.readUInt32LE(4);
    const waveId = headerBuf.toString('ascii', 8, 12);

    if (riffId !== 'RIFF' || waveId !== 'WAVE') {
      throw new Error(`Not a valid RIFF/WAVE file (found header "${riffId}" / "${waveId}").`);
    }

    let offset = 12;
    let fmtChunk = null;
    let dataChunk = null;
    const chunksFound = [];
    const chunkHeader = Buffer.alloc(8);

    while (offset + 8 <= stat.size && offset < MAX_HEADER_SCAN_BYTES) {
      const bytesRead = fs.readSync(fd, chunkHeader, 0, 8, offset);
      if (bytesRead < 8) break;

      const chunkId = chunkHeader.toString('ascii', 0, 4);
      const chunkSize = chunkHeader.readUInt32LE(4);
      const payloadOffset = offset + 8;

      chunksFound.push({ id: chunkId, offset, size: chunkSize });

      if (chunkId === 'fmt ') {
        if (chunkSize < 16 || payloadOffset + 16 > stat.size) {
          throw new Error(`Malformed "fmt " chunk at offset ${offset} (size=${chunkSize}).`);
        }
        const readLen = Math.min(chunkSize, 40);
        const fmtBuf = Buffer.alloc(readLen);
        fs.readSync(fd, fmtBuf, 0, readLen, payloadOffset);
        fmtChunk = {
          audioFormat: fmtBuf.readUInt16LE(0),
          numChannels: fmtBuf.readUInt16LE(2),
          sampleRate: fmtBuf.readUInt32LE(4),
          byteRate: fmtBuf.readUInt32LE(8),
          blockAlign: fmtBuf.readUInt16LE(12),
          bitsPerSample: fmtBuf.readUInt16LE(14),
        };
      } else if (chunkId === 'data') {
        dataChunk = {
          offset: payloadOffset,
          declaredSize: chunkSize,
          availableBytes: Math.max(0, stat.size - payloadOffset),
        };
        break;
      }

      // RIFF chunks are word-aligned (padded to even byte boundary)
      const paddedSize = chunkSize + (chunkSize % 2);
      const nextOffset = payloadOffset + paddedSize;
      if (nextOffset <= offset) break;
      offset = nextOffset;
    }

    if (!fmtChunk) {
      throw new Error('Missing required "fmt " chunk in WAV file.');
    }
    if (!dataChunk) {
      throw new Error('Missing required "data" chunk in WAV file.');
    }
    if (fmtChunk.sampleRate === 0 || fmtChunk.numChannels === 0 || fmtChunk.blockAlign === 0) {
      throw new Error('Invalid WAV "fmt " parameters (sample rate, channel count, or block align is 0).');
    }

    const effectiveDataBytes = Math.min(dataChunk.declaredSize, dataChunk.availableBytes);
    const totalFrames = Math.floor(effectiveDataBytes / fmtChunk.blockAlign);
    const durationSeconds = round2(totalFrames / fmtChunk.sampleRate);
    const expectedByteRate = fmtChunk.sampleRate * fmtChunk.blockAlign;
    const bitrateKbps = round2((fmtChunk.byteRate * 8) / 1000);
    const frameAligned = effectiveDataBytes % fmtChunk.blockAlign === 0;
    const truncatedData = dataChunk.declaredSize > dataChunk.availableBytes;

    let sampleVerification = null;
    if (verifySampleBytes) {
      const toRead = Math.min(effectiveDataBytes, MAX_SAMPLE_SCAN_BYTES);
      const sampleBuf = Buffer.alloc(toRead);
      if (toRead > 0) {
        fs.readSync(fd, sampleBuf, 0, toRead, dataChunk.offset);
      }
      sampleVerification = {
        declared_data_bytes: dataChunk.declaredSize,
        available_data_bytes: dataChunk.availableBytes,
        truncated_data_chunk: truncatedData,
        frame_aligned: frameAligned,
        ...analyzeSampleBytes(
          sampleBuf,
          fmtChunk.audioFormat,
          fmtChunk.bitsPerSample,
          fmtChunk.blockAlign,
        ),
      };
    }

    const metadata = {
      file_name: path.basename(resolvedPath),
      file_size_bytes: stat.size,
      riff_declared_size: riffSize,
      audio_format_code: fmtChunk.audioFormat,
      audio_format: AUDIO_FORMAT_NAMES[fmtChunk.audioFormat] || `Format Code ${fmtChunk.audioFormat}`,
      sample_rate_hz: fmtChunk.sampleRate,
      bit_depth: fmtChunk.bitsPerSample,
      channels: fmtChunk.numChannels,
      channel_layout: channelLabel(fmtChunk.numChannels),
      byte_rate: fmtChunk.byteRate,
      byte_rate_consistent: fmtChunk.byteRate === expectedByteRate,
      bitrate_kbps: bitrateKbps,
      block_align: fmtChunk.blockAlign,
      data_bytes: effectiveDataBytes,
      total_frames: totalFrames,
      duration_seconds: durationSeconds,
      chunks_scanned: chunksFound,
    };

    const distributorChecks = evaluateDistributorSpecs(metadata, targetDistributor);

    return {
      tool: 'inspect_wav_header',
      metadata,
      sample_bytes_verification: sampleVerification,
      distributor_checks: distributorChecks,
      resources: {
        lufs_meter: 'https://stemlufs.com/lufs-meter',
        acx_audiobook_mastering: 'https://stemlufs.com/acx-audiobook-mastering',
        homepage: 'https://stemlufs.com',
      },
    };
  } finally {
    fs.closeSync(fd);
  }
}
