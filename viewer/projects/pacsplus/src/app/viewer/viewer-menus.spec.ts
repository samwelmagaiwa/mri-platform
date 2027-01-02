import type { PrefsService } from '../core/prefs.service';
import type { ViewerCommands } from './viewer-commands';
import type { ViewerEngine } from './viewer-engine';
import { buildMenus } from './viewer-menus';

describe('viewer menus', () => {
  const menus = (desktop: boolean) => buildMenus(
    {
      isDesktop: () => desktop, canManageServers: () => false, updates: { enabled: () => false },
      floatingList: () => false, mprSeries: () => null, fullscreen: () => false,
    } as unknown as ViewerCommands,
    { scout: () => false, exams: () => [] } as unknown as ViewerEngine,
    { prefs: () => ({ overlay: {} }) } as unknown as PrefsService,
    (key) => key,
  );
  const find = (desktop: boolean, menu: string, label: string) =>
    menus(desktop).find((m) => m.label === menu)!.items().find((i) => i.label === label)!;

  it('greys out on the web, with the reason, what only the desktop application can do', () => {
    for (const [menu, label] of [['menu.view', 'v.nextMonitor'], ['menu.option', 'm.conference']]) {
      expect(find(false, menu, label)).toEqual(jasmine.objectContaining({ disabled: true, hint: 'hint.desktopOnly' }));
      expect(find(true, menu, label).disabled).toBeFalsy();
    }
  });
});
