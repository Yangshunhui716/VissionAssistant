import { OBJECT365_LABELS_VI } from '../recognitionProcessor/labels';
import { FOLLOWUP_PRONOUNS, SYNONYM_MAP } from './grammar';
import nluModelWeights from './nluModelWeights.json';

export const normalizeNluText = text => {
  return String(text || '')
    .toLowerCase()
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .trim();
};

const escapeRegExp = value => {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
};

const VOCAB_INDEX = new Map(
  nluModelWeights.vocab.map((feature, index) => [feature, index]),
);

const SORTED_SYNONYMS = Object.entries(SYNONYM_MAP)
  .map(([from, to]) => ({
    from: normalizeNluText(from),
    to: normalizeNluText(to),
  }))
  .sort((a, b) => b.from.length - a.from.length);

const SORTED_OBJECT_LABELS = Array.from(
  new Set(OBJECT365_LABELS_VI.map(label => normalizeNluText(label))),
)
  .filter(Boolean)
  .sort((a, b) => b.length - a.length);

const SORTED_PRONOUNS = Array.from(
  new Set(FOLLOWUP_PRONOUNS.map(p => normalizeNluText(p))),
)
  .filter(Boolean)
  .sort((a, b) => b.length - a.length);

export const FOLLOWUP_INTENTS = new Set([
  'QUERY_DISTANCE',
  'QUERY_DIRECTION',
  'QUERY_MOTION_THREAT',
  'QUERY_IDENTITY',
  'QUERY_COLOR',
  'QUERY_SCENE_SIDE',
  'QUERY_CURRENCY_LAST',
  'QUERY_TEXT_LAST',
  'QUERY_REPEAT_LAST',
]);

export const isFollowUpIntent = intent => FOLLOWUP_INTENTS.has(intent);

export const applyPhraseSynonyms = text => {
  let result = normalizeNluText(text);
  for (let i = 0; i < SORTED_SYNONYMS.length; i++) {
    const syn = SORTED_SYNONYMS[i];
    const regex = new RegExp(`(^|\\s)${escapeRegExp(syn.from)}(?=\\s|$)`, 'g');
    result = result.replace(regex, `$1${syn.to}`);
  }
  return result.replace(/\s+/g, ' ').trim();
};

export const extractRequestedSide = normalizedText => {
  if (!normalizedText) {
    return null;
  }
  if (normalizedText.includes('bên trái')) {
    return 'bên trái';
  }
  if (normalizedText.includes('bên phải')) {
    return 'bên phải';
  }
  if (
    normalizedText.includes('trực diện') ||
    normalizedText.includes('trước mặt') ||
    normalizedText.includes('phía trước')
  ) {
    return 'trực diện';
  }
  return null;
};

/**
 * Masks recognized Objects365 targets (<OBJ>) and follow-up pronouns (<REF>)
 * so the Level-2 TF-IDF intent classifier generalizes across all 365 classes.
 *
 * @param {string} rawText
 * @returns {{
 *   normalizedText: string,
 *   maskedText: string,
 *   matchedObject: string|null,
 *   referencePronoun: string|null,
 *   requestedSide: string|null
 * }}
 */
export const maskSlotsForNlu = rawText => {
  const normalizedText = applyPhraseSynonyms(rawText);
  const requestedSide = extractRequestedSide(normalizedText);

  if (!normalizedText) {
    return {
      normalizedText: '',
      maskedText: '',
      matchedObject: null,
      referencePronoun: null,
      requestedSide: null,
    };
  }

  let maskedText = normalizedText;
  let matchedObject = null;
  let referencePronoun = null;

  for (let i = 0; i < SORTED_PRONOUNS.length; i++) {
    const pronoun = SORTED_PRONOUNS[i];
    const regex = new RegExp(`(^|\\s)${escapeRegExp(pronoun)}(?=\\s|$)`, 'g');
    if (regex.test(maskedText)) {
      if (!referencePronoun) {
        referencePronoun = pronoun;
      }
      maskedText = maskedText.replace(regex, '$1<ref>').replace(/\s+/g, ' ').trim();
    }
  }

  const startsWithFindVerb = /^(tìm|kiếm)\b/.test(normalizedText);
  for (let i = 0; i < SORTED_OBJECT_LABELS.length; i++) {
    const label = SORTED_OBJECT_LABELS[i];
    if (label.length <= 2 && !startsWithFindVerb) {
      continue;
    }
    const regex = new RegExp(`(^|\\s)${escapeRegExp(label)}(?=\\s|$)`, 'g');
    if (regex.test(maskedText)) {
      matchedObject = label;
      maskedText = maskedText.replace(regex, '$1<obj>').replace(/\s+/g, ' ').trim();
      break;
    }
  }

  return {
    normalizedText,
    maskedText,
    matchedObject,
    referencePronoun,
    requestedSide,
  };
};

