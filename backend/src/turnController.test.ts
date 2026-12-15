import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePortugueseCommand, TurnController } from './turnController.js';

test('parsePortugueseCommand routes directed commands accurately', () => {
  assert.deepEqual(parsePortugueseCommand('Estratégico, analise essa proposta.'), {
    kind: 'address_single',
    target: 'estrategista',
  });
  assert.deepEqual(parsePortugueseCommand('Técnico, critique a ideia do Estratégico.'), {
    kind: 'address_single',
    target: 'tecnico',
  });
  assert.deepEqual(parsePortugueseCommand('Arquiteto, critique a ideia do Estratégico.'), {
    kind: 'address_single',
    target: 'tecnico',
  });
  assert.equal(parsePortugueseCommand('Vocês dois, apresentem soluções diferentes.').kind, 'address_both');
  assert.equal(parsePortugueseCommand('Debatam essa questão.').kind, 'start_debate');
  assert.equal(parsePortugueseCommand('Salvem essa informação na memória.').kind, 'save_memory');
  assert.equal(parsePortugueseCommand('Encerrem a reunião e gerem a ata.').kind, 'end_meeting');
});

test('TurnController caps automatic debates to 2 rounds (4 turns max) by default', () => {
  const tc = new TurnController(2);
  const q = tc.resolveSpeakerQueue(parsePortugueseCommand('Debatam essa questão.'));
  assert.deepEqual(q, ['estrategista', 'tecnico', 'estrategista', 'tecnico']);
});

test('TurnController respects solo mode and muted participants', () => {
  const tc = new TurnController(2);
  tc.mode = 'solo_tecnico';
  assert.deepEqual(tc.resolveSpeakerQueue(parsePortugueseCommand('Vocês dois, opinem')), ['tecnico']);

  tc.mode = 'three_way';
  tc.muted.estrategista = true;
  assert.deepEqual(tc.resolveSpeakerQueue(parsePortugueseCommand('Estratégico, analise isso')), []);
  assert.deepEqual(tc.resolveSpeakerQueue(parsePortugueseCommand('Vocês dois, opinem')), ['tecnico']);
});

test('TurnController interrupt immediately aborts active AI signal', () => {
  const tc = new TurnController(2);
  const signal = tc.beginTurn('estrategista');
  assert.equal(tc.activeSpeaker, 'estrategista');
  assert.equal(signal.aborted, false);
  const interrupted = tc.interrupt();
  assert.equal(interrupted, true);
  assert.equal(signal.aborted, true);
  assert.equal(tc.activeSpeaker, 'none');
});
