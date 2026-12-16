export function auditSunoMasteringChecklist(args = {}) {
  const sourceGenerator = (args.source_generator || 'suno').toLowerCase();
  const validGenerators = ['suno', 'udio', 'other_ai', 'hybrid'];
  if (!validGenerators.includes(sourceGenerator)) {
    throw new Error(`Invalid parameter "source_generator": expected one of ${validGenerators.join(', ')}.`);
  }

  const targetPlatform = (args.target_platform || 'all').toLowerCase();
  const validPlatforms = ['spotify', 'apple_music', 'youtube', 'tiktok', 'all'];
  if (!validPlatforms.includes(targetPlatform)) {
    throw new Error(`Invalid parameter "target_platform": expected one of ${validPlatforms.join(', ')}.`);
  }

  const genre = typeof args.genre === 'string' && args.genre.trim() ? args.genre.trim() : 'general';
  const hasMetallicHighs = args.has_metallic_highs !== false;
  const stereoPhaseIssues = Boolean(args.stereo_phase_issues);
  const integratedLufs = typeof args.integrated_lufs === 'number' && Number.isFinite(args.integrated_lufs)
    ? args.integrated_lufs
    : null;
  const truePeakDbtp = typeof args.true_peak_dbtp === 'number' && Number.isFinite(args.true_peak_dbtp)
    ? args.true_peak_dbtp
    : null;

  const targetLufs = targetPlatform === 'apple_music' ? -16.0 : -14.0;
  const maxTruePeak = -1.0;

  const loudnessRisk =
    integratedLufs === null
      ? 'Measure integrated LUFS before limiting; Suno/Udio exports frequently land between -8 and -11 LUFS with clipped inter-sample peaks.'
      : integratedLufs > targetLufs + 1
        ? `Measured ${integratedLufs} LUFS is +${Math.round((integratedLufs - targetLufs) * 100) / 100} dB louder than ${targetLufs} LUFS; streaming normalization will turn this track down and expose harsh limiting artifacts.`
        : integratedLufs < targetLufs - 1.5
          ? `Measured ${integratedLufs} LUFS is quieter than ${targetLufs} LUFS; apply transparent makeup gain + True Peak limiting to avoid sounding weak on YouTube.`
          : `Measured ${integratedLufs} LUFS sits cleanly near the ${targetLufs} LUFS streaming sweet spot.`;

  const truePeakRisk =
    truePeakDbtp === null
      ? 'Check True Peak (4x oversampled); raw AI audio downloads commonly peak above 0.0 dBTP.'
      : truePeakDbtp > maxTruePeak
        ? `Measured True Peak ${truePeakDbtp} dBTP exceeds ${maxTruePeak} dBTP ceiling by +${Math.round((truePeakDbtp - maxTruePeak) * 100) / 100} dB; set an oversampled True Peak limiter ceiling at -1.0 dBTP (or -1.5 dBTP for safety).`
        : `Measured True Peak ${truePeakDbtp} dBTP satisfies <= ${maxTruePeak} dBTP streaming headroom.`;

  const checklist = [
    {
      step: 1,
      id: 'metallic_3_6khz_taming',
      priority: hasMetallicHighs ? 'HIGH' : 'MEDIUM',
      area: '3-6 kHz Metallic Glare & Vocoder Harshness',
      symptom:
        'Suno/Udio vocal harmonics, cymbals, and distorted guitars frequently build up resonant metallic spikes between 3 kHz and 6 kHz.',
      action: [
        'Insert a dynamic EQ in the 3.0-6.0 kHz range with 1-2 medium-narrow bands (Q 2.5-4.5) attenuating -1.5 to -3.5 dB only when harshness spikes.',
        'Follow with a gentle broadband or split-band de-esser between 5.5 kHz and 8.5 kHz (2-3 dB max reduction) to smooth synthetic sibilance.',
        'Avoid static high-shelf air boosts (+dB above 10 kHz), which exaggerate neural vocoder fizz.',
      ],
    },
    {
      step: 2,
      id: 'high_freq_vocoder_shelf',
      priority: hasMetallicHighs ? 'HIGH' : 'MEDIUM',
      area: '14-20 kHz High-Frequency Shimmer & Codec Artifacts',
      symptom:
        'Neural audio codecs often leave grainy high-frequency comb artifacts or abrupt 16 kHz shelves.',
      action: [
        'Inspect the 14-20 kHz band on a spectrogram before adding saturation or exciters.',
        'Apply a smooth 12 dB/oct low-pass filter around 17.5-18.5 kHz (or subtle tape roll-off) if upper-band hiss sounds detached from the drums.',
      ],
    },
    {
      step: 3,
      id: 'stereo_phase_and_low_end',
      priority: stereoPhaseIssues ? 'HIGH' : 'MEDIUM',
      area: 'Stereo Phase Correlation & Low-End Mono Collapse',
      symptom:
        'AI stereo fields can smear bass transients and cause chorus vocals or hi-hats to thin out on phones and club mono systems.',
      action: [
        'High-pass the Side channel (Mid/Side EQ) at 100-130 Hz so sub-bass and kick stay locked in mono.',
        'Check correlation meter in mono fold-down; verify correlation stays safely above +0.3 during choruses.',
        stereoPhaseIssues
          ? 'Reduce Side channel level by 1.0-2.0 dB in the 2-6 kHz band to stabilize phasey vocal reverb tails.'
          : 'Avoid aggressive stereo wideners on already-rendered stereo AI bounces.',
      ],
    },
    {
      step: 4,
      id: 'loudness_penalty_and_true_peak',
      priority:
        (integratedLufs !== null && integratedLufs > targetLufs + 1) ||
        (truePeakDbtp !== null && truePeakDbtp > maxTruePeak)
          ? 'HIGH'
          : 'MEDIUM',
      area: 'Streaming Loudness Penalty & True Peak Limiter Staging',
      symptom: `${loudnessRisk} ${truePeakRisk}`,
      action: [
        `Target ~${targetLufs} LUFS integrated for ${targetPlatform === 'all' ? 'Spotify/YouTube/TikTok (-16 LUFS for Apple Music)' : targetPlatform}.`,
        'Use a 4x oversampled True Peak limiter with ceiling set to -1.0 dBTP (or -2.0 dBTP if intentionally mastering louder than -14 LUFS).',
        'Keep gain reduction modest (1-3 dB max) since AI exports are already heavily compressed at generation time.',
      ],
    },
    {
      step: 5,
      id: 'pre_distribution_wav_delivery',
      priority: 'STANDARD',
      area: 'Pre-Distribution Master WAV Export & Metadata Hygiene',
      symptom:
        'Uploading lossy MP3 downloads directly to DistroKid/TuneCore compounds codec artifacts and risks quality rejection.',
      action: [
        'Export final master as uncompressed 44.1 kHz / 24-bit (or 16-bit with single-pass TPDF dither) stereo PCM WAV.',
        'Run inspect_wav_header on the final WAV file before distribution to confirm 44.1 kHz PCM formatting and zero digital clipping.',
        'Follow your distributor AI disclosure rules (e.g. DistroKid AI Credits) honestly when releasing AI-generated or hybrid tracks.',
      ],
    },
  ];

  return {
    tool: 'audit_suno_mastering_checklist',
    context: {
      source_generator: sourceGenerator,
      genre,
      target_platform: targetPlatform,
      target_lufs: targetLufs,
      max_true_peak_dbtp: maxTruePeak,
      measured_integrated_lufs: integratedLufs,
      measured_true_peak_dbtp: truePeakDbtp,
      has_metallic_highs: hasMetallicHighs,
      stereo_phase_issues: stereoPhaseIssues,
    },
    checklist,
    resources: {
      suno_mastering_guide: 'https://stemlufs.com/suno-mastering',
      audio_normalizer_online: 'https://stemlufs.com/audio-normalizer-online',
      lufs_meter: 'https://stemlufs.com/lufs-meter',
      homepage: 'https://stemlufs.com',
    },
  };
}
