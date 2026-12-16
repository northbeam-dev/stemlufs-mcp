import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';

const runtime = process.execPath;
const serverPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src/index.js');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stemlufs-e2e-'));
const wavPath = path.join(tmpDir, 'smoke.wav');

// Build minimal valid 44.1 kHz / 16-bit / stereo PCM WAV (0.1s)
{
  const sr = 44100;
  const ch = 2;
  const bps = 16;
  const frames = 4410;
  const blockAlign = ch * (bps / 8);
  const dataSize = frames * blockAlign;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(ch, 22);
  buf.writeUInt32LE(sr, 24);
  buf.writeUInt32LE(sr * blockAlign, 28);
  buf.writeUInt16LE(blockAlign, 32);
  buf.writeUInt16LE(bps, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(dataSize, 40);
  for (let i = 0; i < frames; i += 1) {
    const sample = Math.round(Math.sin((2 * Math.PI * 440 * i) / sr) * 16000);
    buf.writeInt16LE(sample, 44 + i * 4);
    buf.writeInt16LE(sample, 44 + i * 4 + 2);
  }
  fs.writeFileSync(wavPath, buf);
}

const child = spawn(runtime, [serverPath], {
  stdio: ['pipe', 'pipe', 'pipe'],
});

const rl = readline.createInterface({ input: child.stdout });
const pending = new Map();

rl.on('line', (line) => {
  const msg = JSON.parse(line);
  if (pending.has(msg.id)) {
    const resolve = pending.get(msg.id);
    pending.delete(msg.id);
    resolve(msg);
  }
});

function rpc(id, method, params) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timeout waiting for id=${id} (${method})`)), 5000);
    pending.set(id, (msg) => {
      clearTimeout(timer);
      resolve(msg);
    });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  });
}

try {
  const initResp = await rpc(1, 'initialize', {
    protocolVersion: '2025-03-26',
    capabilities: {},
    clientInfo: { name: 'e2e-smoke', version: '1.0.0' },
  });
  assert.equal(initResp.result.serverInfo.name, 'stemlufs-mcp');

  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);

  const listResp = await rpc(2, 'tools/list', {});
  const names = listResp.result.tools.map((t) => t.name);
  assert.deepEqual(names, [
    'check_loudness_targets',
    'inspect_wav_header',
    'audit_suno_mastering_checklist',
  ]);

  const loudnessResp = await rpc(3, 'tools/call', {
    name: 'check_loudness_targets',
    arguments: { platform: 'spotify', integrated_lufs: -13.8, true_peak_dbtp: -1.1 },
  });
  assert.equal(loudnessResp.result.isError, false);
  assert.equal(loudnessResp.result.structuredContent.results[0].status, 'PASS');

  const wavResp = await rpc(4, 'tools/call', {
    name: 'inspect_wav_header',
    arguments: { file_path: wavPath, target_distributor: 'distrokid' },
  });
  assert.equal(wavResp.result.isError, false);
  assert.equal(wavResp.result.structuredContent.metadata.sample_rate_hz, 44100);
  assert.equal(wavResp.result.structuredContent.distributor_checks[0].status, 'PASS');

  const sunoResp = await rpc(5, 'tools/call', {
    name: 'audit_suno_mastering_checklist',
    arguments: { source_generator: 'suno', genre: 'pop', integrated_lufs: -10.5, true_peak_dbtp: 0.2 },
  });
  assert.equal(sunoResp.result.isError, false);
  assert.equal(sunoResp.result.structuredContent.checklist.length, 5);

  console.log('E2E_STDIO_PASS: initialize, tools/list (3 tools), and tools/call (3/3) verified cleanly.');
} finally {
  child.stdin.end();
  child.kill();
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
