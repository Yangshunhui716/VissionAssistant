import { useState, useCallback, useEffect } from 'react';
import { Platform } from 'react-native';
import { useTensorflowModel } from 'react-native-fast-tflite';
import { useFrameOutput } from 'react-native-vision-camera';
import { scheduleOnRN } from 'react-native-worklets';
import { useSharedValue } from 'react-native-reanimated';
import TextRecognition from '@react-native-ml-kit/text-recognition';

import { useRuntimeConfig } from '../context/RuntimeConfigContext';
import { preprocessFrame } from '../utils/frameProcessor/framePreprocessor';
import { parseYoloOutput } from '../utils/recognitionProcessor/yoloParser';
import {
  OBJECT365_LABELS_VI,
  OBSTACLE_WHITELIST,
  CURRENCY_LABELS_VI,
} from '../utils/recognitionProcessor/labels';
import {
  processGeneralScan,
  resetGeneralScan,
} from '../utils/recognitionProcessor/prominentFinder';
import {
  processSearch,
  resetSearch,
} from '../utils/recognitionProcessor/targetFinder';
import {
  processCurrencyScan,
  resetCurrencyScan,
} from '../utils/recognitionProcessor/currencyScan';
import {
  getDepthFromMidas,
  translateDepthToText,
  interpolateDepthFromBBox,
} from '../utils/spatialProcessor/depthCalculator';
import {
  analyzeSpatialObjectDetails,
  getDirection,
} from '../utils/spatialProcessor/spatialAnalyzer';
import { extractDominantColorFromChw } from '../utils/spatialProcessor/colorAnalyzer';
import { gridWeighting } from '../utils/obstacleAnalyzer/gridWeighting';
import { updateTracks } from '../utils/obstacleAnalyzer/objectTracker';
import { analyzeThreat } from '../utils/obstacleAnalyzer/threatAnalyzer';
import { calculateTTC } from '../utils/obstacleAnalyzer/collisionEstimator';
import { evaluateAdaptiveMidasTrigger } from '../utils/obstacleAnalyzer/adaptiveScheduler';
import { recordBenchmarkTelemetry } from '../utils/benchmark/benchmarkRecorder';
import { analyzeFrameQuality } from '../utils/frameProcessor/frameQuality';
import { FIXED_CONFIG, createBmpBase64 } from '../utils/config/defaultConfig';

const { YOLO_SIZE, MIDAS_SIZE } = FIXED_CONFIG;

const aiDelegates =
  Platform.OS === 'ios' ? ['core-ml', 'metal'] : ['android-gpu'];

const yoloBuffer = new Float32Array(YOLO_SIZE * YOLO_SIZE * 3);
const midasBuffer = new Float32Array(MIDAS_SIZE * MIDAS_SIZE * 3);

const yoloBounds = {
  padX: 0,
  padY: 0,
  newW: YOLO_SIZE,
  newH: YOLO_SIZE,
  dstW: YOLO_SIZE,
  dstH: YOLO_SIZE,
};
const midasBounds = {
  padX: 0,
  padY: 0,
  newW: MIDAS_SIZE,
  newH: MIDAS_SIZE,
  dstW: MIDAS_SIZE,
  dstH: MIDAS_SIZE,
};

let lastSpokenBaseName = '';
let lastSpokenDepthLevel = 0;
let lastSpokenTime = 0;
let lastMotion = '';
let lastContextEmitTime = 0;
let lastContextEmitName = '';

/**
 * @param {any} photoOutput
 * @param {boolean} isObstacleActive
 * @param {string|null} searchTarget
 * @param {any} onSearchComplete
 * @param {boolean} isScanningGeneral
 * @param {any} onGeneralScanComplete
 * @param {boolean} isScanningCurrency
 * @param {any} onCurrencyScanComplete
 * @param {boolean} isScanningText
 * @param {any} onTextScanComplete
 * @param {any} onThreatDetected
 * @param {any} onFrameQuality
 * @param {any} isShaking
 * @param {any} captureTrigger
 * @param {any} onCaptureReportComplete
 * @param {any} benchmarkTrigger
 * @param {any} onBenchmarkProgress
 * @param {any} onBenchmarkComplete
 * @param {((event: any) => void)|null} [onObstacleContextUpdate]
 */
