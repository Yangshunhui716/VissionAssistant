import { WAKE_PHRASE } from './grammar';

export const normalizeWakeText = text => {
  return String(text || '')
    .toLowerCase()
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .trim();
};

const escapeRegex = value => {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
};

/**
 * Checks whether normalized text contains the multi-syllable wake phrase
 * aligned on whitespace boundaries so partial syllables never match.
 */
export const containsWakePhrase = (text, phrase = WAKE_PHRASE) => {
  const normalizedText = normalizeWakeText(text);
  const normalizedPhrase = normalizeWakeText(phrase);

  if (!normalizedText || !normalizedPhrase) {
    return false;
  }

  const pattern = new RegExp(
    `(?:^|\\s)${escapeRegex(normalizedPhrase)}(?:$|\\s)`,
  );
  return pattern.test(normalizedText);
};

/**
 * Tier-2 Temporal Stability Gate requiring consecutive matching partial
 * observations within a bounded window (or a completed endpointed result).
 */
export const createWakeStabilityGate = () => {
  let consecutiveCount = 0;
  let firstMatchAt = 0;

  const reset = () => {
    consecutiveCount = 0;
    firstMatchAt = 0;
  };

  const evaluate = (text, nowMs = Date.now(), options = {}) => {
    const phrase = options.phrase || WAKE_PHRASE;
    const requiredFrames = Math.max(
      1,
      Number(options.WAKE_STABILITY_FRAMES ?? 2),
    );
    const windowMs = Math.max(
      50,
      Number(options.WAKE_STABILITY_WINDOW_MS ?? 400),
    );
    const isFinalResult = Boolean(options.isFinalResult);

    if (!containsWakePhrase(text, phrase)) {
      reset();
      return { triggered: false, count: 0 };
    }

    if (isFinalResult) {
      reset();
      return { triggered: true, count: requiredFrames };
    }

    if (consecutiveCount === 0 || nowMs - firstMatchAt > windowMs) {
      consecutiveCount = 1;
      firstMatchAt = nowMs;
    } else {
      consecutiveCount += 1;
    }

    if (consecutiveCount >= requiredFrames) {
      const confirmedCount = consecutiveCount;
      reset();
      return { triggered: true, count: confirmedCount };
    }

    return { triggered: false, count: consecutiveCount };
  };

  return {
    evaluate,
    reset,
  };
};
