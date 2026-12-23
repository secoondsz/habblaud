import { describe, expect, it } from 'vitest';
import { findQuestion, plainText } from './painel';

describe('pergunta no fim da resposta', () => {
  it('pega a pergunta de sim ou não e ignora as anotações de bastidor', () => {
    const q = findQuestion('Os 5 vídeos ficaram prontos.\n\n**Posso mandar para o Gabriel?**\n\n---\n\nTask-observer: nenhuma observação nesta tarefa.');
    expect(q).toEqual({ text: 'Posso mandar para o Gabriel?', kind: 'simnao' });
  });

  it('com escolha ou mais de uma pergunta, só respondendo por escrito', () => {
    expect(findQuestion('Uso o vídeo 1 ou o vídeo 2?')?.kind).toBe('aberta');
    expect(findQuestion('Aprova os 5? E qual dos três caminhos você quer?')?.kind).toBe('aberta');
    expect(findQuestion('Qual é o orçamento por dia?')?.kind).toBe('aberta');
  });

  it('vale quando a pergunta está um pouco antes do fim', () => {
    expect(findQuestion('Aprova os 5?\n\n- vídeo 1\n- vídeo 2')?.text).toBe('Aprova os 5?');
  });

  it('sem pergunta no fim, nada para decidir', () => {
    expect(findQuestion('Pronto, publiquei.')).toBeUndefined();
    expect(findQuestion('Por que caiu? Porque a verba acabou.\n\nAjustei a verba.\n\nO resto está igual.\n\nVolto amanhã.')).toBeUndefined();
    expect(findQuestion('Veja https://loja.com/p?id=1 quando puder.')).toBeUndefined();
  });

  it('pergunta de cortesia não é decisão', () => {
    expect(findQuestion('Tudo certo por aqui.\n\nQuer que eu faça alguma coisa?')).toBeUndefined();
    expect(findQuestion('Oi! O que você precisa agora?')).toBeUndefined();
  });

  it('numa lista, ficam só as linhas que perguntam', () => {
    expect(findQuestion('Preciso de duas respostas:\n- Loja: vai na loja 1?\n- Preço: R$ 50,00?\n- Já conferi o estoque.')?.text).toBe('Preciso de duas respostas:\nLoja: vai na loja 1?\nPreço: R$ 50,00?');
  });

  it('não confunde a nota do observador com pergunta', () => {
    expect(findQuestion('Feito.\n\n---\nNesta tarefa não houve observação.')).toBeUndefined();
  });
});

describe('texto simples', () => {
  it('tira markdown', () => {
    expect(plainText('- **Oi** [link](http://x) `cód`')).toBe('Oi link cód');
    expect(plainText('usa trafego_google e 2 * 3')).toBe('usa trafego_google e 2 * 3');
  });
});
