import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { checkLoudnessTargets } from '../src/tools/loudness.js';
import { inspectWavHeader } from '../src/tools/wav.js';
import { auditSunoMasteringChecklist } from '../src/tools/sunoChecklist.js';
import { handleJsonRpcMessage } from '../src/server.js';

function createTestWav({
  sampleRate = 44100,
  channels = 2,
  bitsPerSample = 16,
  durationSec = 0.25,
  amplitude = 0.5,
  includeJunkChunk = false,
} = {}) {
  const bytesPerSample = bitsPerSample / 8;
  const blockAlign = channels * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const numFrames = Math.floor(sampleRate * durationSec);
  const dataSize = numFrames * blockAlign;

  const junkPayload = includeJunkChunk ? Buffer.from('STEMLUFS_META_TEST', 'ascii') : null;
  const junkChunkSize = junkPayload ? 8 + junkPayload.length + (junkPayload.length % 2) : 0;

  const totalSize = 12 + junkChunkSize + 24 + 8 + dataSize;
  const buf = Buffer.alloc(totalSize);
  let offset = 0;

  buf.write('RIFF', offset, 'ascii');
  offset += 4;
  buf.writeUInt32LE(totalSize - 8, offset);
  offset += 4;
  buf.write('WAVE', offset, 'ascii');
  offset += 4;

  if (junkPayload) {
    buf.write('JUNK', offset, 'ascii');
    offset += 4;
    buf.writeUInt32LE(junkPayload.length, offset);
    offset += 4;
    junkPayload.copy(buf, offset);
    offset += junkPayload.length + (junkPayload.length % 2);
  }

  buf.write('fmt ', offset, 'ascii');
  offset += 4;
  buf.writeUInt32LE(16, offset);
  offset += 4;
  buf.writeUInt16LE(1, offset); // PCM
  offset += 2;
  buf.writeUInt16LE(channels, offset);
  offset += 2;
  buf.writeUInt32LE(sampleRate, offset);
  offset += 4;
  buf.writeUInt32LE(byteRate, offset);
  offset += 4;
  buf.writeUInt16LE(blockAlign, offset);
  offset += 2;
  buf.writeUInt16LE(bitsPerSample, offset);
  offset += 2;

  buf.write('data', offset, 'ascii');
  offset += 4;
  buf.writeUInt32LE(dataSize, offset);
  offset += 4;

  for (let i = 0; i < numFrames; i += 1) {
    const val = Math.sin((2 * Math.PI * 440 * i) / sampleRate) * amplitude;
    for (let ch = 0; ch < channels; ch += 1) {
      if (bitsPerSample === 16) {
        buf.writeInt16LE(Math.round(val * 32767), offset);
        offset += 2;
      } else if (bitsPerSample === 24) {
        const s24 = Math.round(val * 8388607);
        buf[offset] = s24 & 0xff;
        buf[offset + 1] = (s24 >> 8) & 0xff;
        buf[offset + 2] = (s24 >> 16) & 0xff;
        offset += 3;
      }
    }
  }

  return buf;
}

describe('check_loudness_targets', () => {
  it('evaluates Spotify compliant master cleanly', () => {
    const res = checkLoudnessTargets({
      platform: 'spotify',
      integrated_lufs: -14.2,
      true_peak_dbtp: -1.2,
    });
    assert.equal(res.results.length, 1);
    assert.equal(res.results[0].status, 'PASS');
    assert.equal(res.results[0].recommended_gain_adjustment_db, 0.2);
    assert.equal(res.resources.lufs_meter, 'https://stemlufs.com/lufs-meter');
  });

  it('flags True Peak violation and loudness penalty across all streaming platforms', () => {
    const res = checkLoudnessTargets({
      platform: 'all',
      integrated_lufs: -9.5,
      true_peak_dbtp: -0.2,
    });
    assert.equal(res.results.length, 5);
    const apple = res.results.find((r) => r.platform === 'apple_music');
    assert.equal(apple.status, 'FAIL');
    assert.equal(apple.deviation_lufs_db, 6.5);
    assert.equal(apple.recommended_gain_adjustment_db, -6.5);
  });

  it('validates ACX Audiobook RMS, peak, and noise floor targets', () => {
    const passRes = checkLoudnessTargets({
      platform: 'acx',
      rms_db: -20.0,
      true_peak_dbtp: -3.5,
      noise_floor_db: -65.0,
    });
    assert.equal(passRes.results[0].status, 'PASS');
    assert.equal(passRes.resources.acx_audiobook_mastering, 'https://stemlufs.com/acx-audiobook-mastering');

    const failRes = checkLoudnessTargets({
      platform: 'acx',
      rms_db: -15.5,
      true_peak_dbtp: -1.8,
      noise_floor_db: -54.0,
    });
    assert.equal(failRes.results[0].status, 'FAIL');
    assert.equal(failRes.results[0].rms_status, 'FAIL');
    assert.equal(failRes.results[0].peak_status, 'FAIL');
    assert.equal(failRes.results[0].noise_floor_status, 'FAIL');
  });
});

