import { TestBed } from '@angular/core/testing';
import { Dialog } from '@angular/cdk/dialog';
import { MessageService } from './messages.service';

describe('MessageService', () => {
  const settle = () => new Promise<void>((r) => setTimeout(r));
  afterEach(() => TestBed.inject(Dialog).closeAll());

  it('can put the focus on Cancel, under its own label, so a stray Enter does not go ahead', async () => {
    const answer = TestBed.inject(MessageService).confirm('Update?', 'Update ready', 'Update now', false, { label: 'Later', preferred: true });
    await settle();
    const focused = document.activeElement as HTMLButtonElement;
    expect(focused.textContent?.trim()).toBe('Later');
    focused.click();
    expect(await answer).toBeFalse();
  });

  it('puts the focus in a prompt\'s text box, with the suggestion selected, so typing and Enter answer it', async () => {
    const answer = TestBed.inject(MessageService).prompt('Angle', 'Rotate', '15');
    await settle();
    const field = document.activeElement as HTMLInputElement;
    expect(field.tagName).toBe('INPUT');
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, 2]);
    field.value = '30';
    field.dispatchEvent(new Event('input'));
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(await answer).toBe('30');
  });
});
