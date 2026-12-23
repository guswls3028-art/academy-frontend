import { PDFDocument, PageSizes } from "pdf-lib";

// QR modules for two synthetic pages of exam 801. No tenant or student data.
const rows = [
  [534590335, 273603905, 391410269, 390220637, 390916189, 274081345, 534074751, 553216, 342542885, 397854352, 30551759, 203131736, 146849778, 455415900, 65000618, 496529523, 165992544, 103466561, 424359796, 36473775, 482785264, 1377557, 534439762, 273642265, 390855165, 390612742, 391254267, 273139469, 534456699],
  [533436799, 273708865, 390453341, 391045469, 391397981, 273255489, 534074751, 580352, 357392402, 117926970, 15238245, 243737074, 64820568, 522105590, 349208064, 11328217, 64385738, 211971307, 308911582, 136716549, 291511802, 1748767, 532827480, 273537299, 391730167, 390131116, 391723857, 273002407, 534266385],
];

export async function packetScan(...order: number[]) {
  const pdf = await PDFDocument.create();
  for (const number of order) {
    const [h, w] = PageSizes.A4;
    const page = pdf.addPage([w, h]);
    const matrix = rows[number - 1];
    const unit = (26 * w / 297) / (matrix.length + 8);
    matrix.forEach((row, y) => {
      for (let x = 0; x < matrix.length; x++) {
        if (!(row & (1 << (matrix.length - 1 - x)))) continue;
        page.drawRectangle({ x: 12 * w / 297 + (4 + x) * unit, y: h - 20 * h / 210 - (5 + y) * unit,
          width: unit + 0.1, height: unit + 0.1 });
      }
    });
  }
  return { name: "scan.pdf", mimeType: "application/pdf", buffer: Buffer.from(await pdf.save()) };
}
