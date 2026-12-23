import { CONTEXT_SOURCES } from './sessionContext';

const formatDirectionPhrase = zone => {
  if (!zone) {
    return null;
  }
  if (zone === 'trực diện') {
    return 'ở trực diện';
  }
  if (zone.startsWith('bên ')) {
    return `nằm ${zone}`;
  }
  return `ở hướng ${zone}`;
};

const matchesSideZone = (itemZone, requestedSide) => {
  if (!itemZone || !requestedSide) {
    return false;
  }
  const z = String(itemZone).toLowerCase();
  if (requestedSide === 'bên trái') {
    return z.includes('trái') || z === 'nhiều hướng';
  }
  if (requestedSide === 'bên phải') {
    return z.includes('phải') || z === 'nhiều hướng';
  }
  if (requestedSide === 'trực diện') {
    return z.includes('trực diện') || z === 'nhiều hướng';
  }
  return z === requestedSide;
};

const formatExpiredReply = lastLabel => {
  const subject = lastLabel ? ` về ${lastLabel}` : '';
  return {
    ui: `Thông tin${subject} đã quá 10 giây`,
    tts: `Thông tin${subject} đã quá 10 giây nên không còn chính xác, bạn hãy quét lại nhé`,
    priority: 4,
    status: 'EXPIRED',
  };
};

const formatEmptyReply = () => ({
  ui: 'Chưa có thông tin vật thể gần đây',
  tts: 'Hiện tại tôi chưa có thông tin vật thể nào gần đây',
  priority: 4,
  status: 'EMPTY',
});

/**
 * Context-Aware Response Synthesizer for Week 11 (Task 53–54).
 * Resolves follow-up queries directly from SessionContext without hallucinating
 * when TTL has expired or attributes (e.g. color/distance) are unavailable.
 *
 * @param {object} query
 * @param {ReturnType<import('./sessionContext').createSessionContext>} sessionContext
 * @param {number} [now=Date.now()]
 * @returns {{ ui: string, tts: string, priority: number, status: string, targetLabel?: string|null }}
 */
