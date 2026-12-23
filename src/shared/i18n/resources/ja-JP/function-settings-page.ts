import type { zh_cn_function_settings_page } from "../zh-CN/function-settings-page";
import type { LocaleMessageSchema } from "../../types";
export const ja_jp_function_settings_page = {
  title: "機能設定",
  agent: {
    memory: "メモリ",
    schedules: "定期タスク",
    refresh: "更新",
    memoryHint: "この端末の全プロジェクトで共有し、自動保存します。モデルに送信されるため、機密情報は入力しないでください。",
    limit: "内容を短くしてから保存してください。",
    scheduleHint: "現地時刻で実行します。アプリを起動したままにしてください。",
    needProject: "プロジェクトを開くか保存してください。",
    empty: "タスクなし",
    running: "実行中",
    done: "完了",
    paused: "一時停止中",
    enabled: "有効",
    daily: "毎日",
    everyMinutes: "間隔（分）",
    at: "日時指定",
    afterMinutes: "遅延（分）",
    interval: "{N} 分ごと",
    next: "次回",
    problem: "前回未完了",
    resume: "再開",
    pause: "一時停止",
    activate: "保存して有効化",
    project: "プロジェクト",
    prompt: "タスク内容",
    remove: "このタスクを削除しますか？",
  },
  telegram: {
    token: "Bot Token",
    title: "Telegram リモート操作",
    off: "無効",
    connecting: "接続中",
    connected: "接続済み",
    error: "接続できません。トークン、ユーザー ID、プロキシ、キーリングを確認してください。",
    connect: "確認して有効化",
    test: "トークン確認",
    disable: "無効化",
    hint: "@BotFather で専用のボットを作成し、自分の数値ユーザー ID のみを入力します。このアカウントからローカルの Agent の操作、ツールの実行、作業ファイルの閲覧ができます。無効にするとトークンは削除されます。",
    user: "Telegram ユーザー ID",
  },
  fields: {
    preceding_lines_threshold: {
      title: "参照する前文の項目数",
      description:
        "各タスクに含める参考前文の項目数を設定します。トークン消費量が増えます。既定では無効です。",
    },
    following_lines_threshold: {
      title: "参照する後文の項目数",
      description:
        "各タスクに含める参考後文の項目数を設定します。トークン消費量が増えます。既定では無効です。",
    },
    request_timeout: {
      title: "リクエストのタイムアウト",
      description:
        "モデルの応答を待つ最長時間（秒）です。時間内に応答がない場合、タスクは失敗となります",
    },
    project_save_mode: {
      title: "プロジェクトファイルの保存先",
      description: "新しいプロジェクトを作成するときのプロジェクトファイルの保存先を設定します",
      options: {
        manual: "毎回選択",
        fixed: "固定フォルダー",
        source: "元ファイルと同じフォルダー",
      },
    },
    translation_save_mode: {
      title: "翻訳成果物の保存先",
      description: "翻訳成果物のエクスポート先を設定します",
      options: {
        manual: "毎回選択",
        fixed: "固定フォルダー",
        project: "プロジェクトファイルと同じフォルダー",
      },
    },
    output_folder_open_on_finish: {
      title: "エクスポート完了後に出力フォルダーを開く",
      description: "翻訳成果物のエクスポート成功後に出力フォルダーを自動で開きます",
    },
    sound_enable: {
      title: "アプリのサウンド効果",
      description: "アプリ全体の通知音を有効またはミュートにします。既定で有効です。",
    },
    prompt_enhancement_enable: {
      title: "一括翻訳の指示強化",
      description:
        "思考の連鎖で指示遵守を高め、Token 消費を抑えつつ翻訳品質も高めます。既定で有効です。",
    },
  },
  feedback: {
    preceding_lines_threshold_invalid:
      "参照する前文の項目数は 0 から 9999999 の整数で入力してください …",
    following_lines_threshold_invalid:
      "参照する後文の項目数は 0 から 9999999 の整数で入力してください …",
    request_timeout_invalid: "タイムアウトには有効な範囲の数値を入力してください …",
    pick_directory_failed: "フォルダーを選択できませんでした。固定の保存先を選び直してください …",
  },
} satisfies LocaleMessageSchema<typeof zh_cn_function_settings_page>;
