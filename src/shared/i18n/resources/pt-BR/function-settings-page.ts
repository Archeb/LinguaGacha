import { zh_cn_function_settings_page } from "../zh-CN/function-settings-page";
import type { LocaleMessageSchema } from "../../types";

export const pt_br_function_settings_page = {
  title: "Configurações de funções",
  agent: {
    memory: "Memória",
    schedules: "Tarefas agendadas",
    refresh: "Atualizar",
    memoryHint: "Salva automaticamente e compartilhada entre projetos locais. É enviada ao modelo. Não inclua segredos.",
    limit: "Reduza o texto antes de salvar.",
    scheduleHint: "Horário local. Mantenha o aplicativo aberto.",
    needProject: "Abra ou salve um projeto para criar tarefas.",
    empty: "Nenhuma tarefa agendada",
    running: "Em execução",
    done: "Concluída",
    paused: "Pausada",
    enabled: "Ativa",
    daily: "Diária",
    everyMinutes: "Intervalo (min)",
    at: "Uma vez",
    afterMinutes: "Após (min)",
    interval: "A cada {N} min",
    next: "Próxima execução",
    problem: "Última execução incompleta",
    resume: "Retomar",
    pause: "Pausar",
    activate: "Salvar e ativar",
    project: "Projeto",
    prompt: "Instruções",
    remove: "Excluir esta tarefa agendada?",
  },
  telegram: {
    token: "Bot Token",
    title: "Controle pelo Telegram",
    off: "Desativado",
    connecting: "Conectando",
    connected: "Conectado",
    error: "Falha na conexão. Confira o token, o ID do usuário, o proxy e o chaveiro do sistema.",
    connect: "Verificar e ativar",
    test: "Testar token",
    disable: "Desativar",
    hint: "Crie um bot exclusivo com @BotFather. Informe apenas seu ID numérico. Essa conta pode controlar o Agent local, executar ferramentas e ler arquivos de trabalho. Desativar remove o token salvo.",
    user: "ID do usuário do Telegram",
  },
  fields: {
    preceding_lines_threshold: {
      title: "Entradas de contexto anterior",
      description:
        "Define o número de entradas de texto anteriores incluídas como contexto em cada tarefa. Isso aumenta o consumo de tokens. Desativado por padrão.",
    },
    following_lines_threshold: {
      title: "Entradas de contexto posterior",
      description:
        "Define o número de entradas de texto posteriores incluídas como contexto em cada tarefa. Isso aumenta o consumo de tokens. Desativado por padrão.",
    },
    request_timeout: {
      title: "Tempo limite de requisição",
      description:
        "Tempo máximo de espera por uma resposta do modelo, em segundos. A tarefa falha se nenhuma resposta for recebida a tempo.",
    },
    project_save_mode: {
      title: "Local de salvamento do projeto",
      description: "Define o local de salvamento dos arquivos de projeto ao criar um novo projeto",
      options: {
        manual: "Escolher a cada vez",
        fixed: "Pasta fixa",
        source: "Junto aos arquivos de origem",
      },
    },
    translation_save_mode: {
      title: "Local de exportação das traduções",
      description: "Defina onde as traduções exportadas serão salvas",
      options: {
        manual: "Escolher a cada vez",
        fixed: "Pasta fixa",
        project: "Junto ao arquivo de projeto",
      },
    },
    output_folder_open_on_finish: {
      title: "Abrir a pasta de saída após a exportação",
      description: "Abrir automaticamente a pasta de saída após exportar as traduções com sucesso",
    },
    sound_enable: {
      title: "Efeitos sonoros do aplicativo",
      description:
        "Ativa ou silencia os sons de notificação em todo o aplicativo. Ativado por padrão.",
    },
    prompt_enhancement_enable: {
      title: "Aprimoramento de instruções de tradução em lote",
      description:
        "Simula cadeia de raciocínio para seguir melhor instruções, poupar tokens e elevar a qualidade. Ativado por padrão.",
    },
  },
  feedback: {
    preceding_lines_threshold_invalid:
      "A contagem de entradas de contexto anterior deve ser um número inteiro de 0 a 9999999 …",
    following_lines_threshold_invalid:
      "A contagem de entradas de contexto posterior deve ser um número inteiro de 0 a 9999999 …",
    request_timeout_invalid:
      "O tempo limite de requisição deve ser um número dentro do intervalo válido …",
    pick_directory_failed:
      "Falha na seleção da pasta. Escolha novamente a pasta fixa de salvamento …",
  },
} satisfies LocaleMessageSchema<typeof zh_cn_function_settings_page>;
