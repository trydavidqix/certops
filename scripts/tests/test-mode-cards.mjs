import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { installDomShim } from '../lib/dom-shim.mjs';

// Exercise the real app's mode cards and action handlers without reading or
// persisting learner data. Keep the question content and storage synthetic.
const dom = installDomShim();
const { state } = await import('../../src/state.js');
const { CONTENT_REGISTRY } = await import('../../src/data/registry.generated.js');
const { getCertById } = await import('../../src/data/loader.js');
const original = new Map();
function installBank(certId, difficulties) {
  original.set(certId, CONTENT_REGISTRY[certId]);
  const domain = getCertById(certId).domains[0];
  const questions = difficulties.map((difficulty, i) => ({
    id: `${certId}-synthetic-${i}`, certId, difficulty, domainId: domain.id,
    domainName: domain.name, title: `Fixture ${i}`, scenario: 'Synthetic scenario',
    question: 'Choose A', type: 'single',
    options: [{ id: 'A', text: `Fixture answer ${i}` }, { id: 'B', text: 'Other' }],
    correctAnswers: ['A'], explanation: 'Synthetic explanation'
  }));
  CONTENT_REGISTRY[certId] = { questions: [{ path: 'fixture', load: async () => ({ default: questions }) }], flashcards: [] };
}
installBank('aws-saa', Array.from({ length: 70 }, (_, i) => ['easy', 'medium', 'hard'][i % 3]));
installBank('aws-clf', ['easy', 'medium', 'medium', 'medium', 'medium']);
await import('../../src/app.js');

const settle = () => new Promise(resolve => setImmediate(resolve));
const modes = ['exam', 'practice', 'quick'];
// Independent expected lengths/times for the fixture banks and known exam
// durations (SAA 130 min, CLF 90 min). Do not compute these from the code under test.
const cases = [
  { certId: 'aws-saa', difficulty: 'mixed', expected: [[65, 130], [20, 0], [10, 10]] },
  { certId: 'aws-saa', difficulty: 'adaptive', expected: [[15, 30], [15, 0], [15, 15]] },
  { certId: 'aws-clf', difficulty: 'adaptive', expected: [[5, 7], [5, 0], [5, 5]] },
  { certId: 'aws-clf', difficulty: 'medium', expected: [[4, 6], [4, 0], [4, 4]] },
  { certId: 'aws-clf', difficulty: 'easy', expected: [[1, 5], [1, 0], [1, 2]] },
  { certId: 'aws-clf', difficulty: 'hard', expected: [[5, 7], [5, 0], [5, 5]] }
];

for (const { certId, difficulty, expected } of cases) {
  for (const [i, mode] of modes.entries()) test(`${certId} ${difficulty} ${mode}: card agrees with started session`, async () => {
    dom.click('go-home');
    dom.click('open-cert', { certId });
    await settle();
    dom.click('set-quiz-difficulty', { difficulty });
    const theme = mode === 'exam' ? 'dark' : 'light';
    if (state.theme !== theme) dom.click('toggle-theme');
    assert.equal(document.documentElement.attrs['data-theme'], theme);
    assert.equal(state.view, 'cert');
    if (difficulty === 'hard') assert.match(dom.html(), /session will fall back to the full pool/);
    const card = dom.html().match(new RegExp(`data-action="start-quiz" data-mode="${mode}"[^>]*>([\\s\\S]*?)</button>`));
    assert.ok(card, 'mode card exists');
    const meta = card[1].match(/class="mode-meta">([^<]+)</);
    assert.ok(meta, 'mode card displays session length');
    const [count, minutes] = expected[i];
    const duration = mode === 'exam' ? `${minutes} min timer` : mode === 'quick' ? `${minutes} min` : 'untimed';
    const expectedMeta = `${count} questions · ${duration}`;
    dom.click('start-quiz', { mode });
    await settle();
    assert.equal(state.view, 'quiz');
    assert.equal(state.quiz.plannedCount, count, 'actual question count');
    assert.equal(state.quiz.timeRemainingSeconds, minutes * 60, 'actual initial timer');
    assert.match(dom.html(), new RegExp(`Question 1 of ${count}<`));
    assert.equal(meta[1], expectedMeta, 'advertised mode metadata must match the session');
  });
}

after(() => {
  dom.click('go-home');
  dom.cleanup();
  for (const [id, entry] of original) CONTENT_REGISTRY[id] = entry;
});
