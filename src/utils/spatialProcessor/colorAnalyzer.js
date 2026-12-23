export const LOW_LIGHT_LUMA_THRESHOLD = 40;

/**
 * Converts normalized RGB [0, 1] values into a Vietnamese dominant color label via HSV thresholds.
 * Runs in Worklet/JS with O(1) cost and zero native heap allocations.
 *
 * @param {number} r
 * @param {number} g
 * @param {number} b
 * @returns {string}
 */
export const classifyRgbPixelVi = (r, g, b) => {
  'worklet';

  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const v = max;
  const d = max - min;
  const s = max === 0 ? 0 : d / max;

  if (v < 0.16) {
    return 'đen';
  }

  if (s < 0.18) {
    return v > 0.78 ? 'trắng' : 'xám';
  }

  let h = 0;
  if (d !== 0) {
    if (max === r) {
      h = (g - b) / d + (g < b ? 6 : 0);
    } else if (max === g) {
      h = (b - r) / d + 2;
    } else {
      h = (r - g) / d + 4;
    }
    h *= 60;
  }

  if (h < 15 || h >= 340) {
    if (v < 0.45 && s >= 0.35) {
      return 'nâu';
    }
    if (s < 0.55 && v > 0.65) {
      return 'hồng';
    }
    return 'đỏ';
  }

  if (h < 38) {
    return v < 0.52 ? 'nâu' : 'cam';
  }

  if (h < 68) {
    return 'vàng';
  }

  if (h < 165) {
    return 'xanh lá';
  }

  if (h < 255) {
    return 'xanh dương';
  }

  if (h < 295) {
    return 'tím';
  }

  return 'hồng';
};

/**
 * Extracts dominant Vietnamese color from a planar CHW float32 tensor buffer
 * by majority voting on a 5x5 grid inside the inner 40%x40% core ROI of a bounding box.
 *
 * @param {Float32Array|ArrayLike<number>|null} chwBuffer
 * @param {{ x: number, y: number, width: number, height: number }|null} box
 * @param {{ dstW: number, dstH: number }|null} bounds
 * @param {number|null} [lumaMean=null]
 * @returns {{ color: string|null, isLowLight: boolean }}
 */
export const extractDominantColorFromChw = (
  chwBuffer,
  box,
  bounds,
  lumaMean = null,
) => {
  'worklet';

  const isLowLight =
    typeof lumaMean === 'number' &&
    Number.isFinite(lumaMean) &&
    lumaMean < LOW_LIGHT_LUMA_THRESHOLD;

  if (!chwBuffer || !box || !bounds || box.width <= 0 || box.height <= 0) {
    return { color: null, isLowLight };
  }

  const dstW = bounds.dstW || 320;
  const dstH = bounds.dstH || 320;
  const planeSize = dstW * dstH;

  if (chwBuffer.length < planeSize * 3) {
    return { color: null, isLowLight };
  }

  const coreX = box.x + box.width * 0.3;
  const coreY = box.y + box.height * 0.3;
  const coreW = Math.max(1, box.width * 0.4);
  const coreH = Math.max(1, box.height * 0.4);

  const gridSize = 5;
  const counts = {};
  let dominantColor = null;
  let maxVotes = 0;

  for (let gy = 0; gy < gridSize; gy++) {
    const sy = Math.min(
      dstH - 1,
      Math.max(0, Math.floor(coreY + ((gy + 0.5) * coreH) / gridSize)),
    );
    for (let gx = 0; gx < gridSize; gx++) {
      const sx = Math.min(
        dstW - 1,
        Math.max(0, Math.floor(coreX + ((gx + 0.5) * coreW) / gridSize)),
      );

      const idx = sy * dstW + sx;
      const r = chwBuffer[idx];
      const g = chwBuffer[planeSize + idx];
      const b = chwBuffer[planeSize * 2 + idx];

      const label = classifyRgbPixelVi(r, g, b);
      counts[label] = (counts[label] || 0) + 1;
      if (counts[label] > maxVotes) {
        maxVotes = counts[label];
        dominantColor = label;
      }
    }
  }

  return {
    color: dominantColor,
    isLowLight,
  };
};
