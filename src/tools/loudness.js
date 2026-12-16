export const PLATFORM_SPECS = {
  spotify: {
    id: 'spotify',
    name: 'Spotify',
    target_lufs: -14.0,
    max_true_peak_dbtp: -1.0,
    loud_master_recommended_peak_dbtp: -2.0,
    tolerance_db: 1.0,
    normalization_behavior:
      'Normalizes playback to -14 LUFS by default. Tracks louder than -14 LUFS are turned down; keep True Peak <= -1.0 dBTP (or <= -2.0 dBTP if mastering louder than -14 LUFS) to prevent Ogg/AAC transcoding distortion.',
    tool_url: 'https://stemlufs.com/lufs-meter',
  },
  apple_music: {
    id: 'apple_music',
    name: 'Apple Music',
    target_lufs: -16.0,
    max_true_peak_dbtp: -1.0,
    tolerance_db: 1.0,
    normalization_behavior:
      'Sound Check normalizes albums and tracks around -16 LUFS with -1.0 dBTP True Peak ceiling for Apple Digital Masters compatibility.',
    tool_url: 'https://stemlufs.com/lufs-meter',
  },
  youtube: {
    id: 'youtube',
    name: 'YouTube',
    target_lufs: -14.0,
    max_true_peak_dbtp: -1.0,
    tolerance_db: 1.0,
    normalization_behavior:
      'Turns down content louder than -14 LUFS, but does not boost tracks quieter than -14 LUFS. Aim near -14 LUFS with True Peak <= -1.0 dBTP.',
    tool_url: 'https://stemlufs.com/lufs-meter',
  },
  tiktok: {
    id: 'tiktok',
    name: 'TikTok',
    target_lufs: -14.0,
    max_true_peak_dbtp: -1.0,
    tolerance_db: 1.0,
    normalization_behavior:
      'Short-form mobile playback normalizes around -14 LUFS with -1.0 dBTP ceiling to prevent mobile speaker clipping.',
    tool_url: 'https://stemlufs.com/lufs-meter',
  },
  acx: {
    id: 'acx',
    name: 'ACX Audiobook',
    rms_min_db: -23.0,
    rms_max_db: -18.0,
    rms_ideal_db: -20.5,
    max_peak_db: -3.0,
    max_noise_floor_db: -60.0,
    normalization_behavior:
      'ACX / Audible submission requires RMS between -23 dB and -18 dB, peak levels no higher than -3.0 dB, and noise floor no higher than -60.0 dB.',
    tool_url: 'https://stemlufs.com/acx-audiobook-mastering',
  },
};

function round2(n) {
  return Math.round(n * 100) / 100;
}

function assertFiniteNumber(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`Invalid parameter "${name}": expected a finite number.`);
  }
}

function evaluateStreamingPlatform(spec, integratedLufs, truePeakDbtp) {
  const deviationDb = round2(integratedLufs - spec.target_lufs);
  const recommendedGainDb = round2(spec.target_lufs - integratedLufs);

  let loudnessStatus = 'PASS';
  let loudnessNote = `Within +/-${spec.tolerance_db} dB of ${spec.target_lufs} LUFS target.`;

  if (deviationDb > spec.tolerance_db) {
    loudnessStatus = 'WARN';
    loudnessNote = `Louder than ${spec.target_lufs} LUFS by +${deviationDb} dB; ${spec.name} will turn the track down by ~${Math.abs(recommendedGainDb)} dB.`;
  } else if (deviationDb < -spec.tolerance_db) {
    loudnessStatus = 'WARN';
    loudnessNote = `Quieter than ${spec.target_lufs} LUFS by ${Math.abs(deviationDb)} dB; apply +${recommendedGainDb} dB makeup gain (watching True Peak ceiling).`;
  }

  let peakStatus = 'NOT_PROVIDED';
  let peakOvershootDb = null;
  let projectedPeakAfterGainDbtp = null;
  let peakNote = 'Provide true_peak_dbtp to verify inter-sample peak headroom.';

  if (truePeakDbtp !== undefined) {
    const effectiveCeiling =
      spec.id === 'spotify' && integratedLufs > -13.0
        ? spec.loud_master_recommended_peak_dbtp
        : spec.max_true_peak_dbtp;
    peakOvershootDb = round2(truePeakDbtp - spec.max_true_peak_dbtp);
    projectedPeakAfterGainDbtp = round2(truePeakDbtp + recommendedGainDb);

    if (truePeakDbtp > spec.max_true_peak_dbtp) {
      peakStatus = 'FAIL';
      peakNote = `Exceeds ${spec.max_true_peak_dbtp} dBTP limit by +${peakOvershootDb} dB. Lower limiter ceiling to ${spec.max_true_peak_dbtp} dBTP (or ${effectiveCeiling} dBTP for loud masters).`;
    } else if (spec.id === 'spotify' && integratedLufs > -13.0 && truePeakDbtp > -2.0) {
      peakStatus = 'WARN';
      peakNote = `Passes -1.0 dBTP ceiling, but Spotify recommends <= -2.0 dBTP when mastering louder than -14 LUFS.`;
    } else {
      peakStatus = 'PASS';
      peakNote = `True Peak ${truePeakDbtp} dBTP complies with <= ${spec.max_true_peak_dbtp} dBTP ceiling.`;
    }

    if (recommendedGainDb > 0 && projectedPeakAfterGainDbtp > spec.max_true_peak_dbtp) {
      peakNote += ` Applying +${recommendedGainDb} dB linear gain alone would push True Peak to ${projectedPeakAfterGainDbtp} dBTP; use a True Peak limiter capped at ${spec.max_true_peak_dbtp} dBTP.`;
    }
  }

  let overallStatus = 'PASS';
  if (peakStatus === 'FAIL') {
    overallStatus = 'FAIL';
  } else if (loudnessStatus === 'WARN' || peakStatus === 'WARN') {
    overallStatus = 'WARN';
  }

  return {
    platform: spec.id,
    name: spec.name,
    status: overallStatus,
    targets: {
      integrated_lufs: spec.target_lufs,
      max_true_peak_dbtp: spec.max_true_peak_dbtp,
    },
    measured: {
      integrated_lufs: round2(integratedLufs),
      true_peak_dbtp: truePeakDbtp !== undefined ? round2(truePeakDbtp) : null,
    },
    deviation_lufs_db: deviationDb,
    recommended_gain_adjustment_db: recommendedGainDb,
    true_peak_overshoot_db: peakOvershootDb,
    projected_true_peak_after_linear_gain_dbtp: projectedPeakAfterGainDbtp,
    loudness_status: loudnessStatus,
    peak_status: peakStatus,
    notes: [loudnessNote, peakNote],
    reference_url: spec.tool_url,
  };
}

