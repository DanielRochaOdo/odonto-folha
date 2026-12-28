import assert from 'node:assert/strict';
import test from 'node:test';
import { conferirSalvamento } from '../src/app/consolidacao.ts';

const beneficio = { id: 'campo', origem: 'BENEFICIO' };
const recarregar = (...valores) => async () => ({
  abas: valores.map((valor, indice) => ({
    funcionarios: [{
      funcionario: { id: String(indice) },
      celulas: { campo: { situacao: valor === null ? 'pendente' : 'preenchido', valor } },
    }],
  })),
  percentuaisDesconto: { '0:campo': 3 },
});

test('aceita o benefício relido e detecta a permanência do valor anterior', async () => {
  await conferirSalvamento(recarregar(80.25), beneficio, ['0'], 80.25);
  await assert.rejects(conferirSalvamento(recarregar(100), beneficio, ['0'], 80.25), /não confirmou/);
});

test('confere o lote inteiro, inclusive zero, pendências e linhas ausentes', async () => {
  await conferirSalvamento(recarregar(0, 0), beneficio, ['0', '1'], 0);
  await assert.rejects(conferirSalvamento(recarregar(0, null), beneficio, ['0', '1', '2'], 0),
    /não confirmou o valor de 2/);
});

test('compara o percentual do desconto com a taxa gravada', async () => {
  const desconto = { ...beneficio, campoOrigemDesconto: 'origem' };
  await conferirSalvamento(recarregar(6), desconto, ['0'], 3);
  await assert.rejects(conferirSalvamento(recarregar(6), desconto, ['0'], 6), /não confirmou/);
});

test('distingue indisponibilidade da conferência após o servidor confirmar a gravação', async () => {
  for (const leitura of [async () => null, async () => { throw new Error('Indisponível'); }]) {
    await assert.rejects(conferirSalvamento(leitura, beneficio, ['0'], 15), /confirmou a gravação/);
  }
});