const extractFeatures = maskedText => {
  const tokens = normalizeNluText(maskedText)
    .split(/\s+/)
    .filter(Boolean);
  const features = [...tokens];
  for (let i = 0; i < tokens.length - 1; i++) {
    features.push(`${tokens[i]}__${tokens[i + 1]}`);
  }
  return features;
};

/**
 * Classifies an already slot-masked Vietnamese utterance using the exported
 * sparse TF-IDF Unigram/Bigram Softmax weights (< 1 ms CPU).
 *
 * @param {string} maskedText
 * @returns {{
 *   intent: string,
 *   confidence: number,
 *   secondIntent: string|null,
 *   secondConfidence: number
 * }}
 */
export const classifyUnifiedIntent = maskedText => {
  const features = extractFeatures(maskedText);
  const { intents, idf, bias, weights } = nluModelWeights;

  if (!features.length) {
    return {
      intent: 'UNKNOWN',
      confidence: 0,
      secondIntent: null,
      secondConfidence: 0,
    };
  }

  const tf = new Map();
  for (let i = 0; i < features.length; i++) {
    const idx = VOCAB_INDEX.get(features[i]);
    if (idx !== undefined) {
      tf.set(idx, (tf.get(idx) || 0) + 1);
    }
  }

  if (tf.size === 0) {
    return {
      intent: 'UNKNOWN',
      confidence: 0,
      secondIntent: null,
      secondConfidence: 0,
    };
  }

  const sparseVec = [];
  let normSq = 0;
  for (const [idx, count] of tf.entries()) {
    const val = count * idf[idx];
    sparseVec.push([idx, val]);
    normSq += val * val;
  }
  const norm = Math.sqrt(normSq) || 1;
  for (let i = 0; i < sparseVec.length; i++) {
    sparseVec[i][1] /= norm;
  }

  const numClasses = intents.length;
  const logits = new Array(numClasses);
  let maxLogit = -Infinity;

  for (let c = 0; c < numClasses; c++) {
    let score = bias[c];
    const row = weights[c];
    for (let i = 0; i < sparseVec.length; i++) {
      const [idx, val] = sparseVec[i];
      const w = row[idx];
      if (w !== undefined) {
        score += w * val;
      }
    }
    logits[c] = score;
    if (score > maxLogit) {
      maxLogit = score;
    }
  }

  let expSum = 0;
  const probs = new Array(numClasses);
  for (let c = 0; c < numClasses; c++) {
    const e = Math.exp(logits[c] - maxLogit);
    probs[c] = e;
    expSum += e;
  }

  let bestIdx = 0;
  let secondIdx = -1;
  for (let c = 0; c < numClasses; c++) {
    probs[c] /= expSum;
    if (probs[c] > probs[bestIdx]) {
      secondIdx = bestIdx;
      bestIdx = c;
    } else if (c !== bestIdx && (secondIdx === -1 || probs[c] > probs[secondIdx])) {
      secondIdx = c;
    }
  }

  return {
    intent: intents[bestIdx],
    confidence: probs[bestIdx],
    secondIntent: secondIdx >= 0 ? intents[secondIdx] : null,
    secondConfidence: secondIdx >= 0 ? probs[secondIdx] : 0,
  };
};
