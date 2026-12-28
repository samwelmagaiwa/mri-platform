import { TestBed } from '@angular/core/testing';
import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { DEFAULT_WORKLIST_CONFIG, WorklistConfig, sanitizeWorklistConfig } from './worklist-config';
import { WorklistConfigDialogComponent, WorklistConfigDialogData } from './worklist-config-dialog.component';

describe('WorklistConfigDialogComponent', () => {
  let closed: unknown[];
  let chosenLists: string[];

  function create(config: Partial<WorklistConfig> = {}, canImport = true, canRetrieve = true) {
    TestBed.resetTestingModule();
    localStorage.setItem('pp.lang', 'en'); // these specs read English labels
    closed = [];
    chosenLists = [];
    const data: WorklistConfigDialogData = { config: sanitizeWorklistConfig(config), canImport, canRetrieve, chooseColumns: (l) => chosenLists.push(l) };
    TestBed.configureTestingModule({
      providers: [{ provide: DialogRef, useValue: { close: (v: unknown) => closed.push(v) } }, { provide: DIALOG_DATA, useValue: data }],
    });
    const fixture = TestBed.createComponent(WorklistConfigDialogComponent);
    fixture.detectChanges();
    return { fixture, cmp: fixture.componentInstance, el: fixture.nativeElement as HTMLElement };
  }

  const button = (el: HTMLElement, label: RegExp): HTMLButtonElement =>
    Array.from(el.querySelectorAll('button')).find((b) => label.test(b.textContent ?? '')) as HTMLButtonElement;

  it('starts from the current choices and offers every button and filter', () => {
    const { cmp, el } = create({ hiddenButtons: ['merge'], hiddenFilters: ['accession'] });
    expect(cmp.cfg().hiddenButtons).toEqual(['merge']);
    const boxes = Array.from(el.querySelectorAll<HTMLInputElement>('.checks input[type=checkbox]'));
    expect(boxes.length).toBe(13 + 8);
    // checked = shown
    expect(boxes.filter((b) => !b.checked).length).toBe(2);
  });

  it('offers the import button only to those who can import', () => {
    expect(create({}, true).cmp.buttons()).toContain('import');
    expect(create({}, false).cmp.buttons()).not.toContain('import');
  });

  it('offers the retrieve button only to those who can retrieve', () => {
    expect(create().cmp.buttons()).toContain('retrieve');
    expect(create({}, true, false).cmp.buttons()).not.toContain('retrieve');
  });

  it('hides and shows a button or a filter by its checkbox', () => {
    const { cmp } = create();
    cmp.toggleButton('help');
    cmp.toggleFilter('dept');
    expect(cmp.cfg().hiddenButtons).toEqual(['help']);
    expect(cmp.cfg().hiddenFilters).toEqual(['dept']);
    cmp.toggleButton('help');
    expect(cmp.cfg().hiddenButtons).toEqual([]);
  });

  it('changes nothing outside the dialog until OK, and Cancel returns nothing', () => {
    const { cmp, el } = create();
    cmp.toggleButton('open');
    button(el, /^Cancel$/).click();
    expect(closed).toEqual([undefined]);
  });

  it('OK returns the whole configuration as chosen', () => {
    const { cmp, el } = create();
    cmp.toggleButton('open');
    cmp.set('enterKey', 'search');
    cmp.set('showDateFilter', false);
    button(el, /^OK$/).click();

    expect(closed.length).toBe(1);
    expect(closed[0]).toEqual(jasmine.objectContaining({ hiddenButtons: ['open'], enterKey: 'search', showDateFilter: false }));
  });

  it('never lets an impossible value out: a bad choice falls back to the default', () => {
    const { cmp } = create();
    cmp.set('enterKey', 'format-disk' as never);
    cmp.set('doubleClick', 'search' as never);
    expect(cmp.cfg().enterKey).toBe('open');
    expect(cmp.cfg().doubleClick).toBe('open');
  });

  it('Load Default brings back the standard worklist, and is unavailable when it already is', () => {
    const { cmp, el, fixture } = create({ hiddenButtons: ['open', 'help'], enterKey: 'none' });
    expect(button(el, /Load Default/).disabled).toBeFalse();
    cmp.loadDefault();
    fixture.detectChanges();
    expect(cmp.cfg()).toEqual(DEFAULT_WORKLIST_CONFIG);
    expect(button(el, /Load Default/).disabled).toBeTrue();
  });

  it('opens the column chooser for the list picked', () => {
    const { cmp, el } = create();
    button(el, /Choose columns/).click();
    cmp.list = 'orders';
    button(el, /Choose columns/).click();
    expect(chosenLists).toEqual(['exams', 'orders']);
  });
});
