jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(),
  multiSet: jest.fn(),
  setItem: jest.fn(),
}));

import { DEFAULT_CONFIG } from '../src/utils/config/defaultConfig';
import { CONFIG_SCHEMA_VERSION } from '../src/utils/config/runtimeConfig';
import {
  CONTEXT_SOURCES,
  createSessionContext,
  extractZoneFromAlertName,
} from '../src/utils/contextProcessor/sessionContext';

describe('Week 10 Context Memory Engine (Task 46–50)', () => {
  test('defines Week 10 context defaults and maintains CONFIG_SCHEMA_VERSION >= 5', () => {
    expect(DEFAULT_CONFIG.context).toEqual({
      OBJECT_TTL_MS: 10000,
      STATIC_SNAPSHOT_TTL_MS: 30000,
      MAX_INTERACTION_TURNS: 5,
    });
    expect(Number(CONFIG_SCHEMA_VERSION)).toBeGreaterThanOrEqual(5);
  });

  test('extractZoneFromAlertName parses Vietnamese spatial zones accurately', () => {
    expect(extractZoneFromAlertName('Cái bàn trực diện')).toBe('trực diện');
    expect(extractZoneFromAlertName('2 người bên trái')).toBe('bên trái');
    expect(extractZoneFromAlertName('Nhiều vật cản ở phải trực diện')).toBe(
      'phải trực diện',
    );
    expect(extractZoneFromAlertName('Cái ghế')).toBeNull();
  });

  test('maintains object attributes cleanly across continuous obstacle frame cycles', () => {
    const ctx = createSessionContext(DEFAULT_CONFIG.context);

    ctx.recordTarget(
      {
        source: CONTEXT_SOURCES.OBSTACLE,
        label: 'Cái bàn',
        displayName: 'Cái bàn trực diện',
        distanceText: 'Khoảng 2 mét',
        rawDepth: 420,
        motion: 'Trạng thái tĩnh',
        threatLevel: 'SAFE',
        ttc: null,
      },
      1000,
    );

    ctx.recordTarget(
      {
        source: CONTEXT_SOURCES.OBSTACLE,
        label: 'Cái bàn',
        displayName: 'Cái bàn trực diện',
        distanceText: 'Khoảng 1 mét',
        rawDepth: 540,
        motion: 'Đang tiến lại gần',
        threatLevel: 'WARNING',
        ttc: 2.3,
      },
      1800,
    );

    const active = ctx.getActiveTarget(2500);
    expect(active.status).toBe('ACTIVE');
    expect(active.ageMs).toBe(700);
    expect(active.target).toMatchObject({
      source: 'OBSTACLE',
      label: 'Cái bàn',
      zone: 'trực diện',
      distanceText: 'Khoảng 1 mét',
      rawDepth: 540,
      motion: 'Đang tiến lại gần',
      threatLevel: 'WARNING',
      ttc: 2.3,
    });
  });

  test('enforces strict 10-second TTL expiration for physical targets to prevent stale hallucinations', () => {
    const ctx = createSessionContext({
      OBJECT_TTL_MS: 10000,
      STATIC_SNAPSHOT_TTL_MS: 30000,
      MAX_INTERACTION_TURNS: 5,
    });

    ctx.recordTarget(
      {
        source: CONTEXT_SOURCES.SEARCH,
        label: 'cái cốc',
        zone: 'bên phải',
        distanceText: 'khoảng 1 mét',
        rawDepth: 535,
        summaryText: 'cái cốc nằm bên phải, cách khoảng 1 mét',
      },
      5000,
    );

    const boundaryValid = ctx.getActiveTarget(15000);
    expect(boundaryValid.status).toBe('ACTIVE');
    expect(boundaryValid.target?.label).toBe('cái cốc');

    const expired = ctx.getActiveTarget(15001);
    expect(expired.status).toBe('EXPIRED');
    expect(expired.target).toBeNull();
    expect(expired.lastLabel).toBe('cái cốc');
    expect(expired.ageMs).toBe(10001);
  });

  test('preserves per-source currency/text snapshots independently while bounding dialogue turns to MAX_INTERACTION_TURNS', () => {
    const ctx = createSessionContext(DEFAULT_CONFIG.context);

    ctx.recordTarget(
      {
        source: CONTEXT_SOURCES.CURRENCY,
        label: '1 tờ 50 nghìn',
        summaryText: 'Các mệnh giá hiện đang có là 1 tờ 50 nghìn',
      },
      1000,
    );

    ctx.recordTarget(
      {
        source: CONTEXT_SOURCES.OBSTACLE,
        label: 'Cái ghế',
        displayName: 'Cái ghế bên trái',
        distanceText: 'Khoảng 2 mét',
      },
      12000,
    );

    expect(ctx.getActiveTarget(25000).status).toBe('EXPIRED');
    const currencySnapshot = ctx.getActiveTarget(
      25000,
      CONTEXT_SOURCES.CURRENCY,
    );
    expect(currencySnapshot.status).toBe('ACTIVE');
    expect(currencySnapshot.target?.label).toBe('1 tờ 50 nghìn');

    for (let i = 1; i <= 7; i++) {
      ctx.recordTurn(
        {
          role: i % 2 === 1 ? 'USER' : 'ASSISTANT',
          intent: 'FIND',
          utterance: `câu ${i}`,
          responseText: `trả lời ${i}`,
        },
        10000 + i * 500,
      );
    }

    const recentTurns = ctx.getRecentTurns(15000);
    expect(recentTurns).toHaveLength(5);
    expect(recentTurns[0].utterance).toBe('câu 3');
    expect(recentTurns[4].utterance).toBe('câu 7');
  });

  test('clears individual sources or entire memory cleanly and ignores blank records', () => {
    const ctx = createSessionContext();

    expect(ctx.recordTarget({ source: 'OBSTACLE', label: '   ' }, 1000)).toBeNull();
    expect(ctx.recordTurn({ utterance: ' ', responseText: '' }, 1000)).toBeNull();

    ctx.recordTarget({ source: 'TEXT', label: 'Lối thoát hiểm' }, 1000);
    ctx.recordTurn({ role: 'USER', intent: 'TEXT', utterance: 'đọc chữ' }, 1050);

    ctx.clear(CONTEXT_SOURCES.TEXT);
    expect(ctx.getActiveTarget(1100, CONTEXT_SOURCES.TEXT).status).toBe('EMPTY');
    expect(ctx.getRecentTurns(1100)).toHaveLength(1);

    ctx.clear();
    expect(ctx.getSnapshot(1100)).toMatchObject({
      activeTarget: { status: 'EMPTY', target: null },
      bySource: {},
      turns: [],
    });
  });
});
