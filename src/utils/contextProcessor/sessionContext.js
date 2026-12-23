export const CONTEXT_SOURCES = {
  OBSTACLE: 'OBSTACLE',
  SEARCH: 'SEARCH',
  GENERAL: 'GENERAL',
  CURRENCY: 'CURRENCY',
  TEXT: 'TEXT',
};

const STATIC_SOURCES = new Set([
  CONTEXT_SOURCES.CURRENCY,
  CONTEXT_SOURCES.TEXT,
]);

const KNOWN_DIRECTION_SUFFIXES = [
  'trái trực diện',
  'phải trực diện',
  'nhiều hướng',
  'trái phải',
  'trực diện',
  'bên trái',
  'bên phải',
];

export const DEFAULT_CONTEXT_POLICY = {
  OBJECT_TTL_MS: 10000,
  STATIC_SNAPSHOT_TTL_MS: 30000,
  MAX_INTERACTION_TURNS: 5,
};

/**
 * Extracts spatial direction zone from a Vietnamese alert string formatted by analyzeThreat.
 *
 * @param {string} displayName
 * @returns {string|null}
 */
export const extractZoneFromAlertName = displayName => {
  const normalized = String(displayName || '')
    .toLowerCase()
    .trim();
  if (!normalized) {
    return null;
  }

  for (let i = 0; i < KNOWN_DIRECTION_SUFFIXES.length; i++) {
    const suffix = KNOWN_DIRECTION_SUFFIXES[i];
    if (normalized.endsWith(suffix)) {
      return suffix;
    }
  }

  return null;
};

const sanitizeText = value => {
  if (value === undefined || value === null) {
    return null;
  }
  const str = String(value).trim();
  return str.length > 0 ? str : null;
};

const normalizePolicy = config => {
  const objectTtl = Number(config?.OBJECT_TTL_MS);
  const staticTtl = Number(config?.STATIC_SNAPSHOT_TTL_MS);
  const maxTurns = Number(config?.MAX_INTERACTION_TURNS);

  return {
    OBJECT_TTL_MS:
      Number.isFinite(objectTtl) && objectTtl > 0
        ? objectTtl
        : DEFAULT_CONTEXT_POLICY.OBJECT_TTL_MS,
    STATIC_SNAPSHOT_TTL_MS:
      Number.isFinite(staticTtl) && staticTtl > 0
        ? staticTtl
        : DEFAULT_CONTEXT_POLICY.STATIC_SNAPSHOT_TTL_MS,
    MAX_INTERACTION_TURNS:
      Number.isFinite(maxTurns) && maxTurns >= 1
        ? Math.floor(maxTurns)
        : DEFAULT_CONTEXT_POLICY.MAX_INTERACTION_TURNS,
  };
};

const resolveTtlForSource = (source, policy) => {
  return STATIC_SOURCES.has(source)
    ? policy.STATIC_SNAPSHOT_TTL_MS
    : policy.OBJECT_TTL_MS;
};

const evaluateEntryState = (entry, now, policy) => {
  if (!entry) {
    return {
      status: 'EMPTY',
      target: null,
      lastLabel: null,
      source: null,
      ageMs: null,
      ttlMs: null,
    };
  }

  const ttlMs = resolveTtlForSource(entry.source, policy);
  const ageMs = Math.max(0, now - entry.updatedAt);

  if (ageMs > ttlMs) {
    return {
      status: 'EXPIRED',
      target: null,
      lastLabel: entry.label,
      source: entry.source,
      ageMs,
      ttlMs,
    };
  }

  return {
    status: 'ACTIVE',
    target: { ...entry },
    lastLabel: entry.label,
    source: entry.source,
    ageMs,
    ttlMs,
  };
};

/**
 * Creates a deterministic short-term Context Memory Engine for Week 10 (Task 46–49).
 * Holds the most recent detected target, per-source snapshots, and bounded dialogue turns
 * guarded by an explicit TTL (10s default for physical targets) to guarantee zero stale hallucinations.
 *
 * @param {object} [initialConfig]
 */
