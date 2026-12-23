import { zh_cn_function_settings_page } from "../zh-CN/function-settings-page";
import type { LocaleMessageSchema } from "../../types";

export const vi_vn_function_settings_page = {
  title: "Cài đặt chức năng",
  agent: {
    memory: "Bộ nhớ",
    schedules: "Tác vụ đã lên lịch",
    refresh: "Làm mới",
    memoryHint: "Tự động lưu và dùng chung cho mọi dự án trên máy. Nội dung được gửi đến mô hình. Không ghi thông tin mật.",
    limit: "Hãy rút ngắn nội dung trước khi lưu.",
    scheduleHint: "Theo giờ địa phương. Cần duy trì ứng dụng đang chạy.",
    needProject: "Mở hoặc lưu dự án trước khi tạo tác vụ.",
    empty: "Không có tác vụ",
    running: "Đang chạy",
    done: "Hoàn tất",
    paused: "Đã tạm dừng",
    enabled: "Đã bật",
    daily: "Hằng ngày",
    everyMinutes: "Chu kỳ (phút)",
    at: "Một lần",
    afterMinutes: "Sau (phút)",
    interval: "Mỗi {N} phút",
    next: "Lần chạy tiếp",
    problem: "Lần trước chưa xong",
    resume: "Tiếp tục",
    pause: "Tạm dừng",
    activate: "Lưu và bật",
    project: "Dự án",
    prompt: "Nội dung tác vụ",
    remove: "Xóa tác vụ này?",
  },
  telegram: {
    token: "Bot Token",
    title: "Điều khiển qua Telegram",
    off: "Đã tắt",
    connecting: "Đang kết nối",
    connected: "Đã kết nối",
    error: "Kết nối thất bại. Kiểm tra token, ID, proxy và kho khóa hệ thống.",
    connect: "Xác minh và bật",
    test: "Kiểm tra token",
    disable: "Tắt",
    hint: "Tạo bot riêng với @BotFather. Chỉ nhập ID số của chính bạn. Tài khoản này có thể điều khiển Agent cục bộ, chạy công cụ và đọc tệp làm việc. Tắt để xóa token đã lưu.",
    user: "ID người dùng Telegram",
  },
  fields: {
    preceding_lines_threshold: {
      title: "Số mục ngữ cảnh phía trước",
      description:
        "Đặt số mục văn bản phía trước được gửi kèm làm ngữ cảnh trong mỗi tác vụ. Sẽ tốn thêm token. Tắt theo mặc định.",
    },
    following_lines_threshold: {
      title: "Số mục ngữ cảnh phía sau",
      description:
        "Đặt số mục văn bản phía sau được gửi kèm làm ngữ cảnh trong mỗi tác vụ. Sẽ tốn thêm token. Tắt theo mặc định.",
    },
    request_timeout: {
      title: "Thời gian chờ yêu cầu",
      description:
        "Thời gian chờ tối đa để mô hình trả lời, đơn vị giây. Quá thời gian mà chưa có trả lời thì tác vụ thất bại.",
    },
    project_save_mode: {
      title: "Nơi lưu dự án",
      description: "Đặt nơi lưu tệp dự án khi tạo dự án mới",
      options: {
        manual: "Chọn mỗi lần",
        fixed: "Thư mục cố định",
        source: "Cạnh tệp nguồn",
      },
    },
    translation_save_mode: {
      title: "Nơi xuất bản dịch",
      description: "Chọn nơi lưu bản dịch khi xuất",
      options: {
        manual: "Chọn mỗi lần",
        fixed: "Thư mục cố định",
        project: "Cạnh tệp dự án",
      },
    },
    output_folder_open_on_finish: {
      title: "Mở thư mục đầu ra sau khi xuất",
      description: "Tự động mở thư mục đầu ra sau khi xuất bản dịch thành công",
    },
    sound_enable: {
      title: "Hiệu ứng âm thanh ứng dụng",
      description: "Bật hoặc tắt âm báo trong toàn bộ ứng dụng. Bật theo mặc định.",
    },
    prompt_enhancement_enable: {
      title: "Tăng cường chỉ dẫn dịch hàng loạt",
      description:
        "Mô phỏng chuỗi suy luận để làm theo chỉ dẫn tốt hơn, giảm token và tăng chất lượng dịch. Bật theo mặc định.",
    },
  },
  feedback: {
    preceding_lines_threshold_invalid:
      "Số mục ngữ cảnh phía trước phải là số nguyên từ 0 đến 9999999 …",
    following_lines_threshold_invalid:
      "Số mục ngữ cảnh phía sau phải là số nguyên từ 0 đến 9999999 …",
    request_timeout_invalid: "Thời gian chờ yêu cầu phải là số trong khoảng hợp lệ …",
    pick_directory_failed: "Chọn thư mục thất bại. Hãy chọn lại thư mục lưu cố định …",
  },
} satisfies LocaleMessageSchema<typeof zh_cn_function_settings_page>;
