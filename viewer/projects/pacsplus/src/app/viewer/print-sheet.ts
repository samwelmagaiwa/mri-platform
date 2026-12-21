/**
 * Builds the picture that is printed: every visible tile of the stage (image, AI mask, annotations and the DICOM
 * overlay text) on a black sheet. WebGL/Cornerstone canvases are not part of a normal page print, so the sheet is
 * drawn from the tiles themselves and printed as one image.
 */

const OVERLAY_COLOR = '#f0e68c';
const ORIENTATION_COLOR = '#7fe3ff';
const MAX_SIDE = 4096;

function textOf(el: Element | null): string[] {
  return el ? Array.from(el.querySelectorAll(':scope > div')).map((d) => (d.textContent ?? '').trim()).filter(Boolean) : [];
}

function drawLines(ctx: CanvasRenderingContext2D, lines: string[], x: number, y: number, align: CanvasTextAlign, bottom: boolean, px: number): void {
  ctx.textAlign = align;
  const step = px * 1.25;
  lines.forEach((l, i) => ctx.fillText(l, x, bottom ? y - (lines.length - 1 - i) * step : y + i * step));
}

async function svgImage(svg: SVGElement, w: number, h: number): Promise<HTMLImageElement | null> {
  const clone = svg.cloneNode(true) as SVGElement;
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('width', String(w));
  clone.setAttribute('height', String(h));
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(clone)], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Renders the stage's tiles into one canvas (as large as the screen allows, at most 4096 px a side). */
export async function composeSheet(stage: HTMLElement, options: { overlay: boolean }): Promise<HTMLCanvasElement | null> {
  const slots = stage.querySelector('.slots') as HTMLElement | null;
  const boxes = Array.from(stage.querySelectorAll<HTMLElement>('.tilebox'));
  if (!slots || !boxes.length) return null;
  const area = slots.getBoundingClientRect();
  const scale = Math.min(window.devicePixelRatio || 1, MAX_SIDE / Math.max(area.width, area.height, 1)) * 1.5;
  const sheet = document.createElement('canvas');
  sheet.width = Math.max(1, Math.round(area.width * scale));
  sheet.height = Math.max(1, Math.round(area.height * scale));
  const ctx = sheet.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, sheet.width, sheet.height);

  for (const box of boxes) {
    const r = box.getBoundingClientRect();
    const x = (r.left - area.left) * scale, y = (r.top - area.top) * scale, w = r.width * scale, h = r.height * scale;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    const cs = box.querySelector<HTMLElement>('.cs');
    for (const canvas of cs ? Array.from(cs.querySelectorAll('canvas')) : []) {
      const c = canvas as HTMLCanvasElement;
      const cr = c.getBoundingClientRect();
      if (cr.width > 0 && cr.height > 0 && c.width > 0) {
        try { ctx.drawImage(c, (cr.left - area.left) * scale, (cr.top - area.top) * scale, cr.width * scale, cr.height * scale); } catch { /* tainted or lost: skip */ }
      }
    }
    for (const svg of cs ? Array.from(cs.querySelectorAll('svg')) : []) {
      const sr = svg.getBoundingClientRect();
      const img = await svgImage(svg as unknown as SVGElement, Math.round(sr.width), Math.round(sr.height));
      if (img) ctx.drawImage(img, (sr.left - area.left) * scale, (sr.top - area.top) * scale, sr.width * scale, sr.height * scale);
    }
    const ov = box.querySelector('.ov');
    if (options.overlay && ov) {
      const px = Math.max(11, Math.round(12 * scale));
      ctx.font = `${px}px "Segoe UI", sans-serif`;
      ctx.textBaseline = 'top';
      ctx.shadowColor = '#000';
      ctx.shadowBlur = 3;
      const pad = 8 * scale;
      ctx.fillStyle = OVERLAY_COLOR;
      drawLines(ctx, textOf(ov.querySelector('.c.tl')), x + pad, y + pad, 'left', false, px);
      drawLines(ctx, textOf(ov.querySelector('.c.tr')), x + w - pad, y + pad, 'right', false, px);
      ctx.textBaseline = 'alphabetic';
      drawLines(ctx, textOf(ov.querySelector('.c.bl')), x + pad, y + h - pad, 'left', true, px);
      drawLines(ctx, textOf(ov.querySelector('.c.br')), x + w - pad, y + h - pad, 'right', true, px);
      ctx.fillStyle = ORIENTATION_COLOR;
      ctx.font = `bold ${Math.round(px * 1.3)}px "Segoe UI", sans-serif`;
      ctx.textBaseline = 'middle';
      const t = ov.querySelector('.ori.t')?.textContent, b = ov.querySelector('.ori.b')?.textContent;
      const l = ov.querySelector('.ori.l')?.textContent, rr = ov.querySelector('.ori.r')?.textContent;
      ctx.textAlign = 'center';
      if (t) ctx.fillText(t, x + w / 2, y + pad + px * 1.5);
      if (b) ctx.fillText(b, x + w / 2, y + h - pad - px * 1.5);
      ctx.textAlign = 'left';
      if (l) ctx.fillText(l, x + pad, y + h / 2);
      ctx.textAlign = 'right';
      if (rr) ctx.fillText(rr, x + w - pad, y + h / 2);
    }
    ctx.restore();
    ctx.strokeStyle = '#2a2a2c';
    ctx.lineWidth = 1;
    ctx.strokeRect(x, y, w, h);
  }
  return sheet;
}
