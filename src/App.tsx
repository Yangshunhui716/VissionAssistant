import { useEffect, useCallback, useState, useRef } from 'react';
import { StyleSheet, View, Platform } from 'react-native';
import {
  Camera,
  useCameraDevice,
  useCameraPermission,
  useMicrophonePermission,
  usePhotoOutput,
} from 'react-native-vision-camera';
import { useSharedValue } from 'react-native-reanimated';
import RNFS from 'react-native-fs';

import {
  RuntimeConfigProvider,
  useRuntimeConfig,
} from './context/RuntimeConfigContext';

import { useFeedbackController } from './cores/useFeedbackController';
import { useVoiceCommand } from './cores/useVoiceCommand';
import { useVision } from './cores/useVision';

import { StatusScreen } from './components/StatusScreen';
import { UIOverlay } from './components/UIOverlay';
import { DebugOverlay } from './components/DebugOverlay';
import { DebugPanel } from './components/DebugPanel';

import {
  startMotionGuard,
  stopMotionGuard,
} from './utils/sensorProcessor/motionDetector';
import { buildBenchmarkCsv } from './utils/benchmark/benchmarkRecorder';
import { PROMPTS } from './utils/languageProcessor/feedbackPrompts';
import {
  CONTEXT_SOURCES,
  createSessionContext,
} from './utils/contextProcessor/sessionContext';
import { buildContextResponse } from './utils/contextProcessor/contextResponder';

interface SceneItemMeta {
  label: string;
  count?: number;
  zone?: string | null;
  distanceText?: string | null;
  rawDepth?: number | null;
  color?: string | null;
  isLowLight?: boolean;
}

interface SpatialTargetMeta {
  name?: string;
  label?: string;
  zone?: string | null;
  distanceText?: string | null;
  rawDepth?: number | null;
  color?: string | null;
  isLowLight?: boolean;
  sceneItems?: SceneItemMeta[];
  sceneDescription?: string | null;
  message?: string;
}

interface ObstacleContextEvent {
  baseName: string;
  displayAlertName: string;
  depthText: string;
  rawDepth: number | null;
  motion: string;
  threatLevel: 'CRITICAL' | 'WARNING' | 'SAFE';
  ttc: number | null;
  color?: string | null;
  isLowLight?: boolean;
  updatedAt: number;
}

interface FollowUpQueryEvent {
  intent: string;
  targetName: string | null;
  confidence: number;
  referencePronoun: string | null;
  requestedSide: string | null;
  utterance: string;
}

interface VoiceCommandEvent {
  intent: string;
  targetName: string | null;
  utterance: string;
  responseText: string | null;
}

