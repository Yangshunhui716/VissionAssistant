import { calculateIoU } from '../spatialProcessor/geometryUtils';

/**
 * Class-Aware Spatial Non-Maximum Suppression (NMS) cho đầu ra YOLO26 End-to-End.
 * Khử các bounding box trùng lặp trên cùng 1 tờ tiền (cùng mệnh giá hoặc nhầm lẫn
 * mặt trước/sau khác mệnh giá tại cùng một tọa độ vật lý), đồng thời bảo toàn các
 * tờ tiền thật xếp chồng lên nhau ở khoảng cách IoU trung bình.
 *
 * @param {Array<object>} detections - Danh sách { labelIdx, score, x, y, width, height }
 * @param {number} sameClassIouThreshold - Ngưỡng IoU loại bỏ box trùng cùng mệnh giá (mặc định 0.45)
 * @param {number} diffClassIouThreshold - Ngưỡng IoU loại bỏ box bóng ma khác mệnh giá (mặc định 0.75)
 * @returns {Array<object>} - Danh sách detection đã được lọc
 */
export const applyClassAwareSpatialNMS = (
  detections,
  sameClassIouThreshold = 0.45,
  diffClassIouThreshold = 0.75,
) => {
  'worklet';

  if (!detections || detections.length <= 1) {
    return detections || [];
  }

  const sorted = detections
    .slice()
    .sort((a, b) => (b.score || 0) - (a.score || 0));

  const kept = [];

  for (let i = 0; i < sorted.length; i++) {
    const det = sorted[i];
    let suppressed = false;

    for (let j = 0; j < kept.length; j++) {
      const existing = kept[j];
      const iou = calculateIoU(det, existing);
      const isSameClass = det.labelIdx === existing.labelIdx;
      const threshold = isSameClass
        ? sameClassIouThreshold
        : diffClassIouThreshold;

      if (iou > threshold) {
        suppressed = true;
        break;
      }
    }

    if (!suppressed) {
      kept.push(det);
    }
  }

  return kept;
};

export const processCurrencyScan = (
  parsedCurrency,
  labelsVi,
  currencyConfig,
) => {
  'worklet';

  const { MAX_FRAMES, MIN_APPEARANCE_COUNT } = currencyConfig;
  const sameClassIou =
    currencyConfig.SAME_CLASS_IOU_THRESHOLD !== undefined
      ? currencyConfig.SAME_CLASS_IOU_THRESHOLD
      : 0.45;
  const diffClassIou =
    currencyConfig.DIFF_CLASS_IOU_THRESHOLD !== undefined
      ? currencyConfig.DIFF_CLASS_IOU_THRESHOLD
      : 0.75;

  globalThis.__currencyFrameCount = (globalThis.__currencyFrameCount || 0) + 1;
  globalThis.__currencyResults = globalThis.__currencyResults || [];

  const filteredDetections = applyClassAwareSpatialNMS(
    parsedCurrency,
    sameClassIou,
    diffClassIou,
  );

  const currentFrameCounts = {};

  for (let i = 0; i < filteredDetections.length; i++) {
    const id = filteredDetections[i].labelIdx;
    currentFrameCounts[id] = (currentFrameCounts[id] || 0) + 1;
  }

  globalThis.__currencyResults.push(currentFrameCounts);

  if (globalThis.__currencyFrameCount < MAX_FRAMES) {
    return {
      done: false,
      result: null,
    };
  }

  const perFrameCountsById = {};
  const appearanceCount = {};

  for (let i = 0; i < globalThis.__currencyResults.length; i++) {
    const frameCounts = globalThis.__currencyResults[i];
    const ids = Object.keys(frameCounts);

    for (let j = 0; j < ids.length; j++) {
      const id = ids[j];

      appearanceCount[id] = (appearanceCount[id] || 0) + 1;
      if (!perFrameCountsById[id]) {
        perFrameCountsById[id] = [];
      }
      perFrameCountsById[id].push(frameCounts[id]);
    }
  }

  globalThis.__currencyFrameCount = 0;
  globalThis.__currencyResults = [];

  const resultParts = [];
  const validIds = Object.keys(appearanceCount);

  for (let i = 0; i < validIds.length; i++) {
    const id = validIds[i];

    if (appearanceCount[id] >= MIN_APPEARANCE_COUNT) {
      // Dùng trung vị (median) số tờ trên các khung hình xuất hiện để chống nhiễu spike 1 frame
      const counts = perFrameCountsById[id].slice().sort((a, b) => a - b);
      const qty = counts[Math.floor(counts.length / 2)];
      const name = labelsVi[id];

      resultParts.push(`${qty} tờ ${name}`);
    }
  }

  return {
    done: true,
    result: resultParts.length === 0 ? null : resultParts.join(', '),
  };
};

export const resetCurrencyScan = () => {
  'worklet';

  globalThis.__currencyFrameCount = 0;
  globalThis.__currencyResults = [];
};