function evaluateAcx(spec, { integrated_lufs, rms_db, true_peak_dbtp, noise_floor_db }) {
  const effectiveRms = rms_db !== undefined ? rms_db : integrated_lufs;
  const rmsEstimatedFromLufs = rms_db === undefined && integrated_lufs !== undefined;

  let rmsStatus = 'NOT_PROVIDED';
  let recommendedGainDb = 0;
  let rmsNote = 'Provide rms_db (or integrated_lufs as an approximation) to verify ACX -23 to -18 dB RMS range.';

  if (effectiveRms !== undefined) {
    if (effectiveRms < spec.rms_min_db) {
      rmsStatus = 'FAIL';
      recommendedGainDb = round2(spec.rms_ideal_db - effectiveRms);
      rmsNote = `Too quiet (${round2(effectiveRms)} dB vs -23 to -18 dB RMS). Boost by +${recommendedGainDb} dB toward -20.5 dB RMS (checking -3.0 dB peak ceiling).`;
    } else if (effectiveRms > spec.rms_max_db) {
      rmsStatus = 'FAIL';
      recommendedGainDb = round2(spec.rms_ideal_db - effectiveRms);
      rmsNote = `Too loud (${round2(effectiveRms)} dB vs -23 to -18 dB RMS). Attenuate by ${recommendedGainDb} dB toward -20.5 dB RMS.`;
    } else {
      rmsStatus = 'PASS';
      recommendedGainDb = 0;
      rmsNote = `Inside ACX -23 to -18 dB RMS compliance window (${round2(effectiveRms)} dB).`;
    }
    if (rmsEstimatedFromLufs) {
      rmsNote += ' Note: estimated from integrated_lufs; verify exact ACX RMS in a dedicated meter before final upload.';
    }
  }

  let peakStatus = 'NOT_PROVIDED';
  let peakOvershootDb = null;
  let peakNote = 'Provide true_peak_dbtp to verify ACX <= -3.0 dB peak limit.';
  if (true_peak_dbtp !== undefined) {
    peakOvershootDb = round2(true_peak_dbtp - spec.max_peak_db);
    if (true_peak_dbtp > spec.max_peak_db) {
      peakStatus = 'FAIL';
      peakNote = `Peak ${round2(true_peak_dbtp)} dB exceeds ACX -3.0 dB ceiling by +${peakOvershootDb} dB. Apply a limiter at -3.1 dB to -3.5 dB.`;
    } else {
      peakStatus = 'PASS';
      peakNote = `Peak ${round2(true_peak_dbtp)} dB meets ACX <= -3.0 dB requirement.`;
    }
  }

  let noiseFloorStatus = 'NOT_PROVIDED';
  let noiseFloorNote = 'Provide noise_floor_db to verify ACX <= -60.0 dB noise floor requirement.';
  if (noise_floor_db !== undefined) {
    if (noise_floor_db > spec.max_noise_floor_db) {
      noiseFloorStatus = 'FAIL';
      noiseFloorNote = `Noise floor ${round2(noise_floor_db)} dB exceeds ACX -60.0 dB ceiling by +${round2(noise_floor_db - spec.max_noise_floor_db)} dB. Apply gentle spectral denoise or room-tone cleanup.`;
    } else {
      noiseFloorStatus = 'PASS';
      noiseFloorNote = `Noise floor ${round2(noise_floor_db)} dB meets ACX <= -60.0 dB ceiling.`;
    }
  }

  let overallStatus = 'PASS';
  if (rmsStatus === 'FAIL' || peakStatus === 'FAIL' || noiseFloorStatus === 'FAIL') {
    overallStatus = 'FAIL';
  } else if (rmsEstimatedFromLufs || rmsStatus === 'NOT_PROVIDED' || peakStatus === 'NOT_PROVIDED' || noiseFloorStatus === 'NOT_PROVIDED') {
    overallStatus = 'WARN';
  }

  return {
    platform: spec.id,
    name: spec.name,
    status: overallStatus,
    targets: {
      rms_range_db: [spec.rms_min_db, spec.rms_max_db],
      max_peak_db: spec.max_peak_db,
      max_noise_floor_db: spec.max_noise_floor_db,
    },
    measured: {
      rms_db: effectiveRms !== undefined ? round2(effectiveRms) : null,
      rms_estimated_from_lufs: rmsEstimatedFromLufs,
      true_peak_dbtp: true_peak_dbtp !== undefined ? round2(true_peak_dbtp) : null,
      noise_floor_db: noise_floor_db !== undefined ? round2(noise_floor_db) : null,
    },
    recommended_gain_adjustment_db: recommendedGainDb,
    peak_overshoot_db: peakOvershootDb,
    rms_status: rmsStatus,
    peak_status: peakStatus,
    noise_floor_status: noiseFloorStatus,
    notes: [rmsNote, peakNote, noiseFloorNote],
    reference_url: spec.tool_url,
  };
}

