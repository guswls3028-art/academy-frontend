const maximumBytes = 20 * 1024 * 1024;
const formats = new Map([
  ["image/jpeg", "jpg"], ["image/png", "png"], ["image/webp", "webp"],
]);

export async function preparePhoto(file: File) {
  if (!file.size) throw new Error("빈 사진이에요. 다시 촬영하거나 다른 사진을 선택해 주세요.");
  if (file.size > maximumBytes) throw new Error("사진이 20MB를 넘어요. 더 작은 사진을 선택해 주세요.");
  const ext = file.name.split(".").pop()?.toLowerCase();
  const type = file.type || (ext === "jpg" ? "image/jpeg" : "image/" + ext);
  const heic = /^(image\/hei[cf])$/i.test(type);
  if (!heic && !formats.has(type)) throw new Error("JPG, PNG, WebP 사진 한 장을 선택해 주세요.");

  const image = new Image();
  const src = URL.createObjectURL(file);
  try {
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error(heic
        ? "이 기기에서는 HEIC 사진을 열 수 없어요. 다시 촬영하거나 JPG 사진을 선택해 주세요."
        : "사진을 열 수 없어요. 다시 촬영하거나 다른 사진을 선택해 주세요."));
      image.src = src;
    });
    if (image.naturalWidth * image.naturalHeight > 32_000_000) {
      throw new Error("사진 해상도가 너무 높아요. 3,200만 화소 이하로 다시 촬영해 주세요.");
    }
    if (!heic) return new File([file], "school-report." + formats.get(type), { type });
    const canvas = document.createElement("canvas");
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const context = canvas.getContext("2d");
    if (context) {
      context.drawImage(image, 0, 0);
      const converted = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", 0.93));
      if (converted?.size && converted.size <= maximumBytes) {
        return new File([converted], "school-report.jpg", { type: "image/jpeg" });
      }
    }
    throw new Error("사진을 변환하지 못했어요. JPG 사진을 선택하거나 다시 촬영해 주세요.");
  } finally {
    URL.revokeObjectURL(src);
  }
}