const AppContent: React.FC = () => {
  const camera = useCameraDevice('back');
  const photoOutput = usePhotoOutput();

  const {
    hasPermission: hasCameraPermission,
    requestPermission: requestCameraPermission,
  } = useCameraPermission();

  const {
    hasPermission: hasMicPermission,
    requestPermission: requestMicPermission,
  } = useMicrophonePermission();

  const isShaking = useSharedValue<boolean>(false);
  const captureTrigger = useSharedValue<boolean>(false);
  const benchmarkTrigger = useSharedValue<boolean>(false);
  const [benchmarkProgress, setBenchmarkProgress] = useState<number | null>(null);
  const [benchmarkCountdown, setBenchmarkCountdown] = useState<number | null>(null);
  const [benchmarkSaved, setBenchmarkSaved] = useState<boolean>(false);

  const [appState, setAppState] = useState('SLEEP');
  const [isObstacleActive, setIsObstacleActive] = useState(true);
  const [targetToFind, setTargetToFind] = useState(null);
  const [isScanningGeneral, setIsScanningGeneral] = useState(false);
  const [isScanningCurrency, setIsScanningCurrency] = useState(false);
  const [isScanningText, setIsScanningText] = useState(false);
  const [showDebugPanel, setShowDebugPanel] = useState(false);

  const obstacleWasActiveRef = useRef(false);

  const { config, isLoaded } = useRuntimeConfig();

  const sessionContextRef = useRef<ReturnType<typeof createSessionContext> | null>(
    null,
  );
  if (!sessionContextRef.current) {
    sessionContextRef.current = createSessionContext(config?.context);
  }

  useEffect(() => {
    if (config?.context && sessionContextRef.current) {
      sessionContextRef.current.updateConfig(config.context);
    }
  }, [config?.context]);

  const { uiTranscript, playFeedback, stopFeedback, isTtsSpeaking, haptics } =
    useFeedbackController();

  const handleVoiceCommandAnalyzed = useCallback(
    (event: VoiceCommandEvent) => {
      sessionContextRef.current?.recordTurn({
        role: 'USER',
        intent: event.intent,
        utterance: event.utterance,
        targetLabel: event.targetName,
        responseText: event.responseText,
      });
    },
    [],
  );

  const handleFollowUpQuery = useCallback(
    (query: FollowUpQueryEvent): string | null => {
      const ctx = sessionContextRef.current;
      if (!ctx) {
        return null;
      }
      const response = buildContextResponse(query, ctx);
      ctx.recordTurn({
        role: 'ASSISTANT',
        intent: query.intent,
        utterance: query.utterance,
        targetLabel: response.targetLabel || null,
        responseText: response.tts,
      });
      playFeedback({
        ui: response.ui,
        tts: response.tts,
        priority: response.priority,
      });
      return response.tts;
    },
    [playFeedback],
  );

  const { manualWakeUp, manualStop } = useVoiceCommand(
    hasMicPermission,
    playFeedback,
    haptics,
    setAppState,
    setIsObstacleActive,
    setTargetToFind,
    setIsScanningGeneral,
    setIsScanningCurrency,
    setIsScanningText,
    stopFeedback,
    isTtsSpeaking,
    handleVoiceCommandAnalyzed,
    handleFollowUpQuery,
  );

  const handleSearchComplete = useCallback(
    (
      isFound: boolean,
      spatialMessage: string,
      spatialMeta?: SpatialTargetMeta | null,
    ) => {
      setTargetToFind(null);

      if (isFound) {
        const promptObj = PROMPTS.find.found(spatialMessage);
        sessionContextRef.current?.recordTarget({
          source: CONTEXT_SOURCES.SEARCH,
          label: spatialMeta?.name || spatialMessage,
          zone: spatialMeta?.zone ?? null,
          distanceText: spatialMeta?.distanceText ?? null,
          rawDepth: spatialMeta?.rawDepth ?? null,
          color: spatialMeta?.color ?? null,
          isLowLight: Boolean(spatialMeta?.isLowLight),
          summaryText: promptObj.tts,
        });
        sessionContextRef.current?.recordTurn({
          role: 'ASSISTANT',
          intent: 'FIND_RESULT',
          targetLabel: spatialMeta?.name || null,
          responseText: promptObj.tts,
        });
        playFeedback(promptObj);
      } else {
        const promptObj = PROMPTS.find.notFound(spatialMessage);
        sessionContextRef.current?.recordTurn({
          role: 'ASSISTANT',
          intent: 'FIND_NOT_FOUND',
          targetLabel: spatialMessage,
          responseText: promptObj.tts,
        });
        playFeedback(promptObj);
      }
    },
    [playFeedback],
  );

  const handleGeneralScanComplete = useCallback(
    (foundItems: string[], scanMeta?: SpatialTargetMeta | null) => {
      setIsScanningGeneral(false);

      if (foundItems && foundItems.length > 0) {
        const promptObj = scanMeta?.sceneDescription
          ? PROMPTS.scan.sceneResult(scanMeta.sceneDescription)
          : PROMPTS.scan.result(foundItems[0]);
        sessionContextRef.current?.recordTarget({
          source: CONTEXT_SOURCES.GENERAL,
          label: scanMeta?.label || foundItems[0],
          zone: scanMeta?.zone ?? null,
          distanceText: scanMeta?.distanceText ?? null,
          rawDepth: scanMeta?.rawDepth ?? null,
          color: scanMeta?.color ?? null,
          isLowLight: Boolean(scanMeta?.isLowLight),
          sceneItems: scanMeta?.sceneItems,
          summaryText: promptObj.tts,
        });
        sessionContextRef.current?.recordTurn({
          role: 'ASSISTANT',
          intent: 'GENERAL_RESULT',
          targetLabel: scanMeta?.label || foundItems[0],
          responseText: promptObj.tts,
        });
        playFeedback(promptObj);
      } else {
        playFeedback(PROMPTS.scan.empty);
      }
    },
    [playFeedback],
  );

  const handleCurrencyScanComplete = useCallback(
    (currency: string) => {
      setIsScanningCurrency(false);

      if (currency) {
        const promptObj = PROMPTS.currency.result(currency);
        sessionContextRef.current?.recordTarget({
          source: CONTEXT_SOURCES.CURRENCY,
          label: currency,
          summaryText: promptObj.tts,
        });
        sessionContextRef.current?.recordTurn({
          role: 'ASSISTANT',
          intent: 'CURRENCY_RESULT',
          targetLabel: currency,
          responseText: promptObj.tts,
        });
        playFeedback(promptObj);
      } else {
        playFeedback(PROMPTS.currency.empty);
      }
    },
    [playFeedback],
  );

  const handleTextScanComplete = useCallback(
    (text: string) => {
      setIsScanningText(false);

      if (text) {
        const promptObj = PROMPTS.text.result(text);
        sessionContextRef.current?.recordTarget({
          source: CONTEXT_SOURCES.TEXT,
          label: text,
          summaryText: promptObj.tts,
        });
        sessionContextRef.current?.recordTurn({
          role: 'ASSISTANT',
          intent: 'TEXT_RESULT',
          targetLabel: text,
          responseText: promptObj.tts,
        });
        playFeedback(promptObj);
      } else {
        playFeedback(PROMPTS.text.empty);
      }
    },
    [playFeedback],
  );

  const handleThreatDetected = useCallback(
    (
      threatMessage: string,
      threatLevel: 'CRITICAL' | 'WARNING' | 'SAFE' = 'SAFE',
    ) => {
      if (threatLevel === 'CRITICAL') {
        haptics.emergency();
        playFeedback(PROMPTS.obstacle.critical(threatMessage));
      } else if (threatLevel === 'WARNING') {
        haptics.warning();
        playFeedback(PROMPTS.obstacle.warning(threatMessage));
      } else {
        haptics.error();
        playFeedback(PROMPTS.obstacle.threat(threatMessage));
      }
    },
    [playFeedback, haptics],
  );

  const handleFrameQuality = useCallback(
    (frameQualityReason: string) => {
      haptics.error();
      playFeedback(PROMPTS.alert.frameQuality(frameQualityReason));
    },
    [playFeedback, haptics],
  );

  const handleCaptureReportComplete = useCallback(
    async (
      original: string,
      rotated: string,
      scaled: string,
      padding: string,
      yoloBmp: string,
      depthBmp: string,
    ) => {
      try {
        const dir =
          Platform.OS === 'android'
            ? RNFS.ExternalDirectoryPath
            : RNFS.DocumentDirectoryPath;

        const ts = Date.now();

        await RNFS.writeFile(
          `${dir}/${ts}_1_ORI.bmp`,
          original.replace('data:image/bmp;base64,', ''),
          'base64',
        );

        await RNFS.writeFile(
          `${dir}/${ts}_2_ROTATE.bmp`,
          rotated.replace('data:image/bmp;base64,', ''),
          'base64',
        );

        await RNFS.writeFile(
          `${dir}/${ts}_3_SCALE.bmp`,
          scaled.replace('data:image/bmp;base64,', ''),
          'base64',
        );

        await RNFS.writeFile(
          `${dir}/${ts}_4_PADDING.bmp`,
          padding.replace('data:image/bmp;base64,', ''),
          'base64',
        );

        await RNFS.writeFile(
          `${dir}/${ts}_5_YOLO.bmp`,
          yoloBmp.replace('data:image/bmp;base64,', ''),
          'base64',
        );

        await RNFS.writeFile(
          `${dir}/${ts}_6_MIDAS.bmp`,
          depthBmp.replace('data:image/bmp;base64,', ''),
          'base64',
        );

        console.log(`Đã lưu 6 ảnh vào:\n${dir}`);

        playFeedback({
          ui: `Đã lưu 6 ảnh vào:\n${dir}`,
          tts: null,
          priority: 1,
        });
      } catch (e) {
        console.error('Lỗi lưu ảnh:', e);
      }
    },
    [playFeedback],
  );


  useEffect(() => {
    if (benchmarkCountdown === null) return;
    if (benchmarkCountdown > 0) {
      const timer = setTimeout(() => {
        setBenchmarkCountdown(prev => (prev !== null && prev > 1 ? prev - 1 : 0));
      }, 1000);
      return () => clearTimeout(timer);
    }
    if (benchmarkCountdown === 0) {
      setBenchmarkCountdown(null);
      benchmarkTrigger.value = true;
      playFeedback(PROMPTS.benchmark.start);
    }
  }, [benchmarkCountdown, benchmarkTrigger, playFeedback]);

  const handleStartBenchmark = useCallback(() => {
    setBenchmarkSaved(false);
    setBenchmarkCountdown(null);
    benchmarkTrigger.value = true;
    playFeedback(PROMPTS.benchmark.start);
  }, [benchmarkTrigger, playFeedback]);

  const handleStartBenchmarkCountdown = useCallback(() => {
    setBenchmarkSaved(false);
    setBenchmarkCountdown(10);
    playFeedback(PROMPTS.benchmark.countdown);
  }, [playFeedback]);

  const handleCancelCountdown = useCallback(() => {
    setBenchmarkCountdown(null);
    playFeedback(PROMPTS.benchmark.cancel);
  }, [playFeedback]);

  const handleBenchmarkProgress = useCallback((count: number) => {
    setBenchmarkProgress(count);
  }, []);

  const handleBenchmarkComplete = useCallback(async (samplesJson: string) => {
    setBenchmarkProgress(null);
    try {
      const samples = JSON.parse(samplesJson);
      if (!Array.isArray(samples) || samples.length === 0) return;

      const csvContent = buildBenchmarkCsv(samples);
      const ts = Date.now();
      const fileName = `benchmark_100frames_${ts}.csv`;

      const extDir =
        Platform.OS === 'android'
          ? RNFS.ExternalDirectoryPath
          : RNFS.DocumentDirectoryPath;
      await RNFS.writeFile(`${extDir}/${fileName}`, csvContent, 'utf8');

      if (RNFS.DownloadDirectoryPath) {
        try {
          await RNFS.writeFile(
            `${RNFS.DownloadDirectoryPath}/${fileName}`,
            csvContent,
            'utf8',
          );
        } catch {
        }
      }

      console.log(`[Benchmark] Da luu 100 frames vao:\n${extDir}/${fileName}`);
      setBenchmarkSaved(true);
      playFeedback(PROMPTS.benchmark.complete);
    } catch (e) {
      console.error('[Benchmark] Loi luu file CSV:', e);
    }
  }, [playFeedback]);

  const handleObstacleContextUpdate = useCallback(
    (event: ObstacleContextEvent) => {
      sessionContextRef.current?.recordTarget(
        {
          source: CONTEXT_SOURCES.OBSTACLE,
          label: event.baseName || event.displayAlertName,
          displayName: event.displayAlertName,
          distanceText: event.depthText,
          rawDepth: event.rawDepth,
          motion: event.motion,
          threatLevel: event.threatLevel,
          ttc: event.ttc,
          color: event.color ?? null,
          isLowLight: Boolean(event.isLowLight),
          updatedAt: event.updatedAt,
        },
        event.updatedAt,
      );
    },
    [],
  );

  const {
    frameOutput,
    fps,
    aiFps,
    latencyMetrics,
    objectList,
    detectedObj,
    isModelsLoaded,
    debugImage,
  } = useVision(
    photoOutput,
    isObstacleActive,
    targetToFind,
    handleSearchComplete,
    isScanningGeneral,
    handleGeneralScanComplete,
    isScanningCurrency,
    handleCurrencyScanComplete,
    isScanningText,
    handleTextScanComplete,
    handleThreatDetected,
    handleFrameQuality,
    isShaking,
    captureTrigger,
    handleCaptureReportComplete,
    benchmarkTrigger,
    handleBenchmarkProgress,
    handleBenchmarkComplete,
    handleObstacleContextUpdate,
  );

  const activeFunction = targetToFind
    ? 'Tìm kiếm'
    : isScanningText
    ? 'Văn bản'
    : isScanningCurrency
    ? 'Tiền tệ'
    : isScanningGeneral
    ? 'Đồ vật'
    : null;

  useEffect(() => {
    if (!hasCameraPermission) {
      requestCameraPermission();
    }

    if (!hasMicPermission) {
      requestMicPermission();
    }

    startMotionGuard(
      (isFast: boolean) => {
        isShaking.value = isFast;
      },
      () => {
        haptics.error();
        playFeedback(PROMPTS.alert.shaking);
      },
      config.motion,
    );

    return () => stopMotionGuard();
  }, [
    hasCameraPermission,
    hasMicPermission,
    requestCameraPermission,
    requestMicPermission,
    config.motion,
    haptics,
    playFeedback,
    isShaking,
  ]);

  useEffect(() => {
    if (activeFunction) {
      if (stopFeedback) {
        stopFeedback(true);
      }
      if (isObstacleActive) {
        obstacleWasActiveRef.current = true;
        setIsObstacleActive(false);
        playFeedback(PROMPTS.obstacle.tmpOff);
      }
      if (targetToFind) {
        playFeedback(PROMPTS.find.start(targetToFind));
      }
      if (isScanningGeneral) {
        playFeedback(PROMPTS.scan.start);
      }
      if (isScanningCurrency) {
        playFeedback(PROMPTS.currency.start);
      }
      if (isScanningText) {
        playFeedback(PROMPTS.text.start);
      }
    } else {
      if (obstacleWasActiveRef.current) {
        obstacleWasActiveRef.current = false;
        setIsObstacleActive(true);
        playFeedback(PROMPTS.obstacle.on);
      }
    }
  }, [
    activeFunction,
    isObstacleActive,
    playFeedback,
    stopFeedback,
    isScanningCurrency,
    isScanningGeneral,
    isScanningText,
    targetToFind,
  ]);

  if (!hasCameraPermission || !hasMicPermission) {
    return <StatusScreen message="Vui lòng cấp quyền Camera & Microphone." />;
  }

  if (camera == null) {
    return <StatusScreen message="Đang khởi động Camera..." isLoading={true} />;
  }

  if (!isModelsLoaded || !isLoaded) {
    return <StatusScreen message="Đang khởi động Trợ lý..." isLoading={true} />;
  }

  return (
    <View style={styles.container}>
      <Camera
        style={StyleSheet.absoluteFill}
        device={camera}
        isActive={true}
        outputs={[frameOutput, photoOutput]}
        resizeMode="contain"
      />

      <DebugPanel
        visible={showDebugPanel}
        onClose={() => setShowDebugPanel(false)}
      />

      <UIOverlay
        detectedObj={detectedObj}
        appState={appState}
        transcript={uiTranscript}
        activeFunction={activeFunction}
        isObstacleActive={isObstacleActive}
        onObstaclePress={() => {
          if (!isObstacleActive) {
            setTargetToFind(null);
            setIsScanningGeneral(false);
            setIsScanningText(false);
            setIsScanningCurrency(false);
            setIsObstacleActive(true);
            playFeedback(PROMPTS.obstacle.on);
          } else {
            setIsObstacleActive(false);
            playFeedback(PROMPTS.obstacle.off);
          }
        }}
        onCurrencyPress={() => {
          if (!isScanningCurrency) {
            setIsScanningCurrency(true);
            setIsScanningGeneral(false);
            setIsScanningText(false);
            setTargetToFind(null);
          } else {
            setIsScanningCurrency(false);
          }
        }}
        onObjectPress={() => {
          if (!isScanningGeneral) {
            setIsScanningGeneral(true);
            setIsScanningCurrency(false);
            setIsScanningText(false);
            setTargetToFind(null);
          } else {
            setIsScanningGeneral(false);
          }
        }}
        onTextPress={() => {
          if (!isScanningText) {
            setIsScanningText(true);
            setIsScanningGeneral(false);
            setIsScanningCurrency(false);
            setTargetToFind(null);
          } else {
            setIsScanningText(false);
          }
        }}
        onMicPress={() => {
          if (appState === 'LISTENING') {
            if (stopFeedback) {
              stopFeedback(true);
            }
            manualStop();
          } else {
            manualWakeUp();
          }
        }}
        onSettingsPress={() => setShowDebugPanel(true)}
      />

      <DebugOverlay
        fps={fps}
        aiFps={aiFps}
        latencyMetrics={latencyMetrics}
        showProfiling={Boolean(config.debug.profiling)}
        objectList={objectList}
        showFps={config.debug.showFps}
        showObjects={config.debug.showObjects}
        debugImage={config.debug.showImage ? debugImage : null}
        onCapturePress={() => {
          captureTrigger.value = true;
        }}
        onBenchmarkPress={handleStartBenchmark}
        onCountdownBenchmarkPress={handleStartBenchmarkCountdown}
        onCancelCountdown={handleCancelCountdown}
        benchmarkCountdown={benchmarkCountdown}
        benchmarkProgress={benchmarkProgress}
        benchmarkSaved={benchmarkSaved}
        debug={config.debug.enabled}
      />
    </View>
  );
};

const App: React.FC = () => {
  return (
    <RuntimeConfigProvider>
      <AppContent />
    </RuntimeConfigProvider>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: 'black',
  },
});

export default App;
