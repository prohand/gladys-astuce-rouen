import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeConfig, DEFAULT_CONFIG, splitList } from '../src/config.js';

test('normalizeConfig returns the defaults, lists split, when called with no argument', () => {
  assert.deepEqual(normalizeConfig(), { ...DEFAULT_CONFIG, stops: [], lines: [] });
});

test('splitList accepts semicolons, commas and line breaks', () => {
  assert.deepEqual(splitList('Théâtre des Arts; Boulingrin,\nSaint-Sever ;; '), [
    'Théâtre des Arts',
    'Boulingrin',
    'Saint-Sever',
  ]);
  assert.deepEqual(splitList(undefined), []);
});

test('normalizeConfig keeps user values over the defaults', () => {
  const config = normalizeConfig({ stops: 'Boulingrin', lines: 'Métro; T1', delay_threshold: 3 });
  assert.deepEqual(config.stops, ['Boulingrin']);
  assert.deepEqual(config.lines, ['Métro', 'T1']);
  assert.equal(config.delay_threshold, 3);
});

test('normalizeConfig coerces numeric strings coming from a form', () => {
  const config = normalizeConfig({ refresh_interval: '120', delay_threshold: '10' });
  assert.equal(config.refresh_interval, 120);
  assert.equal(config.delay_threshold, 10);
});

test('normalizeConfig falls back to the default for a missing or invalid number', () => {
  assert.equal(normalizeConfig({ refresh_interval: '' }).refresh_interval, 60);
  assert.equal(normalizeConfig({ refresh_interval: 'abc' }).refresh_interval, 60);
  assert.equal(normalizeConfig({ delay_threshold: null }).delay_threshold, 5);
});

test('normalizeConfig clamps the numbers to their bounds', () => {
  // Faster than 30 s would hammer the open data servers.
  assert.equal(normalizeConfig({ refresh_interval: 5 }).refresh_interval, 30);
  assert.equal(normalizeConfig({ refresh_interval: 99999 }).refresh_interval, 600);
  assert.equal(normalizeConfig({ delay_threshold: 0 }).delay_threshold, 1);
});
