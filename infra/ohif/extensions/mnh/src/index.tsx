import React from 'react';
import { id } from './id';
import { MNH_HANGING_PROTOCOLS } from './hangingProtocols';
import DicomTagsPanel from './dicomTags/DicomTagsPanel';
import { createFusionControls, findFusedLayer } from './fusion/FusionControls';

export { startMnhCine } from './cine/startMnhCine';

/**
 * MNH OHIF extension, used by the MNH Reading mode:
 *  - hanging protocols: layouts by modality and body part;
 *  - the DICOM Tags side panel (read-only tags of the image in the active viewport);
 *  - startMnhCine, which the mode runs on entry: the MNH cine player and when it opens;
 *  - fusion controls (colormap and opacity of the fused layer) for the viewport corner toolbar.
 * The toolbar keeps OHIF's buttons with the MNH page customisations on top.
 */
const extension = {
  id,

  getHangingProtocolModule() {
    return MNH_HANGING_PROTOCOLS.map(protocol => ({ name: protocol.id, protocol }));
  },

  getToolbarModule({ servicesManager }) {
    const { services } = servicesManager;
    return [
      { name: 'mnh.fusionControls', defaultComponent: createFusionControls(servicesManager) },
      {
        // Only on 2D viewports showing a fused layer (PET on CT, or any two image series).
        name: 'evaluate.mnh.fusionControls',
        evaluate: ({ viewportId }) => {
          const viewport = viewportId && services.cornerstoneViewportService.getCornerstoneViewport(viewportId);
          const is3D = viewport?.type === 'volume3d';
          return { disabled: !viewport || is3D || !findFusedLayer(services, viewportId) };
        },
      },
    ];
  },

  getPanelModule({ servicesManager }) {
    return [
      {
        name: 'dicomTags',
        iconName: 'tab-patient-info',
        iconLabel: 'Tags',
        label: 'DICOM Tags',
        component: props => <DicomTagsPanel {...props} servicesManager={servicesManager} />,
      },
    ];
  },
};

export default extension;
