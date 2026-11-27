// Tests for when the MNH cine player opens by itself. Run: node --test infra/ohif/extensions/mnh/test/cine.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clampFps, isCineSeries } from '../src/cine/cineRules.js';

test('cine modalities open with the player', () => {
  for (const Modality of ['US', 'XA', 'XRF', 'IVUS', 'us']) {
    assert.ok(isCineSeries({ Modality }), Modality);
  }
});

test('multi-frame clips open with it, stacks of slices and single images do not', () => {
  assert.ok(isCineSeries({ Modality: 'RF', numImageFrames: 120, FrameRate: 33 }));
  assert.ok(isCineSeries({ Modality: 'MR', numImageFrames: 40, instance: { CineRate: 25 } }));
  assert.ok(!isCineSeries({ Modality: 'CT', numImageFrames: 300 }), 'enhanced CT: slices, no frame time');
  assert.ok(!isCineSeries({ Modality: 'CT', numImageFrames: 1, FrameRate: 33 }));
  assert.ok(!isCineSeries({ Modality: 'CT' }));
  assert.ok(!isCineSeries(null));
});

test('frame rate stays within 1–60', () => {
  assert.equal(clampFps(0), 1);
  assert.equal(clampFps(24.4), 24);
  assert.equal(clampFps(90), 60);
  assert.equal(clampFps('12'), 12);
  assert.equal(clampFps(undefined), 24);
});
