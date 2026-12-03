import type { zh } from './zh'

export const pt = {
  setExcludedFolders: 'Pastas excluídas',
  setExcludedFoldersDesc:
    'Os arquivos nessas pastas ficam fora de recentes, pesquisa e restauração de sessão.',
  setExcludedFoldersAdd: 'Adicionar pasta…',
  setExcludedFoldersEmpty: 'Nenhuma pasta excluída',
  setClose: 'Fechar',
  setRetry: 'Tentar novamente',
  setGrpAppearance: 'Aparência',
  setGrpAiPanel: 'Painel de IA',
  setGrpFiles: 'Arquivos e salvamento',
  setGrpSystem: 'Sistema',
  setChannelBetaDesc:
    'As versões beta recebem os novos recursos primeiro e podem ser menos estáveis.',
  setMcpApplyFailed: 'Não foi possível aplicar as configurações do servidor MCP.',
  intgActionFailed:
    'Não foi possível concluir. Verifique se a pasta permite gravação e tente novamente.',
  intgLoadFailed: 'Não foi possível ler o status da integração.',

  bkLead:
    'Complementos pagos fazem backup da sua Bancada de trabalho no UniWork Cloud e adicionam espaço de armazenamento. Exportar e restaurar neste dispositivo é sempre gratuito.',
  bkPlanLabel: 'Plano de backup',
  bkPlanNone: 'Nenhum',
  bkQuotaLabel: 'Armazenamento na nuvem',
  bkQuotaLocal: 'Nenhum (somente este dispositivo)',
  bkLastLabel: 'Último backup na nuvem',
  bkSimulated: 'Usando uma compra simulada (versão de desenvolvimento).',
  bkSignInPrompt: 'Entre na sua conta UniWork para comprar complementos e fazer backup na nuvem.',
  bkSignIn: 'Entrar',
  bkFreeHeading: 'Gratuito neste dispositivo',
  bkExportHeading: 'Exportar',
  bkRestoreHeading: 'Restaurar',
  bkExportZip: 'Exportar backup (ZIP)',
  bkExportJson: 'Exportar backup (JSON)',
  bkImportZip: 'Restaurar de ZIP…',
  bkImportJson: 'Restaurar de JSON…',
  bkRestoreConfirm:
    'A restauração substitui os dados da Bancada de trabalho neste dispositivo pelo conteúdo do backup. Essa ação não pode ser desfeita.',
  bkRestoreChoose: 'Escolher arquivo de backup…',
  bkCloudHeading: 'UniWork Cloud',
  bkCloudBackup: 'Fazer backup na nuvem',
  bkCloudNeedsPlan: 'Requer um plano de backup',
  bkPlansHeading: 'Planos de backup',
  bkPacksHeading: 'Armazenamento extra',
  bkClearSimulated: 'Limpar compras simuladas (dev)',
  bkActive: 'Ativo',
  bkRetentionDays: 'mantido por {n} dias',
  bkManage: 'Gerenciar',
  bkBuy: 'Comprar complemento',
  bkSimulate: 'Simular',
  bkBuySignIn: 'Entre no UniWork para comprar complementos de nuvem.',
  bkBuyOpened:
    'A página de pagamento do complemento foi aberta. Após a compra, o complemento aparecerá neste dispositivo.',
  bkExportedJson: 'Backup com {n} itens exportado.',
  bkExportedZip: 'Backup salvo em {path}',
  bkExportFailed: 'Não foi possível exportar o backup.',
  bkRestored:
    '{n} itens restaurados. Recarregue o app se as abas abertas parecerem desatualizadas.',
  bkImportFailed: 'Não foi possível restaurar o backup.',
  bkInvalidFile: 'Esse arquivo não é um backup do UniWork.',
  bkUnreadableFile: 'Não foi possível ler esse arquivo.',
  bkCloudNeedsPlanMsg: 'É necessário um plano de backup para fazer backup no UniWork Cloud.',
  bkCloudSignIn: 'Entre para fazer backup na nuvem.',
  bkCloudSimulated: 'Backup na nuvem simulado (dev).',
  bkCloudPending:
    'O backup na nuvem ainda não está disponível. Seu plano está pronto e começará a fazer backup assim que estiver.',
  bkSimActivated: 'Compra simulada ativada.',
  bkSimPack: 'Pacote de armazenamento simulado adicionado.',
  bkSimCleared: 'Compras simuladas removidas.',

  uaiTitle: 'UniAI na web',
  uaiLead:
    'Um app de chat com IA independente. Entre com sua conta UniWork em qualquer navegador; o UniWork Office não é necessário.',
  uaiQrAlt: 'Código QR que abre o UniAI',
  uaiQrHint: 'Escaneie com o celular para abrir ou instalar o UniAI.',
  uaiOpen: 'Abrir e instalar o UniAI',
  uaiInstallHeading: 'Instalar no seu dispositivo',
  uaiStepScan:
    'Escaneie o código QR acima ou clique em “Abrir e instalar o UniAI” neste dispositivo.',
  uaiStepWinLabel: 'Windows, Chrome ou Edge:',
  uaiStepWin: 'o menu ⋮ ou o ícone de instalação na barra de endereço → “Instalar app”.',
  uaiStepMacLabel: 'macOS, Chrome ou Edge:',
  uaiStepMac: 'o ícone de instalação na barra de endereço ou Arquivo → “Instalar UniAI…”.',
  uaiStepSafariLabel: 'Safari (macOS / iOS):',
  uaiStepSafari: 'Compartilhar → “Adicionar ao Dock” / “Adicionar à Tela de Início”.',
  uaiStandaloneHeading: 'Funciona de forma independente',
  uaiStandalone1:
    'Os chats e o histórico ficam no navegador ou no app instalado; o uso de IA é contabilizado no seu plano UniWork.',
  uaiStandalone2:
    'Você não precisa do UniWork Office para conversar. O Office só é necessário quando um comando do chat deve abrir uma aba da Bancada de trabalho neste computador.',
} satisfies Record<keyof typeof zh, string>
