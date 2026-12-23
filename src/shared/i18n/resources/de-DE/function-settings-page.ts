import { zh_cn_function_settings_page } from "../zh-CN/function-settings-page";
import type { LocaleMessageSchema } from "../../types";

export const de_de_function_settings_page = {
  title: "Funktionseinstellungen",
  agent: {
    memory: "Gedächtnis",
    schedules: "Geplante Aufgaben",
    refresh: "Aktualisieren",
    memoryHint: "Wird automatisch gespeichert und für alle lokalen Projekte an das Modell gesendet. Keine Geheimnisse eintragen.",
    limit: "Bitte den Text vor dem Speichern kürzen.",
    scheduleHint: "Ortszeit. Die App muss laufen.",
    needProject: "Zuerst ein Projekt öffnen oder speichern.",
    empty: "Keine geplanten Aufgaben",
    running: "Läuft",
    done: "Erledigt",
    paused: "Pausiert",
    enabled: "Aktiv",
    daily: "Täglich",
    everyMinutes: "Intervall (Min.)",
    at: "Einmal",
    afterMinutes: "In Min.",
    interval: "Alle {N} Min.",
    next: "Nächster Lauf",
    problem: "Zuletzt unvollständig",
    resume: "Fortsetzen",
    pause: "Pausieren",
    activate: "Speichern und aktivieren",
    project: "Projekt",
    prompt: "Aufgabenbeschreibung",
    remove: "Diese Aufgabe löschen?",
  },
  telegram: {
    token: "Bot Token",
    title: "Telegram-Fernsteuerung",
    off: "Deaktiviert",
    connecting: "Verbindung wird hergestellt",
    connected: "Verbunden",
    error: "Verbindung fehlgeschlagen. Token, Benutzer-ID, Proxy und Schlüsselbund prüfen.",
    connect: "Prüfen und aktivieren",
    test: "Token prüfen",
    disable: "Deaktivieren",
    hint: "Erstelle mit @BotFather einen eigenen Bot. Gib nur deine eigene numerische Benutzer-ID ein. Dieses Konto kann den lokalen Agent steuern, Tools ausführen und Arbeitsdateien lesen. Beim Deaktivieren wird das gespeicherte Token entfernt.",
    user: "Telegram-Benutzer-ID",
  },
  fields: {
    preceding_lines_threshold: {
      title: "Anzahl vorhergehender Kontexteinträge",
      description:
        "Legt fest, wie viele vorhergehende Texteinträge jede Aufgabe als Kontext enthält. Dies erhöht den Tokenverbrauch. Standardmäßig deaktiviert.",
    },
    following_lines_threshold: {
      title: "Anzahl nachfolgender Kontexteinträge",
      description:
        "Legt fest, wie viele nachfolgende Texteinträge jede Aufgabe als Kontext enthält. Dies erhöht den Tokenverbrauch. Standardmäßig deaktiviert.",
    },
    request_timeout: {
      title: "Anfrage-Timeout",
      description:
        "Maximale Antwortzeit in Sekunden. Ohne Antwort innerhalb dieser Frist gilt die Aufgabe als fehlgeschlagen.",
    },
    project_save_mode: {
      title: "Projekt-Speicherort",
      description:
        "Legt den Speicherort für Projektdateien beim Erstellen eines neuen Projekts fest",
      options: {
        manual: "Jedes Mal auswählen",
        fixed: "Fester Ordner",
        source: "Neben den Quelldateien",
      },
    },
    translation_save_mode: {
      title: "Speicherort exportierter Übersetzungen",
      description: "Legt fest, wo exportierte Übersetzungen gespeichert werden",
      options: {
        manual: "Jedes Mal auswählen",
        fixed: "Fester Ordner",
        project: "Neben der Projektdatei",
      },
    },
    output_folder_open_on_finish: {
      title: "Ausgabeordner nach dem Export öffnen",
      description:
        "Öffnet den Ausgabeordner automatisch nach erfolgreichem Export der Übersetzungen",
    },
    sound_enable: {
      title: "App-Soundeffekte",
      description:
        "Aktiviert oder stummschaltet Benachrichtigungstöne in der gesamten App. Standardmäßig aktiviert.",
    },
    prompt_enhancement_enable: {
      title: "Anweisungsverbesserung für Stapelübersetzung",
      description:
        "Simuliert eine Gedankenkette für bessere Befolgung und Qualität bei weniger Tokens. Standardmäßig aktiviert.",
    },
  },
  feedback: {
    preceding_lines_threshold_invalid:
      "Die Anzahl vorhergehender Kontexteinträge muss eine ganze Zahl von 0 bis 9999999 sein …",
    following_lines_threshold_invalid:
      "Die Anzahl nachfolgender Kontexteinträge muss eine ganze Zahl von 0 bis 9999999 sein …",
    request_timeout_invalid:
      "Das Anfrage-Timeout muss eine Zahl innerhalb des gültigen Bereichs sein …",
    pick_directory_failed:
      "Ordnerauswahl fehlgeschlagen. Bitte den festen Speicherordner erneut auswählen …",
  },
} satisfies LocaleMessageSchema<typeof zh_cn_function_settings_page>;
