const fs = require('fs');
const path = require('path');

/**
 * Unified Level-2 NLU Trainer (Task 52 - Slot-Masked TF-IDF Unigram/Bigram Softmax).
 * Pure Node.js offline trainer with zero external dependencies.
 * Outputs compact JSON weights (< 50 KB) into src/utils/languageProcessor/nluModelWeights.json.
 */

const TRAINING_CORPUS = {
  OBSTACLE_ON: [
    'bật vật cản',
    'mở vật cản',
    'bật cảnh báo vật cản',
    'mở nhận diện vật cản',
    'bật chướng ngại vật',
    'khởi động cảnh báo vật cản',
    'bật báo cản đường',
    'mở chế độ vật cản',
    'tiếp tục cảnh báo vật cản',
    'chạy lại vật cản',
    'giúp tôi bật cảnh báo vật cản',
    'bật lại nhận diện chướng ngại vật',
    'mở cảnh báo đường đi',
    'cho chạy lại cảnh báo vật cản',
    'kích hoạt lại cảnh báo vật cản',
  ],
  OBSTACLE_OFF: [
    'tắt vật cản',
    'ngừng vật cản',
    'dừng vật cản',
    'hủy vật cản',
    'tắt cảnh báo vật cản',
    'tắt nhận diện chướng ngại vật',
    'ngừng báo cản đường',
    'dừng cảnh báo vật cản đi',
    'thôi đừng báo vật cản nữa',
    'tắt báo cản đường giúp tôi',
    'ngưng cảnh báo vật cản',
    'tắt chế độ vật cản',
    'hủy cảnh báo chướng ngại vật',
    'tạm dừng vật cản',
    'không cần báo vật cản nữa',
  ],
  FIND: [
    'tìm <OBJ>',
    'tìm giúp tôi <OBJ>',
    'tìm cho mình <OBJ>',
    'kiếm <OBJ>',
    'kiếm giúp tui <OBJ>',
    'tìm <OBJ> ở đâu',
    '<OBJ> ở đâu',
    '<OBJ> đang ở đâu',
    '<OBJ> nằm ở đâu',
    'có thấy <OBJ> không',
    'xác định <OBJ>',
    'tìm xem <OBJ> đâu rồi',
    'kiếm giùm <OBJ> đi',
    'trợ lý tìm <OBJ>',
    'tìm thử <OBJ> xem',
    'có <OBJ> quanh đây không',
  ],
  GENERAL: [
    'phía trước có gì',
    'trước mặt có gì',
    'xung quanh có gì',
    'nhận diện đồ vật xung quanh',
    'nhìn phía trước có gì',
    'mô tả khung cảnh phía trước',
    'mô tả khung cảnh',
    'mô tả phía trước giúp tôi',
    'khung cảnh trước mặt có gì',
    'quét xung quanh xem có gì',
    'phía trước có những gì',
    'xem thử trước mặt có đồ gì',
    'có gì trước mặt vậy',
    'trước mặt đang có gì',
    'nhận diện khung cảnh trước mặt',
    'cho biết xung quanh có đồ vật gì',
  ],
  CURRENCY: [
    'nhận diện tiền',
    'đọc tiền',
    'kiểm tra tiền',
    'xem mệnh giá tiền',
    'đếm tiền giúp tôi',
    'tờ tiền này bao nhiêu',
    'đây là tiền gì',
    'nhận diện mệnh giá tiền tệ',
    'đếm giùm mấy tờ tiền',
    'xem giùm bao nhiêu tiền đây',
    'kiểm tra tờ tiền này mấy đồng',
    'quét tiền tệ',
    'đọc mệnh giá tờ tiền',
    'xem tiền giúp mình',
    'nhận dạng tiền giấy',
  ],
  TEXT: [
    'đọc văn bản',
    'đọc chữ',
    'nhận diện văn bản',
    'đọc tài liệu',
    'đọc trang giấy này',
    'xem chữ trên bảng',
    'đọc chữ phía trước',
    'biển này viết gì',
    'quét văn bản giúp tôi',
    'đọc nội dung giấy này',
    'xem văn bản trước mặt',
    'đọc dòng chữ kia giúp mình',
    'trên bảng ghi chữ gì',
    'kiểm tra văn bản',
    'đọc giúp tôi đoạn chữ này',
  ],
  QUERY_DISTANCE: [
    '<REF> cách bao xa',
    '<REF> xa hay gần',
    '<REF> có gần tôi không',
    '<REF> gần không',
    '<REF> bao nhiêu mét',
    '<REF> cách mấy mét',
    '<REF> gần chưa',
    'khoảng cách <REF> bao nhiêu',
    '<REF> còn xa không',
    '<REF> cách tôi bao xa',
    'cách bao xa rồi',
    'nó gần lắm không',
    '<REF> ở xa hay gần',
    'tới <REF> còn bao xa',
    'khoảng cách tới <REF>',
  ],
  QUERY_DIRECTION: [
    '<REF> đang ở đâu',
    '<REF> ở đâu',
    '<REF> nằm ở đâu',
    '<REF> ở bên nào',
    '<REF> nằm bên nào',
    '<REF> bên trái hay bên phải',
    '<REF> hướng nào',
    '<REF> nằm hướng nào vậy',
    '<REF> ở phía nào',
    '<REF> bên trái phải không',
    '<REF> trực diện hay bên cạnh',
    'hướng của <REF>',
    '<REF> đang nằm phía nào',
    'vị trí của <REF>',
  ],
  QUERY_MOTION_THREAT: [
    '<REF> có di chuyển không',
    '<REF> đứng yên hay đang đi',
    '<REF> đang đứng yên hả',
    '<REF> có đang tiến lại gần không',
    '<REF> có lại gần không',
    '<REF> có nguy hiểm không',
    'có nguy hiểm không',
    '<REF> sắp đụng chưa',
    '<REF> có lao tới không',
    '<REF> di chuyển hướng nào',
    '<REF> đang đi hay đứng yên',
    '<REF> có an toàn không',
    'tình trạng chuyển động của <REF>',
    '<REF> có đang tiến tới không',
  ],
  QUERY_IDENTITY: [
    '<REF> là cái gì',
    '<REF> tên gì',
    'tên <REF> là gì',
    'vừa rồi là vật gì',
    'lúc nãy là cái gì',
    'bạn vừa thấy cái gì',
    '<REF> là vật gì vậy',
    'mới nãy bạn báo cái gì',
    'vật trước mặt tên gì',
    'cái vừa thấy là gì',
    'đó là thứ gì',
    '<REF> thuộc loại gì',
  ],
  QUERY_COLOR: [
    '<REF> màu gì',
    '<REF> có màu gì',
    'màu sắc của <REF>',
    '<REF> màu gì vậy',
    'cho hỏi <REF> màu gì',
    'cái vừa thấy màu gì',
    '<REF> màu sắc thế nào',
    'nhìn xem <REF> màu gì',
    'màu của <REF> là gì',
    '<REF> đậm hay nhạt màu gì',
    'biết <REF> màu gì không',
    'vật đó màu gì thế',
  ],
  QUERY_SCENE_SIDE: [
    'bên trái có gì',
    'bên phải có gì',
    'ở bên trái có gì không',
    'ở bên phải có vật gì',
    'trực diện có những gì',
    'bên trái là cái gì',
    'bên phải vừa thấy gì',
    'phía bên trái có đồ gì',
    'phía bên phải có gì vậy',
    'ngay trước mặt có những gì',
    'bên trái có vật cản gì',
    'bên phải đang có gì',
  ],
  QUERY_CURRENCY_LAST: [
    'lúc nãy bao nhiêu tiền',
    'vừa rồi mấy đồng',
    'tổng cộng bao nhiêu tiền',
    'mệnh giá vừa rồi là mấy',
    'mấy nghìn lúc nãy',
    'nãy bạn đếm được bao nhiêu tiền',
    'tiền vừa quét bao nhiêu',
    'tổng tiền lúc nãy là gì',
    'vừa nãy tờ mấy nghìn',
    'đếm lại tổng tiền vừa rồi',
    'số tiền lúc nãy bao nhiêu',
    'nãy có những mệnh giá nào',
  ],
  QUERY_TEXT_LAST: [
    'lúc nãy đọc chữ gì',
    'nội dung văn bản vừa rồi',
    'đoạn chữ vừa nãy là gì',
    'vừa rồi đọc được gì',
    'văn bản lúc nãy viết gì',
    'nhắc lại nội dung chữ vừa rồi',
    'lúc nãy trên bảng ghi gì',
    'tài liệu vừa đọc nói gì',
    'đọc lại chữ vừa rồi',
    'chữ lúc nãy là gì thế',
    'nãy bạn đọc đoạn văn bản nào',
  ],
  QUERY_REPEAT_LAST: [
    'nhắc lại đi',
    'nói lại lần nữa',
    'vừa nãy bạn nói gì',
    'nói lại giúp tôi',
    'nhắc lại câu vừa rồi',
    'bạn mới nói gì vậy',
    'nghe không rõ nói lại đi',
    'lặp lại đi',
    'đọc lại câu trả lời vừa nãy',
    'nói lại giùm mình',
    'vừa báo gì thế nhắc lại đi',
  ],
};