export const useVision = (
  photoOutput,
  isObstacleActive,
  searchTarget,
  onSearchComplete,
  isScanningGeneral,
  onGeneralScanComplete,
  isScanningCurrency,
  onCurrencyScanComplete,
  isScanningText,
  onTextScanComplete,
  onThreatDetected,
  onFrameQuality,
  isShaking,
  captureTrigger,
  onCaptureReportComplete,
  benchmarkTrigger,
  onBenchmarkProgress,
  onBenchmarkComplete,
  onObstacleContextUpdate,
) => {
  const { config } = useRuntimeConfig();
  const visionConfig = config.vision;
  const debugConfig = config.debug;
  const frameQualityConfig = config.frameQuality;
  const yoloConfig = config.yolo;
  const searchConfig = config.search;
  const generalScanConfig = config.generalScan;
  const currencyConfig = config.currency;
  const obstacleConfig = config.obstacle;
  const spatialConfig = config.spatial;

  const yoloObjModel = useTensorflowModel(
    require('../assets/models/yolo26n-objv1-150-320.tflite'),
    aiDelegates,
  );

  const yoloCurrencyModel = useTensorflowModel(
    require('../assets/models/yolo26n_vietnamese_currency_320.tflite'),
    aiDelegates,
  );

  const midasModel = useTensorflowModel(
    require('../assets/models/midas.tflite'),
    aiDelegates,
  );

  const [detectedObj, setDetectedObj] = useState({
    name: '',
    baseName: '',
    depth: '',
    rawDepth: null,
    motion: '',
    threatLevel: 'SAFE',
    ttc: null,
    color: null,
    isLowLight: false,
    updatedAt: 0,
  });

  const [fps, setFps] = useState(0);
  const [aiFps, setAiFps] = useState(0);
  const [latencyMetrics, setLatencyMetrics] = useState(null);

  const updatePerformanceTelemetry = (newFps, newAiFps, metrics) => {
    setFps(prev => (prev === newFps ? prev : newFps));
    setAiFps(prev => (prev === newAiFps ? prev : newAiFps));
    if (metrics) {
      setLatencyMetrics(metrics);
    }
  };

  const [debugImage, setDebugImage] = useState(null);
  const updateDebugImage = b64 => {
    setDebugImage(b64);
  };

  const [objectList, setObjectList] = useState([]);
  const updateList = names => {
    setObjectList(prev => {
      if (
        prev.length === names.length &&
        prev.every((v, i) => v === names[i])
      ) {
        return prev;
      }
      return names;
    });
  };

  const clearAlert = () => {
    setDetectedObj(prev => {
      if (prev.name === '') {
        return prev;
      }
      return {
        name: '',
        baseName: '',
        depth: '',
        rawDepth: null,
        motion: '',
        threatLevel: 'SAFE',
        ttc: null,
        color: null,
        isLowLight: false,
        updatedAt: 0,
      };
    });
  };

  const getDepthLevel = text => {
    if (text === 'Dưới nửa mét') {
      return 4;
    }
    if (text === 'Khoảng 1 mét') {
      return 3;
    }
    if (text === 'Khoảng 2 mét') {
      return 2;
    }
    if (text === 'Khoảng 3 mét') {
      return 1;
    }
    return 0;
  };

  const updateAlert = (
    baseName,
    displayAlertName,
    realDepth,
    motion,
    threatLevel = 'SAFE',
    ttc = null,
    color = null,
    isLowLight = false,
  ) => {
    const depthText =
      realDepth !== null
        ? translateDepthToText(realDepth, spatialConfig)
        : 'Đang ước tính';

    setDetectedObj(prev => {
      if (
        prev.name === displayAlertName &&
        prev.depth === depthText &&
        prev.motion === motion &&
        prev.threatLevel === threatLevel &&
        prev.ttc === ttc &&
        prev.color === color
      ) {
        return prev;
      }

      return {
        name: displayAlertName,
        baseName,
        depth: depthText,
        rawDepth: realDepth,
        motion,
        threatLevel,
        ttc,
        color,
        isLowLight,
        updatedAt: Date.now(),
      };
    });

    if (onObstacleContextUpdate) {
      const contextNow = Date.now();
      if (
        displayAlertName !== lastContextEmitName ||
        contextNow - lastContextEmitTime >= 1000
      ) {
        lastContextEmitTime = contextNow;
        lastContextEmitName = displayAlertName;
        onObstacleContextUpdate({
          baseName,
          displayAlertName,
          depthText,
          rawDepth: realDepth,
          motion,
          threatLevel,
          ttc,
          color,
          isLowLight,
          updatedAt: contextNow,
        });
      }
    }

    const currentDepthLevel = getDepthLevel(depthText);

    if (currentDepthLevel > 0) {
      const now = Date.now();
      const isDifferentTarget = baseName !== lastSpokenBaseName;
      const isCloser = currentDepthLevel > lastSpokenDepthLevel;
      const isMotionChanged = motion !== lastMotion;
      const isMoving = motion !== 'Trạng thái tĩnh';
      const isTimeUp = now - lastSpokenTime > visionConfig.THREAT_COOLDOWN_MS;
      const isCritical = threatLevel === 'CRITICAL';

      let shouldAnnounce = false;
      let speechText = '';

      if (isCritical) {
        // Cảnh báo khẩn cấp bỏ qua cooldown thông thường khi có nguy cơ va chạm tức thời (TTC <= 1.5s)
        if (now - lastSpokenTime > 1000 || isDifferentTarget || isCloser) {
          shouldAnnounce = true;
          speechText = `Nguy hiểm! ${displayAlertName}, cách ${depthText}`;
        }
      } else if (isDifferentTarget) {
        shouldAnnounce = true;
        speechText = `${displayAlertName}, cách ${depthText}`;
      } else if (
        isCloser || isMotionChanged
      ) {
        if (!isMoving && isTimeUp){
          shouldAnnounce = true;
          speechText = `${displayAlertName}, cách ${depthText}`;
        } else if ((isMoving && (now - lastSpokenTime > visionConfig.THREAT_RESET_MS))||isCloser) {
          shouldAnnounce = true;
          speechText = `${depthText}, ${motion}`;
        }
      }

      if (!shouldAnnounce) {
        return;
      }

      lastSpokenBaseName = baseName;
      lastSpokenDepthLevel = currentDepthLevel;
      lastSpokenTime = now;
      lastMotion = motion;

      onThreatDetected(speechText, threatLevel);
    } else {
      if (Date.now() - lastSpokenTime > visionConfig.THREAT_RESET_MS) {
        lastSpokenBaseName = '';
        lastSpokenDepthLevel = 0;
        lastMotion = '';
      }
    }
  };

  const isProcessingText = useSharedValue(false);

  useEffect(() => {
    if (isScanningText) {
      isProcessingText.value = true;
    }
  }, [isScanningText, isProcessingText]);

  const runTextRecognition = useCallback(async () => {
    if (!photoOutput) {
      onTextScanComplete('');
      return;
    }
    try {
      const { filePath } = await photoOutput.capturePhotoToFile(
        {
          flashMode: 'off',
        },
        {},
      );
      const imageUri = filePath.startsWith('file://')
        ? filePath
        : `file://${filePath}`;
      const result = await TextRecognition.recognize(imageUri);
      if (debugConfig.enabled) {
        setDebugImage(imageUri);
      }
      const text = result?.text?.trim() || '';
      onTextScanComplete(text);
    } catch (e) {
      if (debugConfig.logging) {
        console.error('[useVision] Error OCR: ', e);
      }
      onTextScanComplete('');
    } finally {
      isProcessingText.value = false;
    }
  }, [
    photoOutput,
    onTextScanComplete,
    debugConfig.enabled,
    debugConfig.logging,
    isProcessingText
  ]);

  const frameOutput = useFrameOutput(
    {
      pixelFormat: 'rgb',
      onFrame(frame) {
        'worklet';
        try {
          if (
            yoloObjModel.state === 'loaded' &&
            midasModel.state === 'loaded' &&
            yoloCurrencyModel.state === 'loaded'
          ) {
            const now = Date.now();
            const isDebug = Boolean(debugConfig.enabled);
            const isProfiling = isDebug && Boolean(debugConfig.profiling);

            const dispatchAlertIfChanged = (
              baseName,
              displayAlertName,
              rawDepth,
              motion,
              threatLevel = 'SAFE',
              ttc = null,
              color = null,
              isLowLight = false,
            ) => {
              const depthText =
                rawDepth !== null
                  ? translateDepthToText(rawDepth, spatialConfig)
                  : 'Đang ước tính';

              const currentSignature = `${displayAlertName}|${depthText}|${motion}|${threatLevel}|${color || ''}`;
              const timeSinceLastDispatch =
                now - (globalThis.__lastAlertDispatchTime || 0);

              if (
                currentSignature !== globalThis.__lastDispatchedAlertSignature ||
                timeSinceLastDispatch >= visionConfig.ALERT_CLEAR_DELAY_MS ||
                threatLevel === 'CRITICAL'
              ) {
                globalThis.__lastDispatchedAlertSignature = currentSignature;
                globalThis.__lastAlertDispatchTime = now;
                scheduleOnRN(
                  updateAlert,
                  baseName,
                  displayAlertName,
                  rawDepth,
                  motion,
                  threatLevel,
                  ttc,
                  color,
                  isLowLight,
                );
              }
            };

            const resetThreatTrackingState = (shouldClearAlert = true) => {
              globalThis.__lastMidasTime = 0;
              globalThis.__lastThreatTarget = '';
              globalThis.__lastMidasTarget = '';
              globalThis.__pendingMidasTask = null;
              globalThis.__lastThreatArea = 0;
              globalThis.__lastThreatCx = 0;
              globalThis.__lastThreatCy = 0;
              globalThis.__lastAnchorDepth = 0;
              globalThis.__lastAnchorArea = 0;
              globalThis.__lastCurDepth = 0;
              globalThis.__lastDepthSource = '-';
              globalThis.__lastDispatchedAlertSignature = '';
              globalThis.__lastAlertDispatchTime = 0;
              if (shouldClearAlert) {
                scheduleOnRN(clearAlert);
              }
            };

            globalThis.__frameCount = (globalThis.__frameCount || 0) + 1;
            globalThis.__lastFpsTime = globalThis.__lastFpsTime || Date.now();
            if (
              now - globalThis.__lastFpsTime >=
              visionConfig.FPS_UPDATE_INTERVAL_MS
            ) {
              if (isDebug) {
                scheduleOnRN(
                  updatePerformanceTelemetry,
                  globalThis.__frameCount,
                  globalThis.__aiFrameCount || 0,
                  isProfiling && globalThis.__lastYoloMetrics
                    ? globalThis.__lastYoloMetrics
                    : null,
                );
              }
              globalThis.__frameCount = 0;
              globalThis.__aiFrameCount = 0;
              globalThis.__lastFpsTime = now;
            }

            if (isShaking.value) {
              resetThreatTrackingState(true);
              return;
            }

            let forceCapture = false;
            if (isDebug && captureTrigger && captureTrigger.value) {
              forceCapture = true;
              captureTrigger.value = false;
            }

            if (isDebug && benchmarkTrigger && benchmarkTrigger.value) {
              benchmarkTrigger.value = false;
              globalThis.__benchmarkActive = true;
              globalThis.__benchmarkSamples = [];
              if (onBenchmarkProgress) {
                scheduleOnRN(onBenchmarkProgress, 0);
              }
            }

            const frameData = new Uint8Array(frame.getPixelBuffer());
            const tQualityStart = isProfiling ? Date.now() : 0;

            const frameQuality = analyzeFrameQuality(
              frameData,
              frame.width,
              frame.height,
              frameQualityConfig,
              debugConfig.qualityFrame,
            );

            const dtQuality = isProfiling ? Date.now() - tQualityStart : 0;
            globalThis.__lastLumaMean =
              frameQuality.lumaMean !== undefined ? frameQuality.lumaMean : null;

            if (frameQuality.isBad) {
              if (
                now - (globalThis.__lastBlockedWarnTime || 0) >
                visionConfig.BLOCKED_WARN_MS
              ) {
                globalThis.__lastBlockedWarnTime = now;
                scheduleOnRN(onFrameQuality, frameQuality.reason);
              }
              resetThreatTrackingState(false);
              return;
            }

            if (isProcessingText.value) {
              isProcessingText.value = false;
              globalThis.__pendingMidasTask = null;
              if (globalThis.__lastThreatTarget !== '') {
                globalThis.__lastThreatTarget = '';
                scheduleOnRN(clearAlert);
              }
              scheduleOnRN(runTextRecognition);
              return;
            }

            if (isScanningCurrency) {
              globalThis.__pendingMidasTask = null;
              if (globalThis.__lastThreatTarget !== '') {
                globalThis.__lastThreatTarget = '';
                scheduleOnRN(clearAlert);
              }

              const yoloResized = preprocessFrame(
                frameData,
                frame.width,
                frame.height,
                YOLO_SIZE,
                YOLO_SIZE,
                yoloBuffer,
                'CHW',
                frame.orientation,
                frame.isMirrored,
                null,
              );

              const currencyOutputs = yoloCurrencyModel.model.runSync([
                yoloResized.buffer,
              ]);

              const parsedCurrency = parseYoloOutput(
                currencyOutputs,
                YOLO_SIZE,
                currencyConfig.SCORE_THRESHOLD,
                debugConfig.logging,
              );

              const resultCurrencyScan = processCurrencyScan(
                parsedCurrency,
                CURRENCY_LABELS_VI,
                currencyConfig,
              );

              if (resultCurrencyScan.done) {
                scheduleOnRN(onCurrencyScanComplete, resultCurrencyScan.result);
              }

              return;
            } else {
              resetCurrencyScan();
            }

            if (globalThis.__pendingMidasTask) {
              const task = globalThis.__pendingMidasTask;
              globalThis.__pendingMidasTask = null;

              const midasTiming = isProfiling
                ? { opencvMs: 0, chwMs: 0, totalMs: 0 }
                : null;
              const tMidasPrepStart = isProfiling ? Date.now() : 0;

              const midasResized = preprocessFrame(
                frameData,
                frame.width,
                frame.height,
                MIDAS_SIZE,
                MIDAS_SIZE,
                midasBuffer,
                'HWC',
                frame.orientation,
                frame.isMirrored,
                null,
                midasBounds,
                midasTiming,
              );
              const dtMidasPrep = isProfiling
                ? Date.now() - tMidasPrepStart
                : 0;

              if (midasModel.model) {
                const tMidasInferStart = isProfiling ? Date.now() : 0;
                const midasOutputs = midasModel.model.runSync([
                  midasResized.buffer,
                ]);
                const dtMidasInfer = isProfiling
                  ? Date.now() - tMidasInferStart
                  : 0;
                globalThis.__aiFrameCount = (globalThis.__aiFrameCount || 0) + 1;

                if (!globalThis.__lastDepthMap) {
                  globalThis.__lastDepthMap = new Float32Array(midasOutputs[0]);
                } else {
                  globalThis.__lastDepthMap.set(midasOutputs[0]);
                }

                const currentDepthMap = globalThis.__lastDepthMap;
                globalThis.__lastMidasTime = now;

                if (task.type === 'THREAT') {
                  globalThis.__lastMidasTarget = task.targetName;

                  const tRoiStart = isProfiling ? Date.now() : 0;
                  const rawDepth = getDepthFromMidas(
                    task.obj,
                    currentDepthMap,
                    task.yoloBounds,
                    midasBounds,
                    spatialConfig,
                    debugConfig.logging,
                  );
                  const dtRoi = isProfiling ? Date.now() - tRoiStart : 0;

                  if (rawDepth > 0) {
                    globalThis.__lastAnchorDepth = rawDepth;
                    globalThis.__lastAnchorArea = task.currentArea || 0;
                    globalThis.__lastCurDepth = rawDepth;
                    globalThis.__lastDepthSource = 'M';
                  }

                  if (isProfiling) {
                    const dtMidasTotal = dtMidasPrep + dtMidasInfer + dtRoi;
                    console.log(
                      `[Profiler #MiDaS] Total: ${dtMidasTotal}ms | Prep: ${dtMidasPrep}ms | Infer: ${dtMidasInfer}ms | Depth ROI: ${dtRoi}ms | RawDepth: ${Math.round(rawDepth)} | Lum: ${globalThis.__lastLumaMean ?? '-'}`,
                    );
                  }

                  const ttcRes = calculateTTC(
                    task.obj,
                    rawDepth,
                    obstacleConfig,
                  );

                  dispatchAlertIfChanged(
                    task.targetName,
                    task.displayAlertName,
                    rawDepth,
                    task.motionState,
                    ttcRes.threatLevel,
                    ttcRes.ttc,
                    task.colorInfo ? task.colorInfo.color : null,
                    task.colorInfo ? task.colorInfo.isLowLight : false,
                  );
                } else if (task.type === 'SEARCH') {
                  const spatialDetails = analyzeSpatialObjectDetails(
                    task.obj,
                    task.targetName,
                    currentDepthMap,
                    task.yoloBounds,
                    midasBounds,
                    spatialConfig,
                  );
                  spatialDetails.color = task.colorInfo
                    ? task.colorInfo.color
                    : null;
                  spatialDetails.isLowLight = task.colorInfo
                    ? task.colorInfo.isLowLight
                    : false;
                  scheduleOnRN(
                    onSearchComplete,
                    true,
                    spatialDetails.message,
                    spatialDetails,
                  );
                }
              }
              return;
            }

            if (!searchTarget) {
              resetSearch();
            }

            if (!isScanningGeneral) {
              resetGeneralScan();
            }

            const hasOnDemandObjectTask = searchTarget || isScanningGeneral;

            if (!hasOnDemandObjectTask && !isObstacleActive && !forceCapture) {
              if (globalThis.__lastThreatTarget !== '') {
                globalThis.__lastThreatTarget = '';
                scheduleOnRN(clearAlert);
              }

              if (debugConfig.enabled) {
                scheduleOnRN(updateList, []);
                scheduleOnRN(updateDebugImage, null);
              }

              return;
            }

            if (
              !globalThis.__lastProcessTime ||
              now - globalThis.__lastProcessTime > visionConfig.PROCESS_DELAY_MS
            ) {
              globalThis.__lastProcessTime = now;

              const reportData = forceCapture ? {} : null;

              const yoloTiming = isProfiling
                ? { opencvMs: 0, chwMs: 0, totalMs: 0 }
                : null;
              const tPrepStart = isProfiling ? Date.now() : 0;

              const yoloResized = preprocessFrame(
                frameData,
                frame.width,
                frame.height,
                YOLO_SIZE,
                YOLO_SIZE,
                yoloBuffer,
                'CHW',
                frame.orientation,
                frame.isMirrored,
                reportData,
                yoloBounds,
                yoloTiming,
              );
              const dtPrep = isProfiling ? Date.now() - tPrepStart : 0;

              const tInferStart = isProfiling ? Date.now() : 0;
              const objectOutputs = yoloObjModel.model.runSync([
                yoloResized.buffer,
              ]);
              const dtInfer = isProfiling ? Date.now() - tInferStart : 0;
              globalThis.__aiFrameCount = (globalThis.__aiFrameCount || 0) + 1;

              const tParseStart = isProfiling ? Date.now() : 0;
              const parsedObject = parseYoloOutput(
                objectOutputs,
                YOLO_SIZE,
                yoloConfig.CONFIDENCE_THRESHOLD,
                debugConfig.logging,
              );
              const dtParse = isProfiling ? Date.now() - tParseStart : 0;

              if (debugConfig.enabled) {
                if (parsedObject.length > 0) {
                  const currentNames = parsedObject.map(
                    obj => OBJECT365_LABELS_VI[obj.labelIdx],
                  );
                  scheduleOnRN(updateList, [...new Set(currentNames)]);
                } else {
                  scheduleOnRN(updateList, []);
                }

                if (
                  !globalThis.__lastDumpTime ||
                  now - globalThis.__lastDumpTime >
                    visionConfig.DEBUG_DUMP_INTERVAL_MS
                ) {
                  globalThis.__lastDumpTime = now;

                  const b64 = createBmpBase64(
                    yoloBuffer,
                    YOLO_SIZE,
                    YOLO_SIZE,
                    'CHW',
                    parsedObject,
                    OBJECT365_LABELS_VI,
                  );
                  scheduleOnRN(updateDebugImage, b64);
                }

                if (forceCapture && reportData) {
                  const yoloB64 = createBmpBase64(
                    yoloBuffer,
                    YOLO_SIZE,
                    YOLO_SIZE,
                    'CHW',
                    parsedObject,
                    OBJECT365_LABELS_VI,
                  );

                  const midasResized = preprocessFrame(
                    frameData,
                    frame.width,
                    frame.height,
                    MIDAS_SIZE,
                    MIDAS_SIZE,
                    midasBuffer,
                    'HWC',
                    frame.orientation,
                    frame.isMirrored,
                    null,
                    midasBounds,
                  );

                  const midasOutputs = midasModel.model.runSync([
                    midasResized.buffer,
                  ]);
                  const rawDepth = new Float32Array(midasOutputs[0]);
                  const depthPixels = new Uint8Array(
                    MIDAS_SIZE * MIDAS_SIZE * 3,
                  );

                  let minDepth = 999999;
                  let maxDepth = -999999;

                  for (let i = 0; i < rawDepth.length; i++) {
                    if (rawDepth[i] < minDepth) {
                      minDepth = rawDepth[i];
                    }
                    if (rawDepth[i] > maxDepth) {
                      maxDepth = rawDepth[i];
                    }
                  }

                  const depthRange = maxDepth - minDepth || 1;

                  for (let i = 0; i < rawDepth.length; i++) {
                    const v = Math.max(
                      0,
                      Math.min(1, (rawDepth[i] - minDepth) / depthRange),
                    );

                    let r;
                    let g;
                    let b;

                    if (v < 0.25) {
                      const t = v / 0.25;
                      r = Math.round(13 + (126 - 13) * t);
                      g = Math.round(8 + (3 - 8) * t);
                      b = Math.round(135 + (167 - 135) * t);
                    } else if (v < 0.5) {
                      const t = (v - 0.25) / 0.25;
                      r = Math.round(126 + (204 - 126) * t);
                      g = Math.round(3 + (71 - 3) * t);
                      b = Math.round(167 + (120 - 167) * t);
                    } else if (v < 0.75) {
                      const t = (v - 0.5) / 0.25;
                      r = Math.round(204 + (248 - 204) * t);
                      g = Math.round(71 + (149 - 71) * t);
                      b = Math.round(120 + (64 - 120) * t);
                    } else {
                      const t = (v - 0.75) / 0.25;
                      r = Math.round(248 + (240 - 248) * t);
                      g = Math.round(149 + (249 - 149) * t);
                      b = Math.round(64 + (33 - 64) * t);
                    }

                    depthPixels[i * 3] = r;
                    depthPixels[i * 3 + 1] = g;
                    depthPixels[i * 3 + 2] = b;
                  }

                  const scaledBoxes = parsedObject.map(box => {
                    const normalizedX =
                      (box.x - yoloBounds.padX) / yoloBounds.newW;
                    const normalizedY =
                      (box.y - yoloBounds.padY) / yoloBounds.newH;
                    const normalizedW = box.width / yoloBounds.newW;
                    const normalizedH = box.height / yoloBounds.newH;

                    return {
                      x: midasBounds.padX + normalizedX * midasBounds.newW,
                      y: midasBounds.padY + normalizedY * midasBounds.newH,
                      width: normalizedW * midasBounds.newW,
                      height: normalizedH * midasBounds.newH,
                      labelIdx: box.labelIdx,
                      score: box.score,
                    };
                  });

                  const depthB64 = createBmpBase64(
                    depthPixels,
                    MIDAS_SIZE,
                    MIDAS_SIZE,
                    'HWC',
                    scaledBoxes,
                    null,
                  );

                  scheduleOnRN(
                    onCaptureReportComplete,
                    reportData.b1,
                    reportData.b2,
                    reportData.b3,
                    reportData.b4,
                    yoloB64,
                    depthB64,
                  );
                }
              }

              if (searchTarget) {
                if (globalThis.__lastSearchTarget !== searchTarget) {
                  globalThis.__lastSearchTarget = searchTarget;
                  globalThis.__searchLocked = false;
                }

                if (!globalThis.__searchLocked) {
                  const searchResult = processSearch(
                    parsedObject,
                    searchTarget,
                    OBJECT365_LABELS_VI,
                    searchConfig,
                  );

                  if (searchResult.status === 'FOUND') {
                    globalThis.__searchLocked = true;
                    const searchColorInfo = extractDominantColorFromChw(
                      yoloBuffer,
                      searchResult.item,
                      yoloBounds,
                      globalThis.__lastLumaMean ?? null,
                    );
                    const timeSinceLastMidas =
                      now - (globalThis.__lastMidasTime || 0);

                    if (
                      timeSinceLastMidas > visionConfig.MIDAS_SEARCH_INTERVAL_MS
                    ) {
                      globalThis.__pendingMidasTask = {
                        type: 'SEARCH',
                        obj: searchResult.item,
                        targetName: searchTarget,
                        colorInfo: searchColorInfo,
                        yoloBounds: {
                          padX: yoloBounds.padX,
                          padY: yoloBounds.padY,
                          newW: yoloBounds.newW,
                          newH: yoloBounds.newH,
                          dstW: yoloBounds.dstW,
                          dstH: yoloBounds.dstH,
                        },
                      };
                    } else {
                      const spatialDetails = analyzeSpatialObjectDetails(
                        searchResult.item,
                        searchTarget,
                        globalThis.__lastDepthMap,
                        yoloBounds,
                        midasBounds,
                        spatialConfig,
                      );
                      spatialDetails.color = searchColorInfo.color;
                      spatialDetails.isLowLight = searchColorInfo.isLowLight;
                      scheduleOnRN(
                        onSearchComplete,
                        true,
                        spatialDetails.message,
                        spatialDetails,
                      );
                    }
                  } else if (searchResult.status === 'NOT_FOUND') {
                    globalThis.__searchLocked = true;
                    scheduleOnRN(onSearchComplete, false, searchTarget);
                  }
                }
              } else if (isScanningGeneral) {
                const scanProcess = processGeneralScan(
                  parsedObject,
                  OBJECT365_LABELS_VI,
                  yoloBounds,
                  generalScanConfig,
                );
                if (scanProcess.status === 'DONE') {
                  let generalMeta = null;
                  const prominentMeta = scanProcess.prominentMeta;
                  const candidates = scanProcess.sceneCandidates || [];
                  const sceneItems = [];
                  const descParts = [];

                  for (let cIdx = 0; cIdx < candidates.length; cIdx++) {
                    const cand = candidates[cIdx];
                    if (!cand || !cand.box) {
                      continue;
                    }
                    const candZone = getDirection(
                      cand.box,
                      yoloBounds,
                      spatialConfig,
                    );
                    let candRawDepth = null;
                    let candDist = null;
                    if (globalThis.__lastDepthMap) {
                      candRawDepth = getDepthFromMidas(
                        cand.box,
                        globalThis.__lastDepthMap,
                        yoloBounds,
                        midasBounds,
                        spatialConfig,
                      );
                      candDist = translateDepthToText(
                        candRawDepth,
                        spatialConfig,
                      ).toLowerCase();
                    }
                    const candColor = extractDominantColorFromChw(
                      yoloBuffer,
                      cand.box,
                      yoloBounds,
                      globalThis.__lastLumaMean ?? null,
                    );
                    sceneItems.push({
                      label: cand.label,
                      count: cand.count || 1,
                      zone: candZone,
                      rawDepth: candRawDepth,
                      distanceText: candDist,
                      color: candColor.color,
                      isLowLight: candColor.isLowLight,
                    });

                    const qtyPrefix =
                      cand.count && cand.count > 1 ? `${cand.count} ` : '';
                    const dirPrefix =
                      candZone === 'trực diện'
                        ? 'trực diện'
                        : `${candZone}`;
                    const distSuffix = candDist ? ` cách ${candDist}` : '';
                    descParts.push(
                      `${dirPrefix} có ${qtyPrefix}${cand.label}${distSuffix}`,
                    );
                  }

                  if (prominentMeta && prominentMeta.box) {
                    const zone = getDirection(
                      prominentMeta.box,
                      yoloBounds,
                      spatialConfig,
                    );
                    let rawDepth = null;
                    let distanceText = null;
                    if (globalThis.__lastDepthMap) {
                      rawDepth = getDepthFromMidas(
                        prominentMeta.box,
                        globalThis.__lastDepthMap,
                        yoloBounds,
                        midasBounds,
                        spatialConfig,
                      );
                      distanceText = translateDepthToText(
                        rawDepth,
                        spatialConfig,
                      ).toLowerCase();
                    }
                    const prominentColor = extractDominantColorFromChw(
                      yoloBuffer,
                      prominentMeta.box,
                      yoloBounds,
                      globalThis.__lastLumaMean ?? null,
                    );
                    generalMeta = {
                      label: prominentMeta.label,
                      zone,
                      rawDepth,
                      distanceText,
                      color: prominentColor.color,
                      isLowLight: prominentColor.isLowLight,
                      sceneItems,
                      sceneDescription:
                        descParts.length > 0 ? descParts.join(', ') : null,
                    };
                  }
                  scheduleOnRN(
                    onGeneralScanComplete,
                    scanProcess.result,
                    generalMeta,
                  );
                }
              } else if (isObstacleActive) {
                const tTrackStart = isProfiling ? Date.now() : 0;
                const trackedObstacles = updateTracks(
                  parsedObject,
                  now,
                  OBSTACLE_WHITELIST,
                  yoloBounds,
                  obstacleConfig,
                );

                const { mostDangerousTarget, targetName } = gridWeighting(
                  trackedObstacles,
                  OBJECT365_LABELS_VI,
                  globalThis.__lastThreatTarget,
                  obstacleConfig,
                  yoloBounds,
                );

                const motionState = mostDangerousTarget
                  ? mostDangerousTarget.motion
                  : 'Tĩnh';

                if (mostDangerousTarget) {
                  globalThis.__lastThreatSeenTime = now;
                  globalThis.__lastThreatTarget = targetName;

                  const displayAlertName = analyzeThreat(
                    mostDangerousTarget,
                    targetName,
                    trackedObstacles,
                    obstacleConfig,
                    yoloBounds,
                    spatialConfig,
                  );

                  const {
                    shouldTriggerMidas,
                    currentArea,
                    currentCx,
                    currentCy,
                  } = evaluateAdaptiveMidasTrigger(
                    mostDangerousTarget,
                    targetName,
                    globalThis.__lastMidasTarget,
                    {
                      lastArea: globalThis.__lastThreatArea,
                      lastCx: globalThis.__lastThreatCx,
                      lastCy: globalThis.__lastThreatCy,
                      lastTime: globalThis.__lastMidasTime,
                    },
                    now,
                    visionConfig,
                    yoloBounds,
                  );

                  const obstacleColorInfo = extractDominantColorFromChw(
                    yoloBuffer,
                    mostDangerousTarget,
                    yoloBounds,
                    globalThis.__lastLumaMean ?? null,
                  );

                  if (shouldTriggerMidas) {
                    globalThis.__lastThreatArea = currentArea;
                    globalThis.__lastThreatCx = currentCx;
                    globalThis.__lastThreatCy = currentCy;

                    globalThis.__pendingMidasTask = {
                      type: 'THREAT',
                      obj: mostDangerousTarget,
                      targetName: targetName,
                      displayAlertName: displayAlertName,
                      motionState: motionState,
                      currentArea: currentArea,
                      colorInfo: obstacleColorInfo,
                      yoloBounds: {
                        padX: yoloBounds.padX,
                        padY: yoloBounds.padY,
                        newW: yoloBounds.newW,
                        newH: yoloBounds.newH,
                        dstW: yoloBounds.dstW,
                        dstH: yoloBounds.dstH,
                      },
                    };
                  } else {
                    // MiDaS ngủ đông (Sleeping) - Nội suy cự ly quang học từ BBox expansion hoặc tái sử dụng depth map
                    const timeSinceLastMidas =
                      now - (globalThis.__lastMidasTime || 0);
                    let rawDepth = null;
                    if (
                      globalThis.__lastAnchorDepth > 0 &&
                      globalThis.__lastAnchorArea > 0
                    ) {
                      // Nội suy cự ly quang học từ biến thiên diện tích BBox (O(1) CPU, 0% GPU)
                      rawDepth = interpolateDepthFromBBox(
                        globalThis.__lastAnchorDepth,
                        globalThis.__lastAnchorArea,
                        currentArea,
                      );
                      if (rawDepth > 0) {
                        globalThis.__lastCurDepth = rawDepth;
                        globalThis.__lastDepthSource = 'I';
                      }
                    } else if (
                      timeSinceLastMidas > visionConfig.MIDAS_TARGET_DELAY_MS &&
                      globalThis.__lastDepthMap
                    ) {
                      // Fallback: Tra cứu trên depth map nếu chưa có anchor mốc
                      rawDepth = getDepthFromMidas(
                        mostDangerousTarget,
                        globalThis.__lastDepthMap,
                        yoloBounds,
                        midasBounds,
                        spatialConfig,
                        debugConfig.logging,
                      );
                      if (rawDepth > 0) {
                        globalThis.__lastAnchorDepth = rawDepth;
                        globalThis.__lastAnchorArea = currentArea;
                        globalThis.__lastCurDepth = rawDepth;
                        globalThis.__lastDepthSource = 'M';
                      }
                    }

                    const ttcRes = calculateTTC(
                      mostDangerousTarget,
                      rawDepth,
                      obstacleConfig,
                    );

                    dispatchAlertIfChanged(
                      targetName,
                      displayAlertName,
                      rawDepth,
                      motionState,
                      ttcRes.threatLevel,
                      ttcRes.ttc,
                      obstacleColorInfo.color,
                      obstacleColorInfo.isLowLight,
                    );
                  }
                } else {
                  const timeSinceLastSeen =
                    now - (globalThis.__lastThreatSeenTime || 0);

                  if (
                    globalThis.__lastThreatTarget !== '' &&
                    timeSinceLastSeen > visionConfig.ALERT_CLEAR_DELAY_MS
                  ) {
                    resetThreatTrackingState(true);
                  }
                }

                const dtTrack = isProfiling ? Date.now() - tTrackStart : 0;

                if (isProfiling) {
                  const dtTotal =
                    dtQuality + dtPrep + dtInfer + dtParse + dtTrack;
                  globalThis.__lastYoloMetrics = {
                    total: dtTotal,
                    prep: dtPrep,
                    chw: yoloTiming?.chwMs || 0,
                    infer: dtInfer,
                    track: dtTrack,
                    rawDepth:
                      globalThis.__lastAnchorDepth > 0
                        ? Math.round(globalThis.__lastAnchorDepth)
                        : null,
                    curDepth:
                      globalThis.__lastCurDepth > 0
                        ? Math.round(globalThis.__lastCurDepth)
                        : null,
                    depthSource: globalThis.__lastDepthSource || '-',
                    luma: globalThis.__lastLumaMean ?? null,
                    depthTarget:
                      globalThis.__lastMidasTarget ||
                      globalThis.__lastThreatTarget ||
                      '-',
                  };
                  globalThis.__profilerCount =
                    (globalThis.__profilerCount || 0) + 1;
                  if (globalThis.__profilerCount % 4 === 0) {
                    console.log(
                      `[Profiler #YOLO] Total: ${dtTotal}ms | Quality: ${dtQuality}ms | Prep: ${dtPrep}ms (OpenCV: ${yoloTiming?.opencvMs || 0}ms, CHW: ${yoloTiming?.chwMs || 0}ms) | Infer: ${dtInfer}ms | Parse: ${dtParse}ms | Track&Threat: ${dtTrack}ms`,
                    );
                  }

                  recordBenchmarkTelemetry(
                    trackedObstacles,
                    mostDangerousTarget,
                    targetName,
                    motionState,
                    {
                      dtQuality,
                      dtPrep,
                      opencvMs: yoloTiming?.opencvMs || 0,
                      chwMs: yoloTiming?.chwMs || 0,
                      dtInfer,
                      dtParse,
                      dtTrack,
                      dtTotal,
                    },
                    scheduleOnRN,
                    onBenchmarkProgress,
                    onBenchmarkComplete,
                  );
                }
              }

              if (!isObstacleActive && globalThis.__lastThreatTarget !== '') {
                globalThis.__lastThreatTarget = '';
                scheduleOnRN(clearAlert);
              }
            }
          }
        } catch (e) {
          if (debugConfig.logging) {
            console.error('[useVision] Error Worklet:', String(e));
          }
        } finally {
          frame.dispose();
        }
      },
    },
    [
      isObstacleActive,
      searchTarget,
      isScanningGeneral,
      isScanningCurrency,
      isScanningText,
      isProcessingText,
      runTextRecognition,
      visionConfig,
      debugConfig,
      frameQualityConfig,
      yoloConfig,
      searchConfig,
      generalScanConfig,
      currencyConfig,
      obstacleConfig,
      spatialConfig,
      benchmarkTrigger,
      onBenchmarkProgress,
      onBenchmarkComplete,
    ],
  );

  return {
    frameOutput,
    fps,
    aiFps,
    latencyMetrics,
    objectList,
    detectedObj,
    isModelsLoaded:
      yoloObjModel.state === 'loaded' &&
      midasModel.state === 'loaded' &&
      yoloCurrencyModel.state === 'loaded',
    debugImage,
  };
};
