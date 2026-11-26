import { id } from './id';
import { MNH_HANGING_PROTOCOLS } from './hangingProtocols';

/**
 * MNH OHIF extension: the MNH hanging protocols (layouts by modality and body part) used by the
 * MNH Reading mode. The toolbar keeps OHIF's buttons with the MNH page customisations on top.
 */
const extension = {
  id,

  getHangingProtocolModule() {
    return MNH_HANGING_PROTOCOLS.map(protocol => ({ name: protocol.id, protocol }));
  },
};

export default extension;