const normalize = text => {
  return String(text || '')
    .toLowerCase()
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .trim();
};

const extractNgrams = text => {
  const tokens = normalize(text).split(' ').filter(Boolean);
  const features = [...tokens];
  for (let i = 0; i < tokens.length - 1; i++) {
    features.push(`${tokens[i]}__${tokens[i + 1]}`);
  }
  return features;
};

const train = () => {
  const intents = Object.keys(TRAINING_CORPUS);
  const samples = [];

  for (const intent of intents) {
    for (const sentence of TRAINING_CORPUS[intent]) {
      samples.push({ intent, features: extractNgrams(sentence) });
    }
  }

  // Build vocabulary & IDF
  const df = new Map();
  for (const s of samples) {
    const unique = new Set(s.features);
    for (const feat of unique) {
      df.set(feat, (df.get(feat) || 0) + 1);
    }
  }

  const vocab = Array.from(df.keys()).sort();
  const vocabIndex = new Map(vocab.map((f, idx) => [f, idx]));
  const N = samples.length;
  const idf = vocab.map(f => Math.log((N + 1) / (df.get(f) + 1)) + 1);

  const vectorize = features => {
    const tf = new Map();
    for (const f of features) {
      const idx = vocabIndex.get(f);
      if (idx !== undefined) {
        tf.set(idx, (tf.get(idx) || 0) + 1);
      }
    }
    const entries = [];
    let normSq = 0;
    for (const [idx, count] of tf.entries()) {
      const val = count * idf[idx];
      entries.push([idx, val]);
      normSq += val * val;
    }
    const norm = Math.sqrt(normSq) || 1;
    for (let i = 0; i < entries.length; i++) {
      entries[i][1] /= norm;
    }
    return entries;
  };

  const dataset = samples.map(s => ({
    y: intents.indexOf(s.intent),
    x: vectorize(s.features),
  }));

  const C = intents.length;
  const D = vocab.length;
  const weights = Array.from({ length: C }, () => new Float64Array(D));
  const bias = new Float64Array(C);

  const epochs = 450;
  const lr = 1.2;
  const l2 = 1e-4;

  for (let epoch = 0; epoch < epochs; epoch++) {
    const gradW = Array.from({ length: C }, () => new Float64Array(D));
    const gradB = new Float64Array(C);

    for (const sample of dataset) {
      const logits = new Float64Array(C);
      let maxLogit = -Infinity;

      for (let c = 0; c < C; c++) {
        let sum = bias[c];
        const w = weights[c];
        for (const [idx, val] of sample.x) {
          sum += w[idx] * val;
        }
        logits[c] = sum;
        if (sum > maxLogit) {
          maxLogit = sum;
        }
      }

      let expSum = 0;
      const probs = new Float64Array(C);
      for (let c = 0; c < C; c++) {
        const e = Math.exp(logits[c] - maxLogit);
        probs[c] = e;
        expSum += e;
      }
      for (let c = 0; c < C; c++) {
        probs[c] /= expSum;
      }

      for (let c = 0; c < C; c++) {
        const err = probs[c] - (c === sample.y ? 1 : 0);
        gradB[c] += err;
        const gW = gradW[c];
        for (const [idx, val] of sample.x) {
          gW[idx] += err * val;
        }
      }
    }

    const invN = 1 / dataset.length;
    for (let c = 0; c < C; c++) {
      bias[c] -= lr * gradB[c] * invN;
      const w = weights[c];
      const gW = gradW[c];
      for (let d = 0; d < D; d++) {
        w[d] -= lr * (gW[d] * invN + l2 * w[d]);
      }
    }
  }

  // Evaluate accuracy & round compactly
  let correct = 0;
  const errors = [];
  for (let i = 0; i < dataset.length; i++) {
    const sample = dataset[i];
    let bestC = 0;
    let bestScore = -Infinity;
    for (let c = 0; c < C; c++) {
      let sum = bias[c];
      for (const [idx, val] of sample.x) {
        sum += weights[c][idx] * val;
      }
      if (sum > bestScore) {
        bestScore = sum;
        bestC = c;
      }
    }
    if (bestC === sample.y) {
      correct++;
    } else {
      errors.push(`${samples[i].intent} -> ${intents[bestC]}`);
    }
  }

  const sparseWeights = weights.map(wRow => {
    const rowObj = {};
    for (let d = 0; d < D; d++) {
      const rounded = Number(wRow[d].toFixed(4));
      if (Math.abs(rounded) >= 0.02) {
        rowObj[d] = rounded;
      }
    }
    return rowObj;
  });

  const artifact = {
    version: 1,
    intents,
    vocab,
    idf: idf.map(v => Number(v.toFixed(4))),
    bias: Array.from(bias, v => Number(v.toFixed(4))),
    weights: sparseWeights,
  };

  const outPath = path.resolve(
    __dirname,
    '../src/utils/languageProcessor/nluModelWeights.json',
  );
  fs.writeFileSync(outPath, JSON.stringify(artifact));

  const bytes = fs.statSync(outPath).size;
  console.log(
    `[NLU Trainer] Intents=${C} | Samples=${N} | Vocab=${D} | TrainAcc=${((correct / N) * 100).toFixed(2)}% (${correct}/${N}) | Size=${bytes} bytes (${(bytes / 1024).toFixed(1)} KB)`,
  );
  if (errors.length > 0) {
    console.log('[NLU Trainer] Misclassified:', errors);
  }
};

train();
