import { describe, expect, it } from 'vitest';
import { buscarIssue, descobrirCampos, type JiraGet } from '../electron/services/resumosJira';

const campos = { 'Assunto Original': 'customfield_10100', Produto: 'customfield_10200', Sprint: 'customfield_10300' };
const issueJira = {
  key: 'DDVENDAS-64527',
  fields: {
    summary: '#Rotina 316 - Erro ao salvar pedido',
    issuetype: { name: 'Manutenção' }, status: { name: 'Fechado' }, resolution: { name: 'Concluído' },
    resolutiondate: '2026-11-20T10:00:00.000-0300', created: '2026-11-01T09:00:00.000-0300', updated: '2026-11-21T09:00:00.000-0300',
    components: [{ name: '316' }, { name: 'Vendas' }], labels: ['legislacao'], fixVersions: [{ name: '29.1.0' }],
    assignee: { displayName: 'Maria Dev' },
    subtasks: [{ key: 'DDVENDAS-64528', fields: { summary: 'Testar', issuetype: { name: 'Sub-tarefa' }, status: { name: 'Fechado' } } }],
    issuelinks: [{ type: { name: 'Relates' }, outwardIssue: { key: 'DDVENDAS-1' } }, { type: { name: 'Blocks' }, inwardIssue: { key: 'DDVENDAS-2' } }],
    description: 'Ao salvar o pedido ocorre erro.',
    comment: { comments: [{ author: { displayName: 'Dev Um' }, body: 'Ajustei a validação.', created: '2026-11-10' }, { author: { name: 'engenharia vd' }, body: 'build' }] },
    attachment: [{ filename: 'print.png' }],
    customfield_10100: 'Cliente reclamou do erro', customfield_10200: { value: 'Vendas' },
    customfield_10300: ['com.atlassian.greenhopper.service.sprint.Sprint@1a2b[id=1,rapidViewId=2,state=CLOSED,name=Sprint 9,startDate=x]', 'com.atlassian.greenhopper.service.sprint.Sprint@3c4d[id=2,rapidViewId=2,state=ACTIVE,name=Sprint 10,startDate=y]']
  }
};

describe('descobrirCampos', () => {
  it('mapeia os campos personalizados pelo nome, sem diferenciar maiúsculas, e ignora o que não existe', async () => {
    const get: JiraGet = async path => {
      expect(path).toBe('/rest/api/2/field');
      return [{ id: 'customfield_10100', name: 'assunto original' }, { id: 'customfield_10300', name: 'Sprint' }, { id: 'summary', name: 'Summary' }];
    };
    expect(await descobrirCampos(get)).toEqual({ 'Assunto Original': 'customfield_10100', Sprint: 'customfield_10300' });
  });
});

describe('buscarIssue', () => {
  it('extrai os dados da issue e usa só caminhos de leitura em /rest/api/2/', async () => {
    let pedido = '';
    const get: JiraGet = async path => { pedido = path; return issueJira; };
    const issue = await buscarIssue(get, 'DDVENDAS-64527', campos);
    expect(pedido.startsWith('/rest/api/2/issue/DDVENDAS-64527?fields=')).toBe(true);
    expect(pedido).toContain('customfield_10100');
    expect(issue).toMatchObject({
      key: 'DDVENDAS-64527', summary: '#Rotina 316 - Erro ao salvar pedido', issuetype: 'Manutenção', status: 'Fechado', resolution: 'Concluído',
      resolved: '2026-11-20T10:00:00.000-0300', updated: '2026-11-21T09:00:00.000-0300', componentes: ['316', 'Vendas'], labels: ['legislacao'],
      fixVersions: ['29.1.0'], sprint: 'Sprint 10', assignee: 'Maria Dev', descricao: 'Ao salvar o pedido ocorre erro.', anexos: ['print.png']
    });
    expect(issue.subtarefas).toEqual([{ key: 'DDVENDAS-64528', summary: 'Testar', tipo: 'Sub-tarefa', status: 'Fechado' }]);
    expect(issue.links).toEqual([{ tipo: 'Relates', key: 'DDVENDAS-1' }, { tipo: 'Blocks', key: 'DDVENDAS-2' }]);
    expect(issue.comentarios).toEqual([{ autor: 'Dev Um', texto: 'Ajustei a validação.', data: '2026-11-10' }, { autor: 'engenharia vd', texto: 'build' }]);
    expect(issue.personalizados).toEqual({ 'Assunto Original': 'Cliente reclamou do erro', Produto: 'Vendas' });
  });
  it('issue sem descrição, componentes, comentários, sprint nem campos extras não quebra', async () => {
    const get: JiraGet = async () => ({ key: 'DDVENDAS-9', fields: { summary: 'Vazia', issuetype: { name: 'Story' }, status: { name: 'Aberto' }, created: '2026-11-01', updated: '2026-11-02', description: null, comment: { comments: [] } } });
    const issue = await buscarIssue(get, 'DDVENDAS-9', campos);
    expect(issue).toMatchObject({ componentes: [], labels: [], fixVersions: [], sprint: null, assignee: null, resolved: null, resolution: null, descricao: '', comentarios: [], subtarefas: [], links: [], anexos: [], personalizados: {} });
  });
  it('erro do Jira propaga com mensagem curta, sem corpo da resposta', async () => {
    const get: JiraGet = async () => { throw new Error('Jira respondeu HTTP 404'); };
    await expect(buscarIssue(get, 'DDVENDAS-1', campos)).rejects.toThrow('HTTP 404');
  });
});
