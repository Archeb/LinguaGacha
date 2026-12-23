import type { zh_cn_function_settings_page } from "../zh-CN/function-settings-page";
import type { LocaleMessageSchema } from "../../types";
export const ko_kr_function_settings_page = {
  title: "기능 설정",
  agent: {
    memory: "메모리",
    schedules: "예약 작업",
    refresh: "새로 고침",
    memoryHint: "이 기기의 모든 프로젝트에서 공유하며 자동 저장됩니다. 모델에 전송되므로 민감한 정보는 적지 마세요.",
    limit: "저장하기 전에 내용을 줄여 주세요.",
    scheduleHint: "현지 시간 기준입니다. 앱을 켜 두세요.",
    needProject: "먼저 프로젝트를 열거나 저장하세요.",
    empty: "예약 작업 없음",
    running: "실행 중",
    done: "완료",
    paused: "일시 중지됨",
    enabled: "활성화됨",
    daily: "매일",
    everyMinutes: "간격(분)",
    at: "지정 시간",
    afterMinutes: "지연(분)",
    interval: "{N}분마다",
    next: "다음 실행",
    problem: "지난 작업 미완료",
    resume: "재개",
    pause: "일시 중지",
    activate: "저장 및 활성화",
    project: "프로젝트",
    prompt: "작업 내용",
    remove: "이 예약 작업을 삭제할까요?",
  },
  telegram: {
    token: "Bot Token",
    title: "Telegram 원격 제어",
    off: "사용 안 함",
    connecting: "연결 중",
    connected: "연결됨",
    error: "연결 실패. 토큰, 사용자 ID, 프록시 및 시스템 키링을 확인하세요.",
    connect: "확인 후 사용",
    test: "토큰 확인",
    disable: "사용 중지",
    hint: "@BotFather로 전용 봇을 만들고 본인의 숫자 사용자 ID만 입력하세요. 이 계정은 로컬 Agent를 제어하고 도구를 실행하며 작업 파일을 읽을 수 있습니다. 사용을 중지하면 저장된 토큰이 삭제됩니다.",
    user: "Telegram 사용자 ID",
  },
  fields: {
    preceding_lines_threshold: {
      title: "참고할 앞선 문맥의 항목 수",
      description:
        "각 작업에 참고용으로 포함할 앞선 문맥의 텍스트 항목 수를 설정합니다. 토큰 사용량이 증가합니다. 기본적으로 비활성화됩니다.",
    },
    following_lines_threshold: {
      title: "참고할 뒤따르는 문맥의 항목 수",
      description:
        "각 작업에 참고용으로 포함할 뒤따르는 문맥의 텍스트 항목 수를 설정합니다. 토큰 사용량이 증가합니다. 기본적으로 비활성화됩니다.",
    },
    request_timeout: {
      title: "요청 제한 시간",
      description:
        "모델 응답을 기다리는 최대 시간(초)입니다. 시간 내에 응답이 없으면 작업을 실패로 처리합니다",
    },
    project_save_mode: {
      title: "프로젝트 파일 저장 위치",
      description: "새 프로젝트를 만들 때 프로젝트 파일을 저장할 위치를 설정합니다",
      options: {
        manual: "매번 직접 선택",
        fixed: "지정 폴더",
        source: "원본 파일과 같은 폴더",
      },
    },
    translation_save_mode: {
      title: "번역 결과물 저장 위치",
      description: "내보낸 번역 결과물을 저장할 위치를 설정합니다",
      options: {
        manual: "매번 직접 선택",
        fixed: "지정 폴더",
        project: "프로젝트 파일과 같은 폴더",
      },
    },
    output_folder_open_on_finish: {
      title: "내보내기 완료 후 출력 폴더 열기",
      description: "번역 결과물을 성공적으로 내보낸 후 출력 폴더를 자동으로 엽니다",
    },
    sound_enable: {
      title: "앱 효과음",
      description: "앱 전체의 알림 효과음을 켜거나 끕니다. 기본적으로 사용합니다.",
    },
    prompt_enhancement_enable: {
      title: "일괄 번역 지시 강화",
      description:
        "사고의 연쇄로 지시 준수를 강화해 Token 사용량을 줄이고 번역 품질을 높입니다. 기본적으로 사용합니다.",
    },
  },
  feedback: {
    preceding_lines_threshold_invalid:
      "참고할 앞선 문맥의 항목 수는 0에서 9999999 사이의 정수여야 합니다 …",
    following_lines_threshold_invalid:
      "참고할 뒤따르는 문맥의 항목 수는 0에서 9999999 사이의 정수여야 합니다 …",
    request_timeout_invalid: "요청 제한 시간에 유효한 범위의 숫자를 입력해 주세요 …",
    pick_directory_failed: "폴더를 선택하지 못했습니다. 지정 저장 폴더를 다시 선택해 주세요 …",
  },
} satisfies LocaleMessageSchema<typeof zh_cn_function_settings_page>;
