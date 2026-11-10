/** OHIF v3 configuration for MRI Platform — Muhimbili National Hospital
 *  DICOMweb requests are routed through the Spring Boot JWT-gated proxy.
 *  The Angular ViewerComponent stores the access token in localStorage under
 *  'mri_viewer_token' before the iframe loads, and clears it on destroy.
 */
window.config = {
  routerBasename: '/ohif',
  showStudyList: false,

  dataSources: [
    {
      namespace: '@ohif/extension-default.dataSourcesModule.dicomweb',
      sourceName: 'mri',
      configuration: {
        name: 'MRI Platform DICOMweb',
        wadoUriRoot: '/api/v1/dicomweb',
        qidoRoot: '/api/v1/dicomweb',
        wadoRoot: '/api/v1/dicomweb',
        imageRendering: 'wadors',
        thumbnailRendering: 'wadors',
        requestOptions: {
          auth: function () {
            var token = window.localStorage.getItem('mri_viewer_token');
            return token ? { Authorization: 'Bearer ' + token } : {};
          },
        },
      },
    },
  ],

  defaultDataSourceName: 'mri',

  // Disable OHIF's own login — auth is handled by the host Angular app
  oidc: [],

  hotkeys: [],
};
