import { getBoxCenters } from '../spatialProcessor/geometryUtils';

const getProminentObject = (
  parsedDetections,
  labelsVi,
  yoloBounds,
  distanceSmoothingFactor,
) => {
  'worklet';

  let prominentName = null;
  let prominentBox = null;
  let maxWeight = 0;

  const frameCenterX = yoloBounds.padX + yoloBounds.newW / 2;
  const frameCenterY = yoloBounds.padY + yoloBounds.newH / 2;

  for (let i = 0; i < parsedDetections.length; i++) {
    const obj = parsedDetections[i];
    const area = obj.width * obj.height;
    const { cx, cy } = getBoxCenters(obj);

    const distToCenter = Math.sqrt(
      Math.pow(cx - frameCenterX, 2) + Math.pow(cy - frameCenterY, 2),
    );

    const weight = area / (distToCenter + distanceSmoothingFactor);

    if (weight > maxWeight) {
      maxWeight = weight;
      prominentName = labelsVi[obj.labelIdx];
      prominentBox = obj;
    }
  }

  if (!prominentName) {
    return null;
  }

  return {
    name: prominentName,
    box: prominentBox,
  };
};

export const processGeneralScan = (
  parsedDetections,
  labelsVi,
  yoloBounds,
  generalScanConfig,
) => {
  'worklet';

  const { DIST_SMOOTHING_FACTOR, MAX_FRAMES } = generalScanConfig;

  globalThis.__scanFrameCount = (globalThis.__scanFrameCount || 0) + 1;
  globalThis.__scanResults = globalThis.__scanResults || [];
  globalThis.__scanLastBoxes = globalThis.__scanLastBoxes || {};
  globalThis.__scanClassStats = globalThis.__scanClassStats || {};

  const prominentItem = getProminentObject(
    parsedDetections,
    labelsVi,
    yoloBounds,
    DIST_SMOOTHING_FACTOR,
  );

  if (prominentItem && prominentItem.name) {
    globalThis.__scanResults.push(prominentItem.name);
    globalThis.__scanLastBoxes[prominentItem.name] = prominentItem.box;
  }

  const seenInFrame = {};
  const frameGroups = {};
  for (let i = 0; i < parsedDetections.length; i++) {
    const obj = parsedDetections[i];
    const name = labelsVi[obj.labelIdx];
    if (!name) {
      continue;
    }

    if (!frameGroups[name]) {
      frameGroups[name] = { count: 0, maxArea: 0, mainBox: obj };
    }
    frameGroups[name].count += 1;
    const area = obj.width * obj.height;
    if (area > frameGroups[name].maxArea) {
      frameGroups[name].maxArea = area;
      frameGroups[name].mainBox = obj;
    }

    if (!seenInFrame[name]) {
      seenInFrame[name] = true;
      if (!globalThis.__scanClassStats[name]) {
        globalThis.__scanClassStats[name] = {
          frameHits: 0,
          counts: [],
          lastBox: obj,
          maxArea: area,
        };
      }
      globalThis.__scanClassStats[name].frameHits += 1;
    }
  }

  const frameGroupNames = Object.keys(frameGroups);
  for (let i = 0; i < frameGroupNames.length; i++) {
    const name = frameGroupNames[i];
    const grp = frameGroups[name];
    const stat = globalThis.__scanClassStats[name];
    if (stat) {
      stat.counts.push(grp.count);
      stat.lastBox = grp.mainBox;
      if (grp.maxArea > stat.maxArea) {
        stat.maxArea = grp.maxArea;
      }
    }
  }

  if (globalThis.__scanFrameCount < MAX_FRAMES) {
    return {
      status: 'SCANNING',
      result: null,
      prominentMeta: null,
      sceneCandidates: [],
    };
  }

  let bestMatch = null;

  if (globalThis.__scanResults.length > 0) {
    const counts = {};
    let maxCount = 0;

    for (let i = 0; i < globalThis.__scanResults.length; i++) {
      const name = globalThis.__scanResults[i];
      counts[name] = (counts[name] || 0) + 1;

      if (counts[name] > maxCount) {
        maxCount = counts[name];
        bestMatch = name;
      }
    }
  }

  const bestBox = bestMatch ? globalThis.__scanLastBoxes[bestMatch] || null : null;

  const minStableHits = Math.max(2, Math.floor(MAX_FRAMES * 0.4));
  const candidateNames = Object.keys(globalThis.__scanClassStats);
  const sceneCandidates = [];

  for (let i = 0; i < candidateNames.length; i++) {
    const name = candidateNames[i];
    const stat = globalThis.__scanClassStats[name];
    if (stat.frameHits < minStableHits) {
      continue;
    }

    const sortedCounts = stat.counts.slice().sort((a, b) => a - b);
    const medianCount =
      sortedCounts.length > 0
        ? sortedCounts[Math.floor(sortedCounts.length / 2)]
        : 1;

    sceneCandidates.push({
      label: name,
      count: medianCount,
      frameHits: stat.frameHits,
      maxArea: stat.maxArea,
      box: stat.lastBox,
    });
  }

  sceneCandidates.sort((a, b) => {
    if (b.frameHits !== a.frameHits) {
      return b.frameHits - a.frameHits;
    }
    return b.maxArea - a.maxArea;
  });

  const topSceneCandidates = sceneCandidates.slice(0, 3);

  globalThis.__scanFrameCount = 0;
  globalThis.__scanResults = [];
  globalThis.__scanLastBoxes = {};
  globalThis.__scanClassStats = {};

  return {
    status: 'DONE',
    result: bestMatch ? [bestMatch] : [],
    prominentMeta: bestMatch
      ? {
          label: bestMatch,
          box: bestBox,
        }
      : null,
    sceneCandidates: topSceneCandidates,
  };
};

export const resetGeneralScan = () => {
  'worklet';

  globalThis.__scanFrameCount = 0;
  globalThis.__scanResults = [];
  globalThis.__scanLastBoxes = {};
  globalThis.__scanClassStats = {};
};
