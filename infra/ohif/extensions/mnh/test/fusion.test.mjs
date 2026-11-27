// Tests for the fusion controls' logic. Run: node --test infra/ohif/extensions/mnh/test/fusion.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOpacityLevel, fusionLayer, opacityLevel, opacityShape, opacityToSlider, sliderToOpacity } from '../src/fusion/fusionRules.js';

const ct = { displaySetInstanceUID: 'ct', Modality: 'CT' };
const pt = { displaySetInstanceUID: 'pt', Modality: 'PT' };

test('the fused layer is PET when present, else the last image layer', () => {
  assert.equal(fusionLayer([ct, pt]).displaySetInstanceUID, 'pt');
  assert.equal(fusionLayer([pt, ct]).displaySetInstanceUID, 'pt');
  const ct2 = { displaySetInstanceUID: 'ct2', Modality: 'CT' };
  assert.equal(fusionLayer([ct, ct2]).displaySetInstanceUID, 'ct2');
});

test('a single layer, or a layer plus overlays, is not a fusion', () => {
  assert.equal(fusionLayer([ct]), null);
  assert.equal(fusionLayer([ct, { Modality: 'SEG' }]), null);
  assert.equal(fusionLayer([ct, { Modality: 'CT', isOverlayDisplaySet: true }]), null);
  assert.equal(fusionLayer([]), null);
  assert.equal(fusionLayer(undefined), null);
});

const ramp = [
  { value: 0, opacity: 0 },
  { value: 0.1, opacity: 0.8 },
  { value: 1, opacity: 0.9 },
];

test('opacity level: a number, or the highest point of a ramp', () => {
  assert.equal(opacityLevel(0.5), 0.5);
  assert.equal(opacityLevel(ramp), 0.9);
  assert.equal(opacityLevel(undefined), 1);
  assert.equal(opacityLevel(3), 1);
});

test('the slider scales a ramp without losing its shape, even through zero', () => {
  const shape = opacityShape(ramp);
  const half = applyOpacityLevel(shape, 0.45);
  assert.deepEqual(half.map(p => p.value), [0, 0.1, 1]);
  assert.equal(half[0].opacity, 0, 'no uptake stays see-through');
  assert.ok(Math.abs(half[1].opacity - 0.4) < 1e-9);
  assert.ok(Math.abs(half[2].opacity - 0.45) < 1e-9);
  applyOpacityLevel(shape, 0);
  const back = applyOpacityLevel(shape, 0.9);
  assert.ok(Math.abs(back[1].opacity - 0.8) < 1e-9, 'shape kept after going to zero');
});

test('a plain opacity stays plain', () => {
  assert.equal(opacityShape(0.5), null);
  assert.equal(applyOpacityLevel(null, 0.3), 0.3);
  assert.equal(applyOpacityLevel(null, 2), 1);
});

test('the slider curve follows the rendering path and round-trips', () => {
  assert.equal(sliderToOpacity(0.4, 1), 0.4);
  assert.ok(Math.abs(sliderToOpacity(0.4, 1 / 5) - Math.pow(0.4, 0.2)) < 1e-12);
  for (const gamma of [1, 1 / 5]) {
    assert.ok(Math.abs(opacityToSlider(sliderToOpacity(0.37, gamma), gamma) - 0.37) < 1e-9);
  }
  assert.equal(sliderToOpacity(2, 1 / 5), 1);
  assert.equal(sliderToOpacity(-1, 1 / 5), 0);
});
