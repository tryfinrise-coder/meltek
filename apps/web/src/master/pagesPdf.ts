/** Turns laid-out A4 pages into a PDF file in the browser: each page is drawn as a picture, with its text laid invisibly on top so the file can be searched and copied from. */
const SCALE = 2.5; // 240 dots to the inch
const PT = 0.75; // points to one CSS pixel
const latin = (text: string) => text.replace(/₹/g, 'Rs.').replace(/[–—]/g, '-').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[^\x20-\x7e\xa0-\xff]/g, '?');

type Line = { text: string; x: number; y: number; size: number; width: number };
type Page = { jpeg: Uint8Array; pixels: [number, number]; size: [number, number]; lines: Line[] };

/** The lines a text node was wrapped into, with where each one sits. */
function linesOf(node: Text) {
  const range = document.createRange();
  const lines: { text: string; rect: DOMRect }[] = [];
  let from = 0; let top: number | null = null;
  const cut = (to: number) => {
    range.setStart(node, from); range.setEnd(node, to);
    const text = range.toString().replace(/\s+/g, ' ').trimEnd();
    if (text.trim()) lines.push({ text, rect: range.getBoundingClientRect() });
    from = to;
  };
  for (let i = 0; i < node.data.length; i += 1) {
    range.setStart(node, i); range.setEnd(node, i + 1);
    const rect = range.getClientRects()[0];
    if (!rect || !rect.width) continue;
    if (top !== null && Math.abs(rect.top - top) > 2) cut(i);
    top = rect.top;
  }
  cut(node.data.length);
  return lines;
}

async function draw(page: HTMLElement): Promise<Page> {
  const box = page.getBoundingClientRect();
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(box.width * SCALE); canvas.height = Math.round(box.height * SCALE);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This browser cannot draw the PDF.');
  ctx.scale(SCALE, SCALE);
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, box.width, box.height);
  const lines: Line[] = [];
  const all = [...page.querySelectorAll<HTMLElement>('*')];
  const at = (rect: DOMRect) => [rect.left - box.left, rect.top - box.top] as const;
  for (const el of all) {
    const style = getComputedStyle(el);
    const rect = el.getBoundingClientRect(); const [x, y] = at(rect);
    ctx.fillStyle = style.backgroundColor; ctx.fillRect(x, y, rect.width, rect.height);
    const top = parseFloat(style.borderTopWidth); const left = parseFloat(style.borderLeftWidth);
    ctx.strokeStyle = style.borderTopColor; ctx.lineWidth = 1;
    const cell = el instanceof HTMLTableCellElement;
    if (cell) ctx.strokeRect(x, y, rect.width, rect.height); // neighbours share one line
    else if (top && left) ctx.strokeRect(x + 0.5, y + 0.5, rect.width - 1, rect.height - 1);
    else if (top) { ctx.fillStyle = style.borderTopColor; ctx.fillRect(x, y, rect.width, top); }
  }
  for (const el of all) {
    const style = getComputedStyle(el);
    for (const node of el.childNodes) {
      if (!(node instanceof Text) || !node.data.trim()) continue;
      ctx.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const spacing = parseFloat(style.letterSpacing) || 0;
      ctx.fillStyle = style.color;
      const size = parseFloat(style.fontSize);
      for (const { text, rect } of linesOf(node)) {
        const [x, y] = at(rect);
        ctx.letterSpacing = `${spacing}px`;
        // The canvas has no equal-width digits, so a lone figure is spread to the width it has on the page.
        if (/^₹?[\d.]+$/.test(text)) ctx.letterSpacing = `${spacing + (rect.width - ctx.measureText(text).width) / text.length}px`;
        const base = y + ctx.measureText(text).fontBoundingBoxAscent;
        ctx.fillText(text, x, base);
        if (style.textDecorationLine.includes('underline')) ctx.fillRect(x, base + size * 0.12, rect.width, Math.max(1, size / 14));
        lines.push({ text, x, y: base, size, width: rect.width });
      }
    }
  }
  // Pictures last: the watermark lies over the page, as on screen.
  for (const image of page.querySelectorAll('img')) {
    await image.decode();
    const rect = image.getBoundingClientRect();
    ctx.globalAlpha = Number(getComputedStyle(image).opacity);
    ctx.drawImage(image, ...at(rect), rect.width, rect.height);
    ctx.globalAlpha = 1;
  }
  const blob = await new Promise<Blob | null>(done => canvas.toBlob(done, 'image/jpeg', 0.9));
  if (!blob) throw new Error('This browser cannot draw the PDF.');
  const pixels: [number, number] = [canvas.width, canvas.height];
  canvas.width = 0; // gives the memory back at once
  return { jpeg: new Uint8Array(await blob.arrayBuffer()), pixels, size: [box.width * PT, box.height * PT], lines };
}

