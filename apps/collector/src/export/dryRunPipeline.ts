/**
 * Fake-camera dry run: synthetic landmarks → full crop/encode/store/ZIP path.
 * Used by CI; does not load MediaPipe.
 */

import { buildFrameCrops } from "../capture/cropExport";
import { CropEncodeClient } from "../capture/encodeClient";
import {
  SessionStore,
  type FrameJsonlRow,
  type SessionJson,
} from "../storage/sessionStore";
import { assertCollectorZip } from "./buildZip";
import { computeCollectorKeyboardGeometry } from "../geometry/collectorKeyboard";
import { MACKENZIE_PHRASE_LICENSE } from "../words/phrasesMackenzie";

function syntheticLandmarks478(): Array<{ x: number; y: number; z: number }> {
  const out: Array<{ x: number; y: number; z: number }> = [];
  for (let i = 0; i < 478; i++) {
    const t = i / 478;
    out.push({
      x: 0.35 + 0.3 * Math.sin(t * 6.2),
      y: 0.35 + 0.25 * Math.cos(t * 4.1),
      z: (t - 0.5) * 0.02,
    });
  }
  out[4] = { x: 0.5, y: 0.45, z: 0 };
  out[103] = { x: 0.32, y: 0.28, z: 0 };
  out[150] = { x: 0.3, y: 0.72, z: 0 };
  out[332] = { x: 0.68, y: 0.28, z: 0 };
  out[379] = { x: 0.7, y: 0.72, z: 0 };
  out[151] = { x: 0.5, y: 0.32, z: 0 };
  out[195] = { x: 0.5, y: 0.55, z: 0 };
  return out;
}

function syntheticFullFrame(w = 1920, h = 1080): ImageData {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      data[i] = 40 + (x % 80);
      data[i + 1] = 50 + (y % 60);
      data[i + 2] = 60;
      data[i + 3] = 255;
    }
  }
  for (let y = Math.floor(h * 0.35); y < Math.floor(h * 0.55); y++) {
    for (let x = Math.floor(w * 0.3); x < Math.floor(w * 0.7); x++) {
      const i = (y * w + x) * 4;
      data[i] = 180;
      data[i + 1] = 160;
      data[i + 2] = 140;
    }
  }
  return new ImageData(data, w, h);
}

export type DryRunResult = {
  zipBytes: Uint8Array;
  sessionJson: SessionJson;
  assert: ReturnType<typeof assertCollectorZip>;
  listing: string[];
  frameCount: number;
  medianFrameHz: number;
};

export async function runCollectorDryRun(options?: {
  frameCount?: number;
  participantCode?: string;
  sessionIndex?: number;
}): Promise<DryRunResult> {
  const frameCount = options?.frameCount ?? 30;
  const store = new SessionStore(
    options?.participantCode ?? "dryrun",
    options?.sessionIndex ?? 1,
  );
  await store.init();
  const encoder = new CropEncodeClient();
  const landmarks = syntheticLandmarks478();
  const full = syntheticFullFrame();
  const intervals: number[] = [];
  let lastT = 0;

  for (let i = 0; i < frameCount; i++) {
    const tPerfMs = i * (1000 / 30);
    if (i > 0) intervals.push(tPerfMs - lastT);
    lastT = tPerfMs;

    const crops = buildFrameCrops(full, landmarks);
    const encoded = await encoder.encode(
      i,
      crops.eyeLeft,
      crops.eyeRight,
      crops.face,
      0.9,
    );
    const pad = String(i).padStart(6, "0");
    const eyeLeftPath = `f${pad}_eye_left.jpg`;
    const eyeRightPath = `f${pad}_eye_right.jpg`;
    const facePath = `f${pad}_face.jpg`;

    const row: FrameJsonlRow = {
      frameIndex: i,
      tPerfMs,
      mediaTime: tPerfMs / 1000,
      captureTime: null,
      expectedDisplayTime: tPerfMs,
      dropped: false,
      cropsMissing: false,
      landmarkIndex: i,
      eyeLeftPath,
      eyeRightPath,
      facePath,
      transforms: crops.transforms,
      facialMatrix4x4: [
        1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -550, 1,
      ],
      yawDeg: 0,
      pitchDeg: 0,
      rollDeg: 0,
      faceCentreNormX: 0.5,
      faceCentreNormY: 0.45,
      faceSizeNorm: 0.35,
      irisDiameterPx: 28,
      distanceMm: 550,
      eyeBrightness: 120,
      eyeContrast: 30,
      phase: "dry_run",
      wordId: null,
      highlightKey: null,
      highlightPaintPerfMs: null,
      spaceEvent: false,
      rEvent: false,
      practice: false,
      dotIndex: null,
      dotTargetNormX: null,
      dotTargetNormY: null,
      dotTargetPxX: null,
      dotTargetPxY: null,
      dotTargetMmX: null,
      dotTargetMmY: null,
      dotPhase: null,
      dotPaintPerfMs: null,
    };
    await store.appendFrame(row, landmarks, {
      eyeLeft: encoded.eyeLeft,
      eyeRight: encoded.eyeRight,
      face: encoded.face,
    });
  }

  encoder.dispose();

  const medianInterval =
    intervals.length > 0
      ? [...intervals].sort((a, b) => a - b)[Math.floor(intervals.length / 2)]!
      : null;
  const medianFrameHz =
    medianInterval != null && medianInterval > 0 ? 1000 / medianInterval : null;
  const keyboard = computeCollectorKeyboardGeometry({
    viewportWidthPx: 1440,
    viewportHeightPx: 900,
    mmPerPx: 85.6 / 400,
  });

  const sessionJson: SessionJson = {
    schemaVersion: 1,
    task: "06.0",
    consentVersion: "06.0",
    participantCode: store.participantCode,
    sessionIndex: store.sessionIndex,
    appGitSha: "dry-run",
    userAgent: "collector-dry-run",
    startedAtIso: new Date(0).toISOString(),
    endedAtIso: new Date(frameCount * (1000 / 30)).toISOString(),
    pxPerMm: keyboard.pxPerMm,
    mmPerPx: keyboard.mmPerPx,
    devicePixelRatio: 2,
    window: { width: 1440, height: 900 },
    camera: {
      settings: { width: 1920, height: 1080, frameRate: 30 },
      capabilities: {},
    },
    cameraControlsSamples: [],
    medianFrameIntervalMs: medianInterval,
    medianFrameHz,
    p10FrameHz: medianFrameHz,
    belowTargetHz: medianFrameHz != null ? medianFrameHz < 27 : false,
    targetHz: 27,
    frameCount,
    peakJsHeapBytes: null,
    distanceBaselineMm: 550,
    events: [],
    keyboard,
    wordsMeta: { dryRun: true },
    phrasesLicense: MACKENZIE_PHRASE_LICENSE,
  };
  store.setSession(sessionJson);
  const zipBytes = await store.buildZipStreaming();
  const assert = assertCollectorZip(zipBytes, frameCount);
  return {
    zipBytes,
    sessionJson,
    assert,
    listing: assert.listing,
    frameCount,
    medianFrameHz: medianFrameHz ?? 0,
  };
}
