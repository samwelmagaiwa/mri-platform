import { DicomJson, withNumericValues } from './dicom-json';

describe('withNumericValues', () => {
  it('turns DS and IS strings into numbers, as Orthanc sends them', () => {
    const out = withNumericValues({
      '00281052': { vr: 'DS', Value: ['-1024'] },
      '00281053': { vr: 'DS', Value: ['1'] },
      '00280030': { vr: 'DS', Value: ['0.703125', '0.703125'] },
      '00200013': { vr: 'IS', Value: ['12'] },
    } as DicomJson);
    expect(out['00281052']?.Value).toEqual([-1024]);
    expect(out['00280030']?.Value).toEqual([0.703125, 0.703125]);
    expect(out['00200013']?.Value).toEqual([12]);
  });

  it('keeps numbers, text and malformed or empty decimals as they are', () => {
    const out = withNumericValues({
      '00281050': { vr: 'DS', Value: [-700, 'abc', '', '  ', 'NaN', 'Infinity'] },
      '00080060': { vr: 'CS', Value: ['1234'] },
      '00200010': { vr: 'SH', Value: ['7'] },
    } as DicomJson);
    expect(out['00281050']?.Value).toEqual([-700, 'abc', '', '  ', 'NaN', 'Infinity']);
    expect(out['00080060']?.Value).toEqual(['1234']);
    expect(out['00200010']?.Value).toEqual(['7']);
  });

  it('converts inside sequences and does not change its input', () => {
    const input = { '00209222': { vr: 'SQ', Value: [{ '00200032': { vr: 'DS', Value: ['1.5', '-2'] } }] } } as unknown as DicomJson;
    const out = withNumericValues(input);
    expect(((out['00209222']?.Value?.[0]) as DicomJson)['00200032']?.Value).toEqual([1.5, -2]);
    expect(((input['00209222']?.Value?.[0]) as DicomJson)['00200032']?.Value).toEqual(['1.5', '-2']);
  });

  it('copes with elements that have no value', () => {
    const out = withNumericValues({ '00281052': { vr: 'DS' }, '00281053': undefined } as DicomJson);
    expect(out['00281052']).toEqual({ vr: 'DS' });
  });
});