function build(pages: Page[]): Blob {
  const parts: Uint8Array<ArrayBuffer>[] = []; const offsets: number[] = []; let length = 0;
  const bytes = (text: string) => Uint8Array.from(text, char => char.charCodeAt(0));
  const put = (part: string | Uint8Array) => { const data = typeof part === 'string' ? bytes(part) : new Uint8Array(part); parts.push(data); length += data.length; };
  const object = (id: number, dict: string, stream?: Uint8Array) => {
    offsets[id] = length;
    put(`${id} 0 obj\n${stream ? dict.replace(/>>$/, `/Length ${stream.length}>>`) : dict}\n`);
    if (stream) { put('stream\n'); put(stream); put('\nendstream\n'); }
    put('endobj\n');
  };
  const ruler = document.createElement('canvas').getContext('2d')!;
  put('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n');
  object(1, '<</Type/Catalog/Pages 2 0 R>>');
  object(2, `<</Type/Pages/Count ${pages.length}/Kids[${pages.map((_, i) => `${4 + i * 3} 0 R`).join(' ')}]>>`);
  object(3, '<</Type/Font/Subtype/Type1/BaseFont/Helvetica/Encoding/WinAnsiEncoding>>');
  pages.forEach(({ jpeg, pixels, size: [w, h], lines }, i) => {
    const id = 4 + i * 3;
    const text = lines.map(line => {
      const plain = latin(line.text);
      ruler.font = `${line.size}px Helvetica, Arial`;
      const stretch = (line.width / (ruler.measureText(plain).width || 1)) * 100;
      return `/F ${(line.size * PT).toFixed(2)} Tf ${stretch.toFixed(1)} Tz 1 0 0 1 ${(line.x * PT).toFixed(2)} ${(h - line.y * PT).toFixed(2)} Tm (${plain.replace(/[\\()]/g, '\\$&')}) Tj`;
    }).join('\n');
    object(id, `<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${w.toFixed(2)} ${h.toFixed(2)}]/Contents ${id + 1} 0 R/Resources<</XObject<</I ${id + 2} 0 R>>/Font<</F 3 0 R>>>>>>`);
    object(id + 1, '<<>>', bytes(`q ${w.toFixed(2)} 0 0 ${h.toFixed(2)} 0 0 cm /I Do Q\nBT 3 Tr\n${text}\nET`));
    object(id + 2, `<</Type/XObject/Subtype/Image/Width ${pixels[0]}/Height ${pixels[1]}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode>>`, jpeg);
  });
  const start = length;
  put(`xref\n0 ${offsets.length}\n0000000000 65535 f \n${offsets.slice(1).map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<</Size ${offsets.length}/Root 1 0 R>>\nstartxref\n${start}\n%%EOF`);
  return new Blob(parts, { type: 'application/pdf' });
}

/** Downloads the pages as a PDF. Works on copies, so zoom and highlights on screen do not end up in the file. */
export async function savePagesPdf(fileName: string, pages: Element[]) {
  await document.fonts.ready;
  const holder = document.createElement('div');
  holder.style.cssText = 'position:fixed;left:-10000px;top:0;';
  holder.setAttribute('aria-hidden', 'true');
  holder.append(...pages.map(page => page.cloneNode(true)));
  document.body.append(holder);
  try {
    const drawn: Page[] = [];
    for (const page of holder.children) drawn.push(await draw(page as HTMLElement));
    const link = document.createElement('a');
    link.href = URL.createObjectURL(build(drawn));
    link.download = fileName;
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
  } finally { holder.remove(); }
}
