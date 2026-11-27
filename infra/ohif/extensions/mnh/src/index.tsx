import React from 'react';
import { id } from './id';
import { MNH_HANGING_PROTOCOLS } from './hangingProtocols';
import DicomTagsPanel from './dicomTags/DicomTagsPanel';

/**
 * MNH OHIF extension, used by the MNH Reading mode:
 *  - hanging protocols: layouts by modality and body part;
 *  - the DICOM Tags side panel (read-only tags of the image in the active viewport).
 * The toolbar keeps OHIF's buttons with the MNH page customisations on top.
 */
const extension = {
  id,

  getHangingProtocolModule() {
    return MNH_HANGING_PROTOCOLS.map(protocol => ({ name: protocol.id, protocol }));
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