export const buildContextResponse = (query, sessionContext, now = Date.now()) => {
  if (!query || !sessionContext) {
    return formatEmptyReply();
  }

  const { intent, requestedSide = null } = query;

  if (intent === 'QUERY_REPEAT_LAST') {
    const turns = sessionContext.getRecentTurns(now);
    let lastSpoken = null;
    for (let i = turns.length - 1; i >= 0; i--) {
      const turn = turns[i];
      if (turn.role === 'ASSISTANT' && turn.responseText) {
        lastSpoken = turn.responseText;
        break;
      }
    }
    if (!lastSpoken) {
      return {
        ui: 'Chưa có thông báo nào gần đây',
        tts: 'Chưa có thông tin nào tôi vừa đọc gần đây',
        priority: 4,
        status: 'EMPTY',
      };
    }
    return {
      ui: `Nhắc lại: ${lastSpoken}`,
      tts: `Tôi vừa nói: ${lastSpoken}`,
      priority: 4,
      status: 'ACTIVE',
    };
  }

  if (intent === 'QUERY_CURRENCY_LAST') {
    const state = sessionContext.getActiveTarget(now, CONTEXT_SOURCES.CURRENCY);
    if (state.status === 'EMPTY') {
      return {
        ui: 'Chưa có kết quả nhận diện tiền gần đây',
        tts: 'Tôi chưa nhận diện tờ tiền nào gần đây',
        priority: 4,
        status: 'EMPTY',
      };
    }
    if (state.status === 'EXPIRED') {
      return {
        ui: 'Thông tin tiền vừa rồi đã hết hạn',
        tts: 'Kết quả nhận diện tiền vừa rồi đã lâu rồi, bạn hãy đưa tiền vào quét lại nhé',
        priority: 4,
        status: 'EXPIRED',
      };
    }
    const label = state.target.label;
    return {
      ui: `Tiền vừa quét: ${label}`,
      tts: `Lúc nãy tôi đếm được ${label}`,
      priority: 4,
      status: 'ACTIVE',
      targetLabel: label,
    };
  }

  if (intent === 'QUERY_TEXT_LAST') {
    const state = sessionContext.getActiveTarget(now, CONTEXT_SOURCES.TEXT);
    if (state.status === 'EMPTY') {
      return {
        ui: 'Chưa có văn bản nào được đọc gần đây',
        tts: 'Tôi chưa đọc đoạn văn bản nào gần đây',
        priority: 4,
        status: 'EMPTY',
      };
    }
    if (state.status === 'EXPIRED') {
      return {
        ui: 'Nội dung văn bản vừa rồi đã hết hạn',
        tts: 'Đoạn văn bản vừa đọc đã quá hạn, bạn hãy quét lại giúp tôi nhé',
        priority: 4,
        status: 'EXPIRED',
      };
    }
    const textLabel = state.target.label;
    return {
      ui: `Văn bản vừa đọc: ${textLabel}`,
      tts: `Nội dung văn bản vừa nãy là: ${textLabel}`,
      priority: 4,
      status: 'ACTIVE',
      targetLabel: textLabel,
    };
  }

  if (intent === 'QUERY_SCENE_SIDE') {
    const generalState = sessionContext.getActiveTarget(
      now,
      CONTEXT_SOURCES.GENERAL,
    );
    const activeState =
      generalState.status === 'ACTIVE'
        ? generalState
        : sessionContext.getActiveTarget(now);

    if (activeState.status === 'EMPTY') {
      return formatEmptyReply();
    }
    if (activeState.status === 'EXPIRED') {
      return formatExpiredReply(activeState.lastLabel);
    }

    const side = requestedSide || 'trực diện';
    const target = activeState.target;
    const sceneItems = target.sceneItems;

    if (Array.isArray(sceneItems) && sceneItems.length > 0) {
      const matched = sceneItems.filter(item =>
        matchesSideZone(item.zone, side),
      );
      if (matched.length > 0) {
        const parts = matched.map(item => {
          const qty = item.count && item.count > 1 ? `${item.count} ` : '';
          const dist = item.distanceText ? ` cách ${item.distanceText}` : '';
          return `${qty}${item.label}${dist}`;
        });
        const joined = parts.join(', ');
        return {
          ui: `${side}: ${joined}`,
          tts: `${side} có ${joined}`,
          priority: 4,
          status: 'ACTIVE',
          targetLabel: matched[0].label,
        };
      }
      return {
        ui: `Không thấy vật thể nổi bật ở ${side}`,
        tts: `Ở lần quét vừa rồi tôi không thấy vật thể nào nổi bật ở ${side}`,
        priority: 4,
        status: 'ACTIVE',
      };
    }

    if (matchesSideZone(target.zone, side)) {
      const dist = target.distanceText ? ` cách ${target.distanceText}` : '';
      return {
        ui: `${side}: ${target.label}${dist}`,
        tts: `${side} đang có ${target.label}${dist}`,
        priority: 4,
        status: 'ACTIVE',
        targetLabel: target.label,
      };
    }

    const actualDir = formatDirectionPhrase(target.zone);
    return {
      ui: `Chưa ghi nhận vật ở ${side}`,
      tts: actualDir
        ? `Hiện tại tôi chưa thấy vật nào ở ${side}, chỉ thấy ${target.label} ${actualDir}`
        : `Hiện tại tôi chưa có thông tin vật cản ở ${side}`,
      priority: 4,
      status: 'ACTIVE',
      targetLabel: target.label,
    };
  }

  const activeState = sessionContext.getActiveTarget(now);
  if (activeState.status === 'EMPTY') {
    return formatEmptyReply();
  }
  if (activeState.status === 'EXPIRED') {
    return formatExpiredReply(activeState.lastLabel);
  }

  const target = activeState.target;
  const label = target.label;
  const dirPhrase = formatDirectionPhrase(target.zone);
  const distLower =
    target.distanceText && target.distanceText !== 'Đang ước tính'
      ? target.distanceText.toLowerCase()
      : null;

  if (intent === 'QUERY_DISTANCE') {
    if (!distLower) {
      return {
        ui: `${label}: Chưa rõ cự ly`,
        tts: dirPhrase
          ? `${label} đang ${dirPhrase}, nhưng tôi chưa ước lượng được khoảng cách cụ thể`
          : `Tôi thấy ${label}, nhưng chưa ước lượng được khoảng cách cụ thể`,
        priority: 4,
        status: 'ACTIVE',
        targetLabel: label,
      };
    }

    const isCritical = target.threatLevel === 'CRITICAL';
    const prefix = isCritical ? 'Cẩn thận! ' : '';
    const loc = dirPhrase ? `, ${dirPhrase}` : '';
    return {
      ui: `${label}: ${distLower}`,
      tts: `${prefix}${label} hiện cách ${distLower}${loc}`,
      priority: isCritical ? 2 : 4,
      status: 'ACTIVE',
      targetLabel: label,
    };
  }

  if (intent === 'QUERY_DIRECTION') {
    if (!dirPhrase) {
      return {
        ui: `${label}: Chưa rõ hướng`,
        tts: distLower
          ? `Tôi ghi nhận ${label} cách ${distLower}, nhưng chưa xác định rõ bên trái hay phải`
          : `Tôi ghi nhận ${label}, nhưng chưa xác định rõ hướng nào`,
        priority: 4,
        status: 'ACTIVE',
        targetLabel: label,
      };
    }

    const distPart = distLower ? `, cách ${distLower}` : '';
    return {
      ui: `${label}: ${target.zone}`,
      tts: `${label} đang ${dirPhrase}${distPart}`,
      priority: 4,
      status: 'ACTIVE',
      targetLabel: label,
    };
  }

  if (intent === 'QUERY_MOTION_THREAT') {
    const motion = target.motion || 'Trạng thái tĩnh';
    const isCritical = target.threatLevel === 'CRITICAL';
    const isWarning = target.threatLevel === 'WARNING';
    const ttcText =
      typeof target.ttc === 'number' && Number.isFinite(target.ttc)
        ? ` khoảng ${target.ttc.toFixed(1)} giây`
        : '';

    if (isCritical) {
      return {
        ui: `NGUY HIỂM: ${label} (${motion})`,
        tts: `Nguy hiểm! ${label} ${motion.toLowerCase()}, nguy cơ va chạm trong${ttcText || ' rất gần'}`,
        priority: 2,
        status: 'ACTIVE',
        targetLabel: label,
      };
    }
    if (isWarning) {
      return {
        ui: `Cảnh báo: ${label} (${motion})`,
        tts: `${label} ${motion.toLowerCase()}, cần chú ý${ttcText}`,
        priority: 3,
        status: 'ACTIVE',
        targetLabel: label,
      };
    }
    return {
      ui: `${label}: ${motion}`,
      tts: `${label} hiện ở ${motion.toLowerCase()}, chưa có nguy cơ va chạm gần`,
      priority: 4,
      status: 'ACTIVE',
      targetLabel: label,
    };
  }

  if (intent === 'QUERY_IDENTITY') {
    const parts = [label];
    if (target.color) {
      parts.push(`màu ${target.color}`);
    }
    if (dirPhrase) {
      parts.push(dirPhrase);
    }
    if (distLower) {
      parts.push(`cách ${distLower}`);
    }
    return {
      ui: `Đối tượng: ${label}`,
      tts: `Đó là ${parts.join(', ')}`,
      priority: 4,
      status: 'ACTIVE',
      targetLabel: label,
    };
  }

  if (intent === 'QUERY_COLOR') {
    if (!target.color) {
      return {
        ui: `${label}: Chưa rõ màu`,
        tts: `Hiện tại tôi chưa trích xuất được màu sắc của ${label}`,
        priority: 4,
        status: 'ACTIVE',
        targetLabel: label,
      };
    }

    const lowLightNote = target.isLowLight
      ? ', lưu ý đang thiếu sáng nên màu có thể hơi lệch'
      : '';
    return {
      ui: `${label}: Màu ${target.color}`,
      tts: `${label} có màu ${target.color}${lowLightNote}`,
      priority: 4,
      status: 'ACTIVE',
      targetLabel: label,
    };
  }

  return formatEmptyReply();
};