export const createSessionContext = (initialConfig = {}) => {
  let policy = normalizePolicy(initialConfig);
  let recentTarget = null;
  let bySource = {};
  let turns = [];
  let turnCounter = 0;

  const updateConfig = nextConfig => {
    policy = normalizePolicy({ ...policy, ...(nextConfig || {}) });
    if (turns.length > policy.MAX_INTERACTION_TURNS) {
      turns = turns.slice(turns.length - policy.MAX_INTERACTION_TURNS);
    }
  };

  const recordTarget = (input, now = Date.now()) => {
    if (!input) {
      return null;
    }

    const source = sanitizeText(input.source) || CONTEXT_SOURCES.OBSTACLE;
    const label = sanitizeText(input.label) || sanitizeText(input.displayName);
    if (!label) {
      return null;
    }

    const displayName = sanitizeText(input.displayName) || label;
    const zone =
      sanitizeText(input.zone) || extractZoneFromAlertName(displayName);
    const distanceText = sanitizeText(input.distanceText);
    const motion = sanitizeText(input.motion);
    const threatLevel = sanitizeText(input.threatLevel);
    const color = sanitizeText(input.color);
    const isLowLight = Boolean(input.isLowLight);
    const summaryText = sanitizeText(input.summaryText);
    const sceneItems = Array.isArray(input.sceneItems)
      ? input.sceneItems.map(item => ({ ...item }))
      : null;

    const rawDepth =
      typeof input.rawDepth === 'number' && Number.isFinite(input.rawDepth)
        ? input.rawDepth
        : null;
    const ttc =
      typeof input.ttc === 'number' && Number.isFinite(input.ttc)
        ? input.ttc
        : null;

    const timestamp =
      typeof input.updatedAt === 'number' && Number.isFinite(input.updatedAt)
        ? input.updatedAt
        : now;

    const record = {
      source,
      label,
      displayName,
      zone,
      distanceText,
      rawDepth,
      motion,
      threatLevel,
      ttc,
      color,
      isLowLight,
      sceneItems,
      summaryText,
      updatedAt: timestamp,
    };

    recentTarget = record;
    bySource[source] = record;

    return { ...record };
  };

  const recordTurn = (turnInput, now = Date.now()) => {
    if (!turnInput) {
      return null;
    }

    const utterance = sanitizeText(turnInput.utterance);
    const responseText = sanitizeText(turnInput.responseText);
    if (!utterance && !responseText) {
      return null;
    }

    turnCounter += 1;
    const timestamp =
      typeof turnInput.timestamp === 'number' &&
      Number.isFinite(turnInput.timestamp)
        ? turnInput.timestamp
        : now;

    const entry = {
      id: turnCounter,
      role: sanitizeText(turnInput.role) || 'USER',
      intent: sanitizeText(turnInput.intent) || 'UNKNOWN',
      utterance,
      targetLabel: sanitizeText(turnInput.targetLabel),
      responseText,
      timestamp,
    };

    turns.push(entry);
    if (turns.length > policy.MAX_INTERACTION_TURNS) {
      turns = turns.slice(turns.length - policy.MAX_INTERACTION_TURNS);
    }

    return { ...entry };
  };

  const getActiveTarget = (now = Date.now(), preferredSource = null) => {
    const candidate = preferredSource
      ? bySource[preferredSource] || null
      : recentTarget;
    return evaluateEntryState(candidate, now, policy);
  };

  const getRecentTurns = (now = Date.now()) => {
    return turns
      .filter(item => Math.max(0, now - item.timestamp) <= policy.STATIC_SNAPSHOT_TTL_MS)
      .map(item => ({ ...item }));
  };

  const getSnapshot = (now = Date.now()) => {
    const bySourceStates = {};
    const keys = Object.keys(bySource);
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      bySourceStates[key] = evaluateEntryState(bySource[key], now, policy);
    }

    return {
      policy: { ...policy },
      activeTarget: evaluateEntryState(recentTarget, now, policy),
      bySource: bySourceStates,
      turns: getRecentTurns(now),
    };
  };

  const clear = (source = null) => {
    if (source) {
      delete bySource[source];
      if (recentTarget && recentTarget.source === source) {
        recentTarget = null;
      }
      return;
    }
    recentTarget = null;
    bySource = {};
    turns = [];
  };

  return {
    updateConfig,
    recordTarget,
    recordTurn,
    getActiveTarget,
    getRecentTurns,
    getSnapshot,
    clear,
  };
};
