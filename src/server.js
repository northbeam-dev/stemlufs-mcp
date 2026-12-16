import { checkLoudnessTargets } from './tools/loudness.js';
import { inspectWavHeader } from './tools/wav.js';
import { auditSunoMasteringChecklist } from './tools/sunoChecklist.js';

export const SERVER_INFO = {
  name: 'stemlufs-mcp',
  version: '1.0.0',
};

export const SUPPORTED_PROTOCOL_VERSIONS = [
  '2025-06-18',
  '2025-03-26',
  '2024-11-05',
];

const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

export const TOOLS = [
  {
    name: 'check_loudness_targets',
    description:
      'Check audio loudness (LUFS / RMS), True Peak (dBTP), and noise floor compliance against Spotify (-14 LUFS / -1 dBTP), Apple Music (-16 LUFS / -1 dBTP), YouTube (-14 LUFS / -1 dBTP), TikTok (-14 LUFS / -1 dBTP), and ACX Audiobook (-23 to -18 dB RMS / -3 dB peak / <= -60 dB noise floor) specifications, returning exact deviation and gain adjustments.',
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {
        integrated_lufs: {
          type: 'number',
          description: 'Measured integrated loudness in LUFS (e.g. -11.2 or -14.0). Required for streaming platforms.',
        },
        true_peak_dbtp: {
          type: 'number',
          description: 'Measured maximum True Peak in dBTP (or peak dB for ACX), e.g. -0.3 or -3.2.',
        },
        platform: {
          type: 'string',
          enum: ['spotify', 'apple_music', 'youtube', 'tiktok', 'acx', 'all'],
          description: 'Target platform to evaluate (default: "all").',
        },
        rms_db: {
          type: 'number',
          description: 'Measured RMS level in dB for ACX Audiobook checks (-23 to -18 dB RMS).',
        },
        noise_floor_db: {
          type: 'number',
          description: 'Measured room tone / noise floor in dB for ACX Audiobook checks (<= -60 dB).',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'inspect_wav_header',
    description:
      'Parse a local .wav file binary RIFF/fmt/data header with pure Node.js fs (no external dependencies), verify sample-byte alignment and leading audio energy, and validate sample rate, bit depth, channels, bitrate, duration, and DistroKid/ACX distributor compliance (44.1 kHz / 16-24 bit PCM).',
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {
        file_path: {
          type: 'string',
          description: 'Absolute or relative path to a local .wav audio file.',
        },
        target_distributor: {
          type: 'string',
          enum: ['distrokid', 'acx', 'all'],
          description: 'Distributor spec to validate against (default: "all").',
        },
        verify_sample_bytes: {
          type: 'boolean',
          description: 'Whether to inspect a bounded slice of audio payload bytes for frame alignment, silence, and digital clipping (default: true).',
        },
      },
      required: ['file_path'],
      additionalProperties: false,
    },
  },
  {
    name: 'audit_suno_mastering_checklist',
    description:
      'Generate a structured mastering repair checklist for Suno, Udio, or hybrid AI audio tracks covering 3-6 kHz metallic harshness, 14-20 kHz vocoder artifacts, stereo phase/mono low-end compatibility, and streaming loudness/True Peak staging.',
    annotations: READ_ONLY_ANNOTATIONS,
    inputSchema: {
      type: 'object',
      properties: {
        source_generator: {
          type: 'string',
          enum: ['suno', 'udio', 'other_ai', 'hybrid'],
          description: 'AI audio source or hybrid production workflow (default: "suno").',
        },
        genre: {
          type: 'string',
          description: 'Track genre (e.g. pop, hip-hop, rock, electronic, acoustic, lofi).',
        },
        integrated_lufs: {
          type: 'number',
          description: 'Optional current integrated loudness in LUFS.',
        },
        true_peak_dbtp: {
          type: 'number',
          description: 'Optional current True Peak in dBTP.',
        },
        has_metallic_highs: {
          type: 'boolean',
          description: 'Whether the track exhibits 3-6 kHz metallic glare or cymbal shimmer (default: true).',
        },
        stereo_phase_issues: {
          type: 'boolean',
          description: 'Whether the track exhibits stereo phase smearing or weak mono fold-down (default: false).',
        },
        target_platform: {
          type: 'string',
          enum: ['spotify', 'apple_music', 'youtube', 'tiktok', 'all'],
          description: 'Primary streaming release target (default: "all").',
        },
      },
      additionalProperties: false,
    },
  },
];

function jsonRpcResult(id, result) {
  return { jsonrpc: '2.0', id, result };
}

function jsonRpcError(id, code, message, data) {
  const err = { code, message };
  if (data !== undefined) err.data = data;
  return { jsonrpc: '2.0', id, error: err };
}

export function handleJsonRpcMessage(msg) {
  if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
    return jsonRpcError(msg && msg.id !== undefined ? msg.id : null, -32600, 'Invalid JSON-RPC 2.0 request.');
  }

  const isNotification = msg.id === undefined;

  if (msg.method === 'notifications/initialized' || msg.method === 'notifications/cancelled') {
    return null;
  }

  if (msg.method === 'ping') {
    return isNotification ? null : jsonRpcResult(msg.id, {});
  }

  if (msg.method === 'initialize') {
    const requestedVersion = msg.params && typeof msg.params.protocolVersion === 'string'
      ? msg.params.protocolVersion
      : SUPPORTED_PROTOCOL_VERSIONS[0];
    const negotiatedVersion = SUPPORTED_PROTOCOL_VERSIONS.includes(requestedVersion)
      ? requestedVersion
      : SUPPORTED_PROTOCOL_VERSIONS[0];

    return jsonRpcResult(msg.id, {
      protocolVersion: negotiatedVersion,
      capabilities: {
        tools: { listChanged: false },
      },
      serverInfo: SERVER_INFO,
      instructions:
        'StemLUFS MCP provides read-only audio loudness compliance checks (Spotify, Apple Music, YouTube, TikTok, ACX), binary WAV header inspection, and Suno/Udio mastering checklists. No API keys required.',
    });
  }

  if (msg.method === 'tools/list') {
    return jsonRpcResult(msg.id, { tools: TOOLS });
  }

  if (msg.method === 'tools/call') {
    const params = msg.params || {};
    const toolName = params.name;
    const toolArgs = params.arguments || {};

    if (typeof toolName !== 'string') {
      return jsonRpcError(msg.id, -32602, 'Invalid params: "name" must be a string.');
    }

    try {
      let data;
      if (toolName === 'check_loudness_targets') {
        data = checkLoudnessTargets(toolArgs);
      } else if (toolName === 'inspect_wav_header') {
        data = inspectWavHeader(toolArgs);
      } else if (toolName === 'audit_suno_mastering_checklist') {
        data = auditSunoMasteringChecklist(toolArgs);
      } else {
        return jsonRpcError(msg.id, -32602, `Unknown tool: "${toolName}".`);
      }

      return jsonRpcResult(msg.id, {
        content: [
          {
            type: 'text',
            text: JSON.stringify(data, null, 2),
          },
        ],
        structuredContent: data,
        isError: false,
      });
    } catch (err) {
      return jsonRpcResult(msg.id, {
        content: [
          {
            type: 'text',
            text: `Error: ${err.message}`,
          },
        ],
        isError: true,
      });
    }
  }

  if (isNotification) {
    return null;
  }
  return jsonRpcError(msg.id, -32601, `Method not found: "${msg.method}".`);
}
