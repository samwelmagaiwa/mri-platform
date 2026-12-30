import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as path from 'node:path';
import { keepUserDataFolder } from '../main/user-data';

function fakeApp(switches: string[]) {
  const set: Array<[string, string]> = [];
  const app = {
    commandLine: { hasSwitch: (name: string) => switches.includes(name) },
    getPath: (name: string) => (name === 'appData' ? path.join('C:', 'Users', 'reader', 'AppData', 'Roaming') : ''),
    setPath: (name: string, value: string) => void set.push([name, value]),
  };
  return { app: app as unknown as Parameters<typeof keepUserDataFolder>[0], set };
}

test('settings stay in the folder earlier releases used, whatever the product is called', () => {
  const { app, set } = fakeApp([]);
  keepUserDataFolder(app);
  assert.deepEqual(set, [['userData', path.join('C:', 'Users', 'reader', 'AppData', 'Roaming', 'MNH PACS')]]);
});

test('a settings folder given on the command line is left alone', () => {
  const { app, set } = fakeApp(['user-data-dir']);
  keepUserDataFolder(app);
  assert.deepEqual(set, []);
});
