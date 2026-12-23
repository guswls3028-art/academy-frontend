import type { Page } from "@playwright/test";

// Independent v15 A4 calibration sheet with five choice questions. No user data.
export async function studentPhotoSheet(page: Page) {
  const url = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 1485;
    canvas.height = 1050;
    const ctx = canvas.getContext("2d")!;
    ctx.scale(5, 5);
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, 297, 210);
    ctx.fillStyle = "black";
    ctx.fillRect(3, 3, 4, 1);
    ctx.fillRect(3, 3, 1, 4);
    ctx.fillRect(290, 3, 4, 1);
    ctx.fillRect(293, 3, 1, 4);
    ctx.fillRect(290, 206, 4, 1);
    ctx.fillRect(293, 203, 1, 4);
    ctx.beginPath();
    ctx.moveTo(3, 207); ctx.lineTo(5, 203); ctx.lineTo(7, 207); ctx.fill();
    ctx.lineWidth = .25;
    const marks = [[5], [4], [3], [], [1, 2]];
    marks.forEach((selected, i) => {
      [88.13, 94.57, 101, 107.43, 113.87].forEach((x, j) => {
        ctx.beginPath();
        ctx.ellipse(x, 33.25 + 37.5 * i, 1.8, 2.6, 0, 0, 2 * Math.PI);
        ctx.stroke();
        if (selected.includes(j + 1)) ctx.fill();
      });
    });
    return canvas.toDataURL("image/png");
  });
  return { name: "practice.png", mimeType: "image/png", buffer: Buffer.from(url.split(",")[1], "base64") };
}
