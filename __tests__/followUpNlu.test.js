jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(),
  multiSet: jest.fn(),
  setItem: jest.fn(),
}));

import { DEFAULT_CONFIG } from '../src/utils/config/defaultConfig';
import { CONFIG_SCHEMA_VERSION } from '../src/utils/config/runtimeConfig';
import { COMMAND_GRAMMAR } from '../src/utils/languageProcessor/grammar';
import { analyzeCommand } from '../src/utils/languageProcessor/intentAnalyzer';
import { isFollowUpIntent } from '../src/utils/languageProcessor/followUpClassifier';
import {
  CONTEXT_SOURCES,
  createSessionContext,
} from '../src/utils/contextProcessor/sessionContext';
import { buildContextResponse } from '../src/utils/contextProcessor/contextResponder';
import {
  classifyRgbPixelVi,
  extractDominantColorFromChw,
} from '../src/utils/spatialProcessor/colorAnalyzer';

describe('Week 11 Unified Level-2 NLU, HSV Color & Follow-up Interaction (Task 51–55)', () => {
  test('expands COMMAND_GRAMMAR and sets Week 11 config defaults', () => {
    expect(DEFAULT_CONFIG.intent.NLU_CONFIDENCE_THRESH).toBe(0.45);
    expect(CONFIG_SCHEMA_VERSION).toBe('6');
    for (const token of ['mô', 'tả', 'khung', 'cảnh', 'nó', 'màu', 'xa', 'gần', 'nhắc']) {
      expect(COMMAND_GRAMMAR).toContain(token);
    }
  });

  test('Unified Level-2 NLU classifies core commands and natural Vietnamese variants cleanly', () => {
    const cfg = DEFAULT_CONFIG.intent;

    expect(analyzeCommand('thôi đừng báo vật cản nữa', cfg).intent).toBe('OBSTACLE_OFF');
    expect(analyzeCommand('bật cảnh báo vật cản', cfg).intent).toBe('OBSTACLE_ON');
    expect(analyzeCommand('mô tả khung cảnh phía trước', cfg).intent).toBe('GENERAL');
    expect(analyzeCommand('đếm giùm mấy tờ tiền', cfg).intent).toBe('CURRENCY');
    expect(analyzeCommand('biển này viết gì', cfg).intent).toBe('TEXT');

    const findChair = analyzeCommand('tìm giúp tôi cái ghế', cfg);
    expect(findChair.intent).toBe('FIND');
    expect(findChair.targetName).toBe('cái ghế');

    const findCupWhere = analyzeCommand('cái ly ở đâu', cfg);
    expect(findCupWhere.intent).toBe('FIND');
    expect(findCupWhere.targetName).toBe('cái cốc');
  });

  test('disambiguates pronoun direction ("nó ở đâu") from FIND and handles all follow-up intents', () => {
    const cfg = DEFAULT_CONFIG.intent;

    const dirQuery = analyzeCommand('nó đang ở đâu', cfg);
    expect(dirQuery.intent).toBe('QUERY_DIRECTION');
    expect(isFollowUpIntent(dirQuery.intent)).toBe(true);
    expect(dirQuery.referencePronoun).toBe('nó');

    expect(analyzeCommand('vật đó cách bao xa', cfg).intent).toBe('QUERY_DISTANCE');
    expect(analyzeCommand('cái này có gần tôi không', cfg).intent).toBe('QUERY_DISTANCE');
    expect(analyzeCommand('nó có nguy hiểm không', cfg).intent).toBe('QUERY_MOTION_THREAT');
    expect(analyzeCommand('nó màu gì', cfg).intent).toBe('QUERY_COLOR');
    expect(analyzeCommand('vừa rồi là vật gì', cfg).intent).toBe('QUERY_IDENTITY');
    expect(analyzeCommand('lúc nãy bao nhiêu tiền', cfg).intent).toBe('QUERY_CURRENCY_LAST');
    expect(analyzeCommand('nội dung văn bản vừa rồi', cfg).intent).toBe('QUERY_TEXT_LAST');
    expect(analyzeCommand('nhắc lại đi', cfg).intent).toBe('QUERY_REPEAT_LAST');

    const leftSide = analyzeCommand('bên trái có gì', cfg);
    expect(leftSide.intent).toBe('QUERY_SCENE_SIDE');
    expect(leftSide.requestedSide).toBe('bên trái');
  });

  test('extracts HSV dominant colors accurately from planar CHW tensor buffer', () => {
    expect(classifyRgbPixelVi(0.9, 0.1, 0.1)).toBe('đỏ');
    expect(classifyRgbPixelVi(0.1, 0.8, 0.2)).toBe('xanh lá');
    expect(classifyRgbPixelVi(0.1, 0.3, 0.9)).toBe('xanh dương');
    expect(classifyRgbPixelVi(0.95, 0.95, 0.95)).toBe('trắng');
    expect(classifyRgbPixelVi(0.05, 0.05, 0.05)).toBe('đen');

    const W = 40;
    const H = 40;
    const plane = W * H;
    const chw = new Float32Array(plane * 3);
    for (let i = 0; i < plane; i++) {
      chw[i] = 0.88;
      chw[plane + i] = 0.12;
      chw[plane * 2 + i] = 0.12;
    }

    const res = extractDominantColorFromChw(
      chw,
      { x: 5, y: 5, width: 30, height: 30 },
      { dstW: W, dstH: H },
      28,
    );
    expect(res).toEqual({ color: 'đỏ', isLowLight: true });
  });

  test('handles continuous 3-turn follow-up dialogue without losing target and guards against TTL expiry', () => {
    const cfg = DEFAULT_CONFIG.intent;
    const ctx = createSessionContext(DEFAULT_CONFIG.context);

    ctx.recordTarget(
      {
        source: CONTEXT_SOURCES.GENERAL,
        label: 'cái bàn',
        zone: 'trực diện',
        distanceText: 'khoảng 1 mét',
        rawDepth: 530,
        motion: 'Trạng thái tĩnh',
        threatLevel: 'SAFE',
        color: 'nâu',
        isLowLight: false,
        sceneItems: [
          {
            label: 'cái bàn',
            count: 1,
            zone: 'trực diện',
            distanceText: 'khoảng 1 mét',
            color: 'nâu',
          },
          {
            label: 'cái ghế',
            count: 2,
            zone: 'bên trái',
            distanceText: 'khoảng 2 mét',
            color: 'đen',
          },
        ],
      },
      1000,
    );

    const q1 = analyzeCommand('nó màu gì', cfg);
    const r1 = buildContextResponse(q1, ctx, 2500);
    expect(r1.status).toBe('ACTIVE');
    expect(r1.tts).toContain('màu nâu');
    ctx.recordTurn({ role: 'ASSISTANT', intent: q1.intent, responseText: r1.tts }, 2500);

    const q2 = analyzeCommand('nó cách bao xa', cfg);
    const r2 = buildContextResponse(q2, ctx, 4000);
    expect(r2.status).toBe('ACTIVE');
    expect(r2.tts).toContain('khoảng 1 mét');
    ctx.recordTurn({ role: 'ASSISTANT', intent: q2.intent, responseText: r2.tts }, 4000);

    const q3 = analyzeCommand('bên trái có gì', cfg);
    const r3 = buildContextResponse(q3, ctx, 6000);
    expect(r3.status).toBe('ACTIVE');
    expect(r3.tts).toContain('2 cái ghế');
    ctx.recordTurn({ role: 'ASSISTANT', intent: q3.intent, responseText: r3.tts }, 6000);

    const qRepeat = analyzeCommand('nhắc lại đi', cfg);
    const rRepeat = buildContextResponse(qRepeat, ctx, 7000);
    expect(rRepeat.tts).toContain('2 cái ghế');

    const rExpired = buildContextResponse(q2, ctx, 12500);
    expect(rExpired.status).toBe('EXPIRED');
    expect(rExpired.tts).toContain('quá 10 giây');
  });
});