describe('inspect_wav_header', () => {
  it('parses standard 44.1 kHz 16-bit stereo PCM WAV with JUNK chunk', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stemlufs-wav-test-'));
    const wavPath = path.join(tmpDir, 'master.wav');
    try {
      fs.writeFileSync(
        wavPath,
        createTestWav({
          sampleRate: 44100,
          channels: 2,
          bitsPerSample: 16,
          durationSec: 0.5,
          amplitude: 0.5,
          includeJunkChunk: true,
        }),
      );
      const res = inspectWavHeader({ file_path: wavPath, target_distributor: 'all' });
      assert.equal(res.metadata.sample_rate_hz, 44100);
      assert.equal(res.metadata.bit_depth, 16);
      assert.equal(res.metadata.channels, 2);
      assert.equal(res.metadata.channel_layout, 'stereo');
      assert.equal(res.metadata.duration_seconds, 0.5);
      assert.equal(res.metadata.bitrate_kbps, 1411.2);
      assert.equal(res.sample_bytes_verification.has_non_zero_audio, true);
      assert.equal(res.sample_bytes_verification.frame_aligned, true);
      assert.equal(res.sample_bytes_verification.digital_clipping_detected, false);

      const dk = res.distributor_checks.find((c) => c.distributor === 'distrokid');
      assert.equal(dk.status, 'PASS');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('flags 48 kHz mono 24-bit WAV for ACX sample-rate requirement', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stemlufs-wav-test2-'));
    const wavPath = path.join(tmpDir, 'chapter.wav');
    try {
      fs.writeFileSync(
        wavPath,
        createTestWav({
          sampleRate: 48000,
          channels: 1,
          bitsPerSample: 24,
          durationSec: 0.25,
          amplitude: 0.4,
        }),
      );
      const res = inspectWavHeader({ file_path: wavPath, target_distributor: 'acx' });
      assert.equal(res.metadata.sample_rate_hz, 48000);
      assert.equal(res.metadata.bit_depth, 24);
      assert.equal(res.distributor_checks[0].status, 'FAIL');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('rejects non-WAV binary files cleanly', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stemlufs-wav-bad-'));
    const badPath = path.join(tmpDir, 'fake.wav');
    try {
      fs.writeFileSync(badPath, Buffer.alloc(64, 0x41));
      assert.throws(() => inspectWavHeader({ file_path: badPath }), /Not a valid RIFF\/WAVE/);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

describe('audit_suno_mastering_checklist', () => {
  it('returns structured 5-step repair checklist with StemLUFS links', () => {
    const res = auditSunoMasteringChecklist({
      source_generator: 'suno',
      genre: 'synthpop',
      integrated_lufs: -9.8,
      true_peak_dbtp: 0.3,
      has_metallic_highs: true,
      stereo_phase_issues: true,
      target_platform: 'spotify',
    });
    assert.equal(res.checklist.length, 5);
    assert.equal(res.checklist[0].priority, 'HIGH');
    assert.equal(res.checklist[2].priority, 'HIGH');
    assert.equal(res.checklist[3].priority, 'HIGH');
    assert.equal(res.resources.suno_mastering_guide, 'https://stemlufs.com/suno-mastering');
    assert.equal(res.resources.audio_normalizer_online, 'https://stemlufs.com/audio-normalizer-online');
  });
});

describe('MCP JSON-RPC 2.0 handler', () => {
  it('handles initialize, tools/list, and tools/call', () => {
    const init = handleJsonRpcMessage({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-03-26' },
    });
    assert.equal(init.result.serverInfo.name, 'stemlufs-mcp');
    assert.equal(init.result.protocolVersion, '2025-03-26');

    const list = handleJsonRpcMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
    assert.equal(list.result.tools.length, 3);
    assert.equal(list.result.tools.every((t) => t.annotations.readOnlyHint === true), true);

    const call = handleJsonRpcMessage({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        name: 'check_loudness_targets',
        arguments: { platform: 'youtube', integrated_lufs: -14.0, true_peak_dbtp: -1.1 },
      },
    });
    assert.equal(call.result.isError, false);
    assert.equal(call.result.structuredContent.results[0].status, 'PASS');
  });
});
