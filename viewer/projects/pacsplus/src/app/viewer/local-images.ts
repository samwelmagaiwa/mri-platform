import { CdImage } from '../core/dicomdir';
import { ViewImage } from './exam.model';

/** Encodes each segment of a relative path, keeping the slashes. */
const encodePath = (rel: string): string => rel.split('/').map(encodeURIComponent).join('/');

/**
 * The images of one series read from a picked folder, in display order. They load through the read-only local file
 * protocol, so the renderer never learns a disk path: only the handle id and the path inside the folder.
 *
 * A multi-frame file yields one image per frame (`?frame=` is 1-based in the wadouri loader). When any file of the
 * series has several frames, instance numbers become `instance * 1000 + frame`, the same ordering the server's
 * DICOMweb path uses, so frames stay together and in order.
 */
export function localSeriesImages(handleId: string, images: readonly CdImage[]): ViewImage[] {
  const multi = images.some((im) => (im.frames ?? 1) > 1);
  const sorted = [...images].sort((a, b) => a.instanceNumber - b.instanceNumber);
  return sorted.flatMap((im) => {
    const frames = Math.max(1, im.frames ?? 1);
    const url = `wadouri:app://pacsplus/local/${encodeURIComponent(handleId)}/${encodePath(im.relPath)}`;
    return Array.from({ length: frames }, (_, f): ViewImage => ({
      imageId: frames > 1 ? `${url}?frame=${f + 1}` : url,
      sopUid: im.sopUid,
      instanceNumber: multi ? im.instanceNumber * 1000 + f + 1 : im.instanceNumber,
      position: null, sliceLocation: null, sliceThickness: null, frames,
    }));
  });
}
