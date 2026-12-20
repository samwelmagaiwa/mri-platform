/**
 * Dev-server proxy for the desktop renderer when it is run in a plain browser
 * (`ng serve pacsplus`). Inside Electron the main process plays this role.
 * PACS_API overrides the target, e.g. the mock server: PACS_API=http://127.0.0.1:3999
 */
const target = process.env.PACS_API ?? 'http://127.0.0.1:8080';

export default [
  {
    context: ['/api'],
    target,
    secure: false,
    changeOrigin: true,
    proxyTimeout: 300_000,
    timeout: 300_000,
  },
];