export function checkLoudnessTargets(args = {}) {
  const platform = (args.platform || 'all').toLowerCase();
  const validPlatforms = ['spotify', 'apple_music', 'youtube', 'tiktok', 'acx', 'all'];
  if (!validPlatforms.includes(platform)) {
    throw new Error(`Invalid parameter "platform": expected one of ${validPlatforms.join(', ')}.`);
  }

  if (args.integrated_lufs !== undefined) {
    assertFiniteNumber(args.integrated_lufs, 'integrated_lufs');
    if (args.integrated_lufs < -90 || args.integrated_lufs > 6) {
      throw new Error('Invalid parameter "integrated_lufs": expected a value between -90 and +6 LUFS.');
    }
  }
  if (args.true_peak_dbtp !== undefined) {
    assertFiniteNumber(args.true_peak_dbtp, 'true_peak_dbtp');
    if (args.true_peak_dbtp < -90 || args.true_peak_dbtp > 12) {
      throw new Error('Invalid parameter "true_peak_dbtp": expected a value between -90 and +12 dBTP.');
    }
  }
  if (args.rms_db !== undefined) {
    assertFiniteNumber(args.rms_db, 'rms_db');
  }
  if (args.noise_floor_db !== undefined) {
    assertFiniteNumber(args.noise_floor_db, 'noise_floor_db');
  }

  if (platform !== 'acx' && args.integrated_lufs === undefined) {
    throw new Error('Parameter "integrated_lufs" is required for streaming platform checks.');
  }
  if (platform === 'acx' && args.rms_db === undefined && args.integrated_lufs === undefined) {
    throw new Error('Provide either "rms_db" or "integrated_lufs" for ACX Audiobook compliance checks.');
  }

  const targetsToCheck =
    platform === 'all'
      ? ['spotify', 'apple_music', 'youtube', 'tiktok', 'acx']
      : [platform];

  const results = targetsToCheck.map((key) => {
    const spec = PLATFORM_SPECS[key];
    if (key === 'acx') {
      return evaluateAcx(spec, args);
    }
    return evaluateStreamingPlatform(spec, args.integrated_lufs, args.true_peak_dbtp);
  });

  return {
    tool: 'check_loudness_targets',
    platform_filter: platform,
    summary: {
      total_checked: results.length,
      passed: results.filter((r) => r.status === 'PASS').length,
      warnings: results.filter((r) => r.status === 'WARN').length,
      failed: results.filter((r) => r.status === 'FAIL').length,
    },
    results,
    resources: {
      lufs_meter: 'https://stemlufs.com/lufs-meter',
      acx_audiobook_mastering: 'https://stemlufs.com/acx-audiobook-mastering',
      homepage: 'https://stemlufs.com',
    },
  };
}
