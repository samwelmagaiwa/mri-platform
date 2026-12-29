import { ComponentFixture, TestBed } from '@angular/core/testing';
import { LOGIN_SLIDES, LoginSlideshowComponent, SLIDE_MS } from './login-slideshow.component';

describe('sign-in slideshow', () => {
  let fixture: ComponentFixture<LoginSlideshowComponent>;

  beforeEach(() => {
    jasmine.clock().install();
    fixture = TestBed.createComponent(LoginSlideshowComponent);
    fixture.detectChanges();
  });

  afterEach(() => {
    fixture.destroy();
    jasmine.clock().uninstall();
  });

  const images = () => Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('img'));
  const states = () => images().map((i) => i.className);

  function wait(slides: number): void {
    jasmine.clock().tick(SLIDE_MS * slides);
    fixture.detectChanges();
  }

  it('opens on the first photo, with nothing leaving', () => {
    expect(images().map((i) => i.getAttribute('src'))).toEqual([...LOGIN_SLIDES]);
    expect(states()).toEqual(['active', 'waiting', 'waiting']);
  });

  it('slides to the next photo and starts over after the last one', () => {
    wait(1);
    expect(states()).toEqual(['leaving', 'active', 'waiting']);
    wait(1);
    expect(states()).toEqual(['waiting', 'leaving', 'active']);
    wait(1);
    expect(states()).toEqual(['active', 'waiting', 'leaving']);
    wait(3 * 100);
    expect(states()).toEqual(['active', 'waiting', 'leaving']);
  });

  it('leaves out a photo that cannot be loaded and carries on with the others', () => {
    images()[1].dispatchEvent(new Event('error'));
    fixture.detectChanges();
    expect(images().map((i) => i.getAttribute('src'))).toEqual([LOGIN_SLIDES[0], LOGIN_SLIDES[2]]);
    wait(1);
    expect(states()).toEqual(['leaving', 'active']);
    wait(1);
    expect(states()).toEqual(['active', 'leaving']);
  });

  it('stays plain when no photo can be loaded', () => {
    for (const img of images()) img.dispatchEvent(new Event('error'));
    fixture.detectChanges();
    wait(2);
    expect(images()).toEqual([]);
  });

  // Watched through the photo on screen: a spy on clearInterval would outlive the fake clock and leak into other specs.
  it('stops its timer when the screen is left', () => {
    const slideshow = fixture.componentInstance;
    fixture.destroy();
    jasmine.clock().tick(SLIDE_MS);
    expect(slideshow.stateOf(0)).toBe('active');
  });
});
