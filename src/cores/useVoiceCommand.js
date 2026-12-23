import { useEffect, useRef } from 'react';
import * as vosk from 'react-native-vosk';

import {
  COMMAND_GRAMMAR,
  WAKE_GRAMMAR,
  WAKE_PHRASE,
} from '../utils/languageProcessor/grammar';
import { createWakeStabilityGate } from '../utils/languageProcessor/wakeWordGate';
import { analyzeCommand } from '../utils/languageProcessor/intentAnalyzer';
import { isFollowUpIntent } from '../utils/languageProcessor/followUpClassifier';
import { PROMPTS } from '../utils/languageProcessor/feedbackPrompts';
import { useRuntimeConfig } from '../context/RuntimeConfigContext';

/**
 * @param {boolean} hasMicPermission
 * @param {any} playFeedback
 * @param {any} haptics
 * @param {any} setAppState
 * @param {any} setIsObstacleActive
 * @param {any} setTargetToFind
 * @param {any} setIsScanningGeneral
 * @param {any} setIsScanningCurrency
 * @param {any} setIsScanningText
 * @param {any} stopFeedback
 * @param {any} isTtsSpeaking
 * @param {((event: any) => void)|null} [onCommandAnalyzed]
 * @param {((query: any) => string|null)|null} [onFollowUpQuery]
 */
