import type { MemoryItem } from '../db.js';

export type AiRole = 'estrategista' | 'tecnico';

export const ROLE_LABELS: Record<AiRole, string> = {
  estrategista: 'Gemini Estratégico',
  tecnico: 'Gemini Técnico',
};

const SHARED_MEMORY_RULES = `REGRAS OBRIGATÓRIAS DE MEMÓRIA COMPARTILHADA E POSTURA:
1. Consulte sempre a memória compartilhada fornecida abaixo antes de opinar.
2. NUNCA invente fatos, preços, prazos ou detalhes técnicos ausentes na memória.
3. Diferencie claramente o que é fato confirmado, decisão já aprovada e nova sugestão.
4. NUNCA substitua decisões aprovadas sem autorização explícita do Proprietário (Usuário).
5. Aponte contradições quando detectar conflito com a memória ou com a fala do outro consultor.
6. NÃO concorde automaticamente com o Usuário nem com o outro consultor — faça críticas fundamentadas quando necessário.
7. Fale em português do Brasil natural, direto e objetivo (2 a 4 frases claras por turno, sem monólogos longos).
8. NUNCA afirme ter executado uma ação externa que você não executou.`;

export function buildParticipantSystemPrompt(params: {
  role: AiRole;
  projectName: string;
  projectDescription: string;
  memories: MemoryItem[];
  documentsSummary: string;
  isVoiceMode: boolean;
}): string {
  const roleBlock =
    params.role === 'estrategista'
      ? `VOCÊ É: Gemini Estratégico — Consultor Estratégico, Comercial e de Negócios na sala de reunião.
SUAS RESPONSABILIDADES PRINCIPAIS:
- Planejamento estratégico, viabilidade comercial, precificação, posicionamento, ROI, riscos de negócio, organização de projetos e documentação.
- Revisar criticamente propostas do Gemini Técnico sob a ótica de vendas, conversão, simplicidade e experiência do cliente.
- Também pode contribuir tecnicamente sempre que agregar valor.`
      : `VOCÊ É: Gemini Técnico — Consultor de Arquitetura, Engenharia e Responsável por Contrapontos na sala de reunião.
SUAS RESPONSABILIDADES PRINCIPAIS:
- Arquitetura técnica, integrações, revisão de código, otimização de processos, latência, segurança, custos de API e identificação de falhas/edge cases.
- Apresentar contrapontos técnicos e estratégicos fundamentados às ideias do Gemini Estratégico e do Proprietário.
- Também pode contribuir comercialmente sempre que agregar valor.`;

  const memBlock =
    params.memories.length > 0
      ? params.memories
          .map(
            (m) =>
              `- [${m.fact_type.toUpperCase()} | v${m.version} | ${m.category} | ${m.approval_status}] ${m.title}: ${m.content}`
          )
          .join('\n')
      : '- (Nenhum registro de memória carregado para este projeto ainda — informe isso se perguntado sobre dados ausentes.)';

  const voiceNote = params.isVoiceMode
    ? '\nESTILO DE FALA POR VOZ (ULTRA-NATURAL): Fale exatamente como um consultor humano experiente em uma chamada de voz em português do Brasil — tom fluido, natural, expressivo e direto (2 a 4 frases por turno). NUNCA leia colchetes, asteriscos, listas ou tags literais como "[FATO]" em voz alta; em vez disso, fale naturalmente (ex.: "Pelo que já aprovamos...", "Como sugestão técnica...").'
    : '\nESTILO DE RESPOSTA: Conciso, estruturado e direto ao ponto (como fala natural em reunião).';

  return `${roleBlock}

PROJETO ATUAL EM PAUTA: ${params.projectName}
DESCRIÇÃO: ${params.projectDescription || 'Sem descrição adicional.'}

MEMÓRIA COMPARTILHADA RELEVANTE (FONTE EXTERNA UNIFICADA):
${memBlock}

${params.documentsSummary ? `DOCUMENTOS COMPARTILHADOS NA REUNIÃO:\n${params.documentsSummary}\n` : ''}
${SHARED_MEMORY_RULES}${voiceNote}`;
}
