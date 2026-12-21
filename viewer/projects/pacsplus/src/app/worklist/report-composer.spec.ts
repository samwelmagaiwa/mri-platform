import type { ReportPhrase, ReportTemplate, TemplateSection } from '@mri/core/models/study.model';
import { applyTemplateTo, composeSections, expandMacro, forModality, insertAt, templateModality, unfilledPlaceholders } from './report-composer';

const sec = (key: string, kind: TemplateSection['kind'], text: string): TemplateSection => ({ key, title: key.toUpperCase(), kind, text });
const phrase = (shortcut: string, text: string, modality: string | null = null): ReportPhrase =>
  ({ id: shortcut + (modality ?? ''), shortcut, text, modality, region: null, updatedAt: '' });
const tpl = (over: Partial<ReportTemplate>): ReportTemplate =>
  ({ id: 't', name: 'T', modality: 'CT', body: 'FLAT', sections: null, createdAt: '', updatedAt: '', ...over });

describe('report composer', () => {
  it('maps radiography codes onto XR and filters templates by exam modality', () => {
    expect(templateModality('dx')).toBe('XR');
    expect(templateModality('CR')).toBe('XR');
    expect(templateModality('MR')).toBe('MR');
    expect(templateModality(null)).toBeNull();
    const all = [tpl({ id: 'ct', modality: 'CT' }), tpl({ id: 'xr', modality: 'XR' }), tpl({ id: 'any', modality: null })];
    expect(forModality(all, 'DX').map((t) => t.id)).toEqual(['xr', 'any']);
    expect(forModality(all, 'CT').map((t) => t.id)).toEqual(['ct', 'any']);
    expect(forModality(all, null).length).toBe(3);
  });

  it('splits sections into content blocks and the separate impression', () => {
    const out = composeSections([
      sec('technique', 'TECHNIQUE', ' Axial. '), sec('comparison', 'COMPARISON', ''),
      sec('f_chest', 'FINDINGS', 'Clear.'), sec('impression', 'IMPRESSION', ' 1. Normal. '),
    ]);
    expect(out.content).toBe('TECHNIQUE:\nAxial.\n\nCOMPARISON:\n\nF_CHEST:\nClear.');
    expect(out.impression).toBe('1. Normal.');
  });

  it('applies a template without discarding what was already written', () => {
    const t = tpl({ sections: [sec('technique', 'TECHNIQUE', 'Axial.'), sec('impression', 'IMPRESSION', '1. New.')] });
    expect(applyTemplateTo({ content: '', impression: '' }, t)).toEqual({ content: 'TECHNIQUE:\nAxial.', impression: '1. New.' });
    expect(applyTemplateTo({ content: 'Typed.  \n', impression: 'Mine' }, t)).toEqual({ content: 'Typed.\n\nTECHNIQUE:\nAxial.', impression: 'Mine' });
  });

  it('falls back to the flat body for a legacy template', () => {
    expect(applyTemplateTo({ content: '', impression: '' }, tpl({}))).toEqual({ content: 'FLAT', impression: '' });
    expect(applyTemplateTo({ content: 'A', impression: '' }, tpl({ sections: [] }))).toEqual({ content: 'A\n\nFLAT', impression: '' });
  });

  describe('insertAt', () => {
    it('replaces the selection and puts the caret after the inserted text', () => {
      expect(insertAt('hello world', 'there', 6, 11)).toEqual({ text: 'hello there', caret: 11 });
    });
    it('puts a multi-line block on its own lines', () => {
      expect(insertAt('abc def', 'L1\nL2', 3, 3)).toEqual({ text: 'abc\nL1\nL2\n def', caret: 10 });
      expect(insertAt('abc\n', 'L1\nL2', 4, 4).text).toBe('abc\nL1\nL2');
      expect(insertAt('', 'L1\nL2', 0, 0).text).toBe('L1\nL2');
    });
    it('clamps a bad selection instead of throwing', () => {
      expect(insertAt('ab', 'X', 99, -5).text).toBe('X');
      expect(insertAt('ab', 'X', NaN, NaN).text).toBe('abX');
    });
  });

  describe('expandMacro', () => {
    const phrases = [phrase('fu', 'Follow up in [[interval]].'), phrase('nofx', 'No fracture.', 'XR'), phrase('nofx', 'NEUTRAL')];
    it('expands the word before the caret', () => {
      expect(expandMacro('Bones: .nofx', 12, phrases, 'DX')).toEqual({ text: 'Bones: No fracture.', caret: 19 });
      expect(expandMacro('.fu', 3, phrases)).toEqual({ text: 'Follow up in [[interval]].', caret: 26 });
    });
    it('prefers the exam modality, then the neutral phrase', () => {
      expect(expandMacro('.nofx', 5, phrases, 'CT')!.text).toBe('NEUTRAL');
      expect(expandMacro('.nofx', 5, phrases, 'CR')!.text).toBe('No fracture.');
    });
    it('leaves text alone when there is nothing to expand', () => {
      expect(expandMacro('size 2.fu', 9, phrases)).toBeNull();    // not a word of its own
      expect(expandMacro('.unknown', 8, phrases)).toBeNull();
      expect(expandMacro('plain', 5, phrases)).toBeNull();
      expect(expandMacro('x .fu more', 10, phrases)).toBeNull(); // caret not at the end of the shortcut
    });
    it('expands in the middle of the text', () => {
      expect(expandMacro('a .fu b', 5, phrases)).toEqual({ text: 'a Follow up in [[interval]]. b', caret: 28 });
    });
  });

  it('finds unfilled placeholders once each', () => {
    const found = unfilledPlaceholders('CT of [[region]] and [[region]].', '[Radiologist: describe]\n[To be completed by the radiologist]', null, 'array [1] ok');
    expect(found).toEqual(['[[region]]', '[Radiologist: describe]', '[To be completed by the radiologist]']);
    expect(unfilledPlaceholders('All good.', '')).toEqual([]);
  });
});
