# StemLUFS MCP Server (`stemlufs-mcp`)

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Node.js >= 18](https://img.shields.io/badge/Node.js-%3E%3D18-339933.svg)](https://nodejs.org/)
[![MCP](https://img.shields.io/badge/MCP-stdio-black.svg)](https://modelcontextprotocol.io/)
[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-northbeam-dev-stemlufs-mcp-8a6f53cf/badge.svg)](https://www.tensorblock.co/mcp/servers/github-northbeam-dev-stemlufs-mcp-8a6f53cf)


[![stemlufs-mcp MCP server](https://glama.ai/mcp/servers/northbeam-dev/stemlufs-mcp/badges/card.svg)](https://glama.ai/mcp/servers/northbeam-dev/stemlufs-mcp)

A lightweight, **free, zero-API-key, zero-dependency, read-only** [Model Context Protocol (MCP)](https://modelcontextprotocol.io/) server for music producers, Suno/Udio AI creators, and podcast/audiobook editors.

Built and maintained by [StemLUFS](https://stemlufs.com).

## Highlights

- **Zero API keys, zero runtime dependencies**: Pure Node.js ESM (`>= 18.0.0`) using built-in `node:fs`, `node:path`, and `node:readline` over `stdio` JSON-RPC 2.0.
- **Strictly read-only**: Every tool declares MCP `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, and `openWorldHint: false`.
- **Built for real release workflows**: Validate streaming loudness targets (Spotify, Apple Music, YouTube, TikTok) and ACX Audiobook specs, parse local `.wav` RIFF/fmt/data binary headers with sample-byte integrity verification, and run structured mastering repair checklists for Suno/Udio AI tracks.
- **MIT licensed** open-source codebase.

---

## Available Tools

### 1. `check_loudness_targets`

Checks integrated loudness (LUFS / RMS), True Peak (dBTP), and noise floor compliance across major streaming and audiobook platforms, returning exact deviation in dB and recommended gain adjustments.

- **Supported platforms**:
  - **Spotify**: `-14.0 LUFS` / `-1.0 dBTP` (recommends `<= -2.0 dBTP` for loud masters above `-14 LUFS`)
  - **Apple Music**: `-16.0 LUFS` / `-1.0 dBTP`
  - **YouTube**: `-14.0 LUFS` / `-1.0 dBTP`
  - **TikTok**: `-14.0 LUFS` / `-1.0 dBTP`
  - **ACX Audiobook**: `-23 to -18 dB RMS` / `<= -3.0 dB` peak / `<= -60.0 dB` noise floor
- **Browser companion tools**: [Free Online LUFS Meter](https://stemlufs.com/lufs-meter) and [ACX Audiobook Mastering](https://stemlufs.com/acx-audiobook-mastering).

### 2. `inspect_wav_header`

Reads a local `.wav` file using pure Node.js `fs` binary parsing (walking RIFF/WAVE chunks including `JUNK`/`LIST`/`bext`, `fmt `, and `data`) with optional bounded sample-byte verification.

- **Outputs**: Sample rate (Hz), bit depth, channel count/layout, audio format (PCM / IEEE Float / Extensible), byte rate, bitrate (kbps), duration (seconds), frame alignment, leading sample-slice silence/clipping check, and distributor readiness checks for **DistroKid (`44.1 kHz / 16-24 bit` PCM WAV)** and **ACX Audiobook (`44.1 kHz / 16-24 bit` source WAV)**.

### 3. `audit_suno_mastering_checklist`

Generates a prioritized 5-step mastering repair checklist tailored to Suno, Udio, and hybrid AI audio tracks:

1. Taming `3-6 kHz` metallic vocal and cymbal harshness with dynamic EQ and split-band de-essing.
2. Controlling `14-20 kHz` neural vocoder shimmer and codec shelves.
3. Stabilizing stereo phase correlation and mono low-end below `100-130 Hz`.
4. Preventing streaming loudness penalty and inter-sample True Peak clipping (`-1.0 dBTP`).
5. Pre-distribution `44.1 kHz / 16-24 bit` WAV export verification and honest distributor AI disclosure.

- **Browser companion tools**: [Suno AI Mastering Guide & Tool](https://stemlufs.com/suno-mastering) and [Online Audio Normalizer](https://stemlufs.com/audio-normalizer-online).

---

## Quick Start & Client Configuration

Run directly with `npx` from GitHub (no global install or API key required):

```bash
npx -y github:northbeam-dev/stemlufs-mcp
```

### Claude Desktop (`claude_desktop_config.json`)

```json
{
  "mcpServers": {
    "stemlufs": {
      "command": "npx",
      "args": ["-y", "github:northbeam-dev/stemlufs-mcp"]
    }
  }
}
```

### Cursor (`.cursor/mcp.json`)

```json
{
  "mcpServers": {
    "stemlufs": {
      "command": "npx",
      "args": ["-y", "github:northbeam-dev/stemlufs-mcp"]
    }
  }
}
```

### Windsurf (`~/.codeium/windsurf/mcp_config.json`)

```json
{
  "mcpServers": {
    "stemlufs": {
      "command": "npx",
      "args": ["-y", "github:northbeam-dev/stemlufs-mcp"]
    }
  }
}
```

### Local Development & Testing

```bash
git clone https://github.com/northbeam-dev/stemlufs-mcp.git
cd stemlufs-mcp
npm test
npm run test:e2e
```

## Related StemLUFS Browser Tools

- Homepage: [https://stemlufs.com](https://stemlufs.com)
- Free Browser LUFS & True Peak Meter: [https://stemlufs.com/lufs-meter](https://stemlufs.com/lufs-meter)
- Suno & AI Track Mastering: [https://stemlufs.com/suno-mastering](https://stemlufs.com/suno-mastering)
- ACX Audiobook Mastering Checker: [https://stemlufs.com/acx-audiobook-mastering](https://stemlufs.com/acx-audiobook-mastering)
- Online Audio Loudness Normalizer: [https://stemlufs.com/audio-normalizer-online](https://stemlufs.com/audio-normalizer-online)

## Glama Directory Listing

Browse tools, inspect the Glama quality score, or test this server online with [MCP Inspector](https://glama.ai/mcp/inspector) on the [stemlufs-mcp Glama server page](https://glama.ai/mcp/servers/northbeam-dev/stemlufs-mcp).

## License

MIT License. Maintained by Northbeam Labs (`support@stemlufs.com`).