export const useVoiceCommand = (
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
  onCommandAnalyzed,
  onFollowUpQuery,
) => {
  const { config } = useRuntimeConfig();
  const voiceConfig = config.voice;
  const intentConfig = config.intent;
  const debugConfig = config.debug;

  const voiceConfigRef = useRef(voiceConfig);
  const intentConfigRef = useRef(intentConfig);
  const debugConfigRef = useRef(debugConfig);
  const isTtsSpeakingRef = useRef(isTtsSpeaking);
  const wakeGateRef = useRef(createWakeStabilityGate());

  useEffect(() => {
    voiceConfigRef.current = voiceConfig;
    intentConfigRef.current = intentConfig;
    debugConfigRef.current = debugConfig;
    isTtsSpeakingRef.current = isTtsSpeaking;
  }, [voiceConfig, intentConfig, debugConfig, isTtsSpeaking]);

  const stateRef = useRef('SLEEP');
  const timeoutRef = useRef(null);
  const cooldownRef = useRef(null);
  const isModelLoaded = useRef(false);
  const isSwitching = useRef(false);
  const isCancelledRef = useRef(false);
  const ignoreWakeRef = useRef(0);

  const changeState = (newState, promptObj) => {
    stateRef.current = newState;
    setAppState(newState);

    if (promptObj) {
      playFeedback(promptObj);
    }
  };

  const startVoskGuard = async () => {
    if (isCancelledRef.current) return;

    try {
      if (isSwitching.current) return;

      if (timeoutRef.current !== null) {
        clearTimeout(timeoutRef.current);
        timeoutRef.current = null;
      }

      isSwitching.current = true;
      wakeGateRef.current.reset();
      ignoreWakeRef.current = Date.now() + voiceConfigRef.current.WAKE_LOCK_MS;
      changeState('SLEEP', PROMPTS.system.sleeping);

      if (isCancelledRef.current) return;

      if (isModelLoaded.current) {
        await vosk.stop();

        if (isCancelledRef.current) return;

        const cfg = voiceConfigRef.current;
        await vosk.start({
          grammar: WAKE_GRAMMAR,
          vadEnabled: Boolean(cfg.VAD_ENABLED),
          vadSnrMarginDb: cfg.VAD_SNR_MARGIN_DB,
          vadMinDb: cfg.VAD_MIN_DB,
          vadHangoverMs: cfg.VAD_HANGOVER_MS,
          vadCalibrationMs: cfg.VAD_CALIBRATION_MS,
        });
      }
    } catch (e) {
      if (debugConfigRef.current.logging && !isCancelledRef.current) {
        console.log('[useVoiceCommand] Error Vosk Guard: ', e);
      }
    } finally {
      isSwitching.current = false;
    }
  };

  const switchToListening = async () => {
    if (isCancelledRef.current) return;
    if (isSwitching.current) return;

    isSwitching.current = true;
    wakeGateRef.current.reset();

    try {
      if (stopFeedback) {
        stopFeedback(true);
      }
      haptics.wakeUp();

      changeState('WAKING_UP', PROMPTS.system.wakingUp);

      await vosk.stop();

      if (isCancelledRef.current) return;

      await vosk.start({
        grammar: COMMAND_GRAMMAR,
      });

      if (isCancelledRef.current) return;

      changeState('LISTENING', PROMPTS.system.listening);
    } catch (e) {
      if (debugConfigRef.current.logging && !isCancelledRef.current) {
        console.log('[useVoiceCommand] Error change state: ', e);
      }

      if (!isCancelledRef.current) {
        isSwitching.current = false;
        await startVoskGuard();
      }
    } finally {
      isSwitching.current = false;
    }
  };

  const finalizeCommand = async finalText => {
    if (isCancelledRef.current) return;

    if (timeoutRef.current !== null) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }

    if (isSwitching.current) return;

    isSwitching.current = true;
    try {
      await vosk.stop();

      if (isCancelledRef.current) return;

      if (debugConfigRef.current.logging) {
        console.log('[useVoiceCommand] LỆNH ĐÃ NGHE: ', finalText);
      }

      const {
        intent,
        targetName,
        confidence,
        referencePronoun,
        requestedSide,
      } = analyzeCommand(
        finalText,
        intentConfigRef.current,
        debugConfigRef.current.logging,
      );

      if (stopFeedback) {
        stopFeedback(true);
      }

      let dispatchedResponse = null;

      if (isFollowUpIntent(intent) && onFollowUpQuery) {
        dispatchedResponse = onFollowUpQuery({
          intent,
          targetName,
          confidence,
          referencePronoun,
          requestedSide,
          utterance: finalText,
        });
      } else if (intent === 'OBSTACLE_ON') {
        setTargetToFind(null);
        setIsScanningGeneral(false);
        setIsScanningText(false);
        setIsScanningCurrency(false);
        setIsObstacleActive(true);
        dispatchedResponse = PROMPTS.obstacle.on.tts;
        playFeedback(PROMPTS.obstacle.on);
      } else if (intent === 'OBSTACLE_OFF') {
        setIsObstacleActive(false);
        dispatchedResponse = PROMPTS.obstacle.off.tts;
        playFeedback(PROMPTS.obstacle.off);
      } else if (intent === 'FIND') {
        setIsScanningGeneral(false);
        setIsScanningText(false);
        setIsScanningCurrency(false);
        if (targetName) {
          dispatchedResponse = PROMPTS.find.start(targetName).tts;
          setTargetToFind(targetName);
        } else {
          dispatchedResponse = PROMPTS.find.invalid.tts;
          playFeedback(PROMPTS.find.invalid);
        }
      } else if (intent === 'GENERAL') {
        setTargetToFind(null);
        setIsScanningText(false);
        setIsScanningCurrency(false);
        dispatchedResponse = PROMPTS.scan.start.tts;
        setIsScanningGeneral(true);
      } else if (intent === 'CURRENCY') {
        setTargetToFind(null);
        setIsScanningGeneral(false);
        setIsScanningText(false);
        dispatchedResponse = PROMPTS.currency.start.tts;
        setIsScanningCurrency(true);
      } else if (intent === 'TEXT') {
        setTargetToFind(null);
        setIsScanningGeneral(false);
        setIsScanningCurrency(false);
        dispatchedResponse = PROMPTS.text.start.tts;
        setIsScanningText(true);
      } else {
        haptics.error();
        dispatchedResponse = PROMPTS.error.invalidCommand.tts;
        playFeedback(PROMPTS.error.invalidCommand);
      }

      if (onCommandAnalyzed) {
        onCommandAnalyzed({
          intent,
          targetName,
          utterance: finalText,
          responseText: dispatchedResponse,
        });
      }
    } catch (e) {
      if (debugConfigRef.current.logging && !isCancelledRef.current) {
        console.log('[useVoiceCommand] Error finalize command: ', e);
      }
    } finally {
      isSwitching.current = false;

      if (!isCancelledRef.current) {
        if (cooldownRef.current !== null) {
          clearTimeout(cooldownRef.current);
          cooldownRef.current = null;
        }

        cooldownRef.current = setTimeout(() => {
          cooldownRef.current = null;

          if (!isCancelledRef.current) {
            startVoskGuard();
          }
        }, voiceConfigRef.current.POST_COMMAND_COOLDOWN_MS);
      }
    }
  };

  useEffect(() => {
    if (!hasMicPermission) return;

    isCancelledRef.current = false;

    const initializeVosk = async () => {
      try {
        await vosk.loadModel('model-vn-vn');

        if (isCancelledRef.current) return;

        isModelLoaded.current = true;
        await startVoskGuard();
      } catch (e) {
        if (debugConfigRef.current.logging && !isCancelledRef.current) {
          console.log('[useVoiceCommand] Error load Vosk: ', e);
        }
      }
    };

    initializeVosk();

    const handleSleepWakeCandidate = (rawText, isFinalResult) => {
      if (Date.now() < ignoreWakeRef.current) {
        return;
      }

      if (isTtsSpeakingRef.current && isTtsSpeakingRef.current()) {
        return;
      }

      const gateDecision = wakeGateRef.current.evaluate(rawText, Date.now(), {
        phrase: WAKE_PHRASE,
        WAKE_STABILITY_FRAMES: voiceConfigRef.current.WAKE_STABILITY_FRAMES,
        WAKE_STABILITY_WINDOW_MS:
          voiceConfigRef.current.WAKE_STABILITY_WINDOW_MS,
        isFinalResult,
      });

      if (gateDecision.triggered) {
        switchToListening();
      }
    };

    const voskResult = vosk.onPartialResult(res => {
      if (isSwitching.current) return;

      const text = (res || '').toString().toLowerCase().trim();
      if (!text) return;

      if (debugConfigRef.current.logging) {
        console.log('KẾT QUẢ VOSK: ', text);
      }

      if (stateRef.current === 'SLEEP') {
        handleSleepWakeCandidate(text, false);
      } else if (stateRef.current === 'LISTENING') {
        if (timeoutRef.current !== null) {
          clearTimeout(timeoutRef.current);
          timeoutRef.current = null;
        }

        timeoutRef.current = setTimeout(() => {
          timeoutRef.current = null;
          if (isCancelledRef.current) return;

          if (text.length >= voiceConfigRef.current.MIN_COMMAND_LENGTH) {
            finalizeCommand(text);
          } else {
            startVoskGuard();
          }
        }, voiceConfigRef.current.SILENCE_TIMEOUT_MS);
      }
    });

    const voskSleepFinalResult = vosk.onResult(res => {
      if (isSwitching.current) return;

      const text = (res || '').toString().toLowerCase().trim();
      if (!text) return;

      if (stateRef.current === 'SLEEP') {
        if (debugConfigRef.current.logging) {
          console.log('KẾT QUẢ VOSK FINAL (SLEEP): ', text);
        }
        handleSleepWakeCandidate(text, true);
      }
    });

    return () => {
      isCancelledRef.current = true;

      if (timeoutRef.current !== null) {
        clearTimeout(timeoutRef.current);
        timeoutRef.current = null;
      }

      if (cooldownRef.current !== null) {
        clearTimeout(cooldownRef.current);
        cooldownRef.current = null;
      }

      vosk.stop();
      vosk.unload();
      voskResult.remove();
      voskSleepFinalResult.remove();

      isModelLoaded.current = false;
    };
  }, [hasMicPermission]);

  return {
    manualWakeUp: switchToListening,
    manualStop: startVoskGuard,
  };
};
