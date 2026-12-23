jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(),
  multiSet: jest.fn(),
  setItem: jest.fn(),
}));

import { WAKE_GRAMMAR, WAKE_PHRASE } from '../src/utils/languageProcessor/grammar';
import { PROMPTS } from '../src/utils/languageProcessor/feedbackPrompts';
import { DEFAULT_CONFIG } from '../src/utils/config/defaultConfig';
import { CONFIG_SCHEMA_VERSION } from '../src/utils/config/runtimeConfig';
import {
  containsWakePhrase,
  createWakeStabilityGate,
  normalizeWakeText,
} from '../src/utils/languageProcessor/wakeWordGate';

describe('Week 13 Wake Word & Tier-2 Temporal Stability Gate', () => {
  test('uses Vi Tan wake grammar and clean config defaults', () => {
    expect(WAKE_PHRASE).toBe('vi tần');
    expect(WAKE_GRAMMAR).toEqual(['vi', 'tần', '[unk]']);
    expect(PROMPTS.system.sleeping.tts).toContain('Vi Tần');
    expect(DEFAULT_CONFIG.voice.WAKE_LOCK_MS).toBe(8000);
    expect(DEFAULT_CONFIG.voice.VAD_ENABLED).toBe(1);
    expect(DEFAULT_CONFIG.voice.VAD_SNR_MARGIN_DB).toBe(12);
    expect(DEFAULT_CONFIG.voice.VAD_MIN_DB).toBe(-45);
    expect(DEFAULT_CONFIG.voice.VAD_HANGOVER_MS).toBe(600);
    expect(DEFAULT_CONFIG.voice.VAD_CALIBRATION_MS).toBe(1000);
    expect(DEFAULT_CONFIG.voice.WAKE_STABILITY_FRAMES).toBe(2);
    expect(DEFAULT_CONFIG.voice.WAKE_STABILITY_WINDOW_MS).toBe(400);
    expect(Number(CONFIG_SCHEMA_VERSION)).toBeGreaterThanOrEqual(4);
  });

  test('normalizeWakeText normalizes Unicode NFC and whitespace', () => {
    const nfd = 'Vi   Tâ\u0300n'.normalize('NFD');
    expect(normalizeWakeText(nfd)).toBe('vi tần');
  });

  test('containsWakePhrase enforces exact phrase boundaries', () => {
    expect(containsWakePhrase('vi tần')).toBe(true);
    expect(containsWakePhrase('[unk] vi tần')).toBe(true);
    expect(containsWakePhrase('Vi Tần ơi')).toBe(true);
    expect(containsWakePhrase('vi')).toBe(false);
    expect(containsWakePhrase('tần')).toBe(false);
    expect(containsWakePhrase('vị thần')).toBe(false);
    expect(containsWakePhrase('vi tính')).toBe(false);
  });

  test('stability gate ignores single-frame transient spikes and confirms 2 consecutive partials within 400ms', () => {
    const gate = createWakeStabilityGate();
    const opts = {
      WAKE_STABILITY_FRAMES: 2,
      WAKE_STABILITY_WINDOW_MS: 400,
    };

    expect(gate.evaluate('vi', 1000, opts)).toEqual({
      triggered: false,
      count: 0,
    });
    expect(gate.evaluate('vi tần', 1100, opts)).toEqual({
      triggered: false,
      count: 1,
    });
    expect(gate.evaluate('vi tần', 1300, opts)).toEqual({
      triggered: true,
      count: 2,
    });
  });

  test('stability gate expires stale first partial past 400ms window', () => {
    const gate = createWakeStabilityGate();
    const opts = {
      WAKE_STABILITY_FRAMES: 2,
      WAKE_STABILITY_WINDOW_MS: 400,
    };

    expect(gate.evaluate('vi tần', 1000, opts)).toEqual({
      triggered: false,
      count: 1,
    });
    expect(gate.evaluate('vi tần', 1550, opts)).toEqual({
      triggered: false,
      count: 1,
    });
    expect(gate.evaluate('vi tần', 1750, opts)).toEqual({
      triggered: true,
      count: 2,
    });
  });

  test('stability gate resets when intervening frame drops wake phrase', () => {
    const gate = createWakeStabilityGate();
    const opts = {
      WAKE_STABILITY_FRAMES: 2,
      WAKE_STABILITY_WINDOW_MS: 400,
    };

    expect(gate.evaluate('vi tần', 1000, opts).count).toBe(1);
    expect(gate.evaluate('[unk]', 1120, opts).count).toBe(0);
    expect(gate.evaluate('vi tần', 1200, opts)).toEqual({
      triggered: false,
      count: 1,
    });
  });

  test('stability gate accepts endpointed final result immediately', () => {
    const gate = createWakeStabilityGate();
    expect(
      gate.evaluate('[unk] vi tần', 2000, {
        WAKE_STABILITY_FRAMES: 2,
        WAKE_STABILITY_WINDOW_MS: 400,
        isFinalResult: true,
      }),
    ).toEqual({
      triggered: true,
      count: 2,
    });
  });
});
