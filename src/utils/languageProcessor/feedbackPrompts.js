export const PROMPTS = {
  system: {
    sleeping: {
      ui: 'Đang ngủ...\n(Gọi "Vi Tần" để đánh thức)',
      tts: 'Tôi đang ngủ! Gọi Vi Tần để đánh thức',
      priority: 7,
    },
    wakingUp: {
      ui: 'Đã thức! Đang chuẩn bị nghe lệnh...',
      tts: null,
      priority: 3,
    },
    listening: {
      ui: 'Đang nghe lệnh...',
      tts: 'Tôi đang nghe lệnh...',
      priority: 3,
    },
  },

  obstacle: {
    on: {
      ui: 'Đã BẬT nhận diện vật cản',
      tts: 'Đã bật nhận diện vật cản! Hãy gọi tôi dậy nếu cần sử dụng chức năng khác',
      priority: 7,
    },
    off: {
      ui: 'Đã TẮT nhận diện vật cản',
      tts: 'Đã tắt nhận diện vật cản! Hãy gọi tôi dậy nếu cần sử dụng chức năng',
      priority: 4,
    },
    tmpOff: {
      ui: 'Tạm thời TẮT nhận diện vật cản',
      tts: 'Tạm thời tắt nhận diện vật cản',
      priority: 3,
    },
    critical: message => ({
      ui: `NGUY HIỂM: ${message}`,
      tts: message, // Không thêm tiền tố, đanh thép phát thẳng nội dung nguy cấp
      priority: 0, // Mức ưu tiên tuyệt đối, ngắt lời ngay lập tức
    }),
    warning: message => ({
      ui: `CẢNH BÁO: ${message}`,
      tts: `Cảnh báo! ${message}`,
      priority: 1, // Ưu tiên cao, ngắt các câu thoại thông tin
    }),
    threat: message => ({
      ui: null,
      tts: `Chú ý! ${message}`,
      priority: 2,
    }),
  },

  find: {
    start: item => ({
      ui: `Đang tìm ${item}...`,
      tts: `Tôi đang tìm ${item}.`,
      priority: 6,
    }),
    found: spatialMessage => ({
      ui: `Đã tìm thấy ${spatialMessage}`,
      tts: `${spatialMessage}`,
      priority: 5,
    }),
    notFound: item => ({
      ui: `Không tìm thấy ${item}`,
      tts: `Tôi không thấy ${item} ở quanh đây`,
      priority: 5,
    }),
    invalid: {
      ui: 'Không rõ đồ vật cần tìm',
      tts: 'Tôi chưa nghe rõ đồ vật cần tìm',
      priority: 4,
    },
  },

  scan: {
    start: {
      ui: 'Đang nhận diện phía trước...',
      tts: 'Tôi đang nhận diện khung cảnh phía trước',
      priority: 6,
    },
    result: item => ({
      ui: `Phía trước: ${item}`,
      tts: `Phía trước có ${item}`,
      priority: 5,
    }),
    sceneResult: description => ({
      ui: `${description}`,
      tts: `${description}`,
      priority: 5,
    }),
    empty: {
      ui: 'Phía trước đang trống',
      tts: 'Tôi không thấy vật thể nào ở phía trước',
      priority: 5,
    },
  },

  currency: {
    start: {
      ui: 'Đang nhận diện mệnh giá tiền...',
      tts: 'Tôi đang nhận diện mệnh giá tiền',
      priority: 6,
    },
    result: money => ({
      ui: `${money}`,
      tts: `Các mệnh giá hiện đang có là ${money}`,
      priority: 5,
    }),
    empty: {
      ui: 'Không nhận diện được mệnh giá',
      tts: 'Tôi không nhận diện được mệnh giá tiền',
      priority: 5,
    },
  },

  text: {
    start: {
      ui: 'Đang đọc văn bản phía trước...',
      tts: 'Tôi đang đọc văn bản phía trước',
      priority: 6,
    },
    result: text => ({
      ui: `${text}`,
      tts: `Nội dung văn bản là ${text}`,
      priority: 5,
    }),
    empty: {
      ui: 'Không nhận diện được văn bản',
      tts: 'Tôi không thấy văn bản nào ở phía trước',
      priority: 5,
    },
  },

  error: {
    invalidCommand: {
      ui: 'Lệnh không hợp lệ',
      tts: 'Tôi chưa hiểu lệnh này',
      priority: 4,
    },
  },

  alert: {
    shaking: {
      ui: 'Camera rung lắc!',
      tts: 'Cảnh báo! Camera không ổn định!',
      priority: 2,
    },
    frameQuality: reason => ({
      ui: `${reason}`,
      tts: `Cảnh báo! ${reason}`,
      priority: 2,
    }),
  },

  benchmark: {
    start: {
      ui: 'Bắt đầu đo 100 khung hình',
      tts: 'Bắt đầu đo',
      priority: 1,
    },
    countdown: {
      ui: 'Bắt đầu sau 10 giây',
      tts: 'Chuẩn bị, mười giây bắt đầu',
      priority: 1,
    },
    cancel: {
      ui: 'Đã hủy hẹn giờ',
      tts: 'Đã hủy hẹn giờ',
      priority: 1,
    },
    complete: {
      ui: 'Đã hoàn thành đo 100 khung hình',
      tts: 'Đã hoàn thành đo',
      priority: 1,
    },
  },
};
