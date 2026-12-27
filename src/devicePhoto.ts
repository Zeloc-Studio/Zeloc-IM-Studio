export const devicePhotoLimit = 90_000;
export const devicePhotoPattern = /^data:image\/(?:png|webp|jpeg);base64,[A-Za-z0-9+/]+=*$/;

export async function readDevicePhoto(file: File): Promise<string> {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 12 * 1024 * 1024) {
    throw new Error('Unsupported device photo');
  }
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 280 / bitmap.width, 150 / bitmap.height);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Cannot resize device photo');
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const photo = canvas.toDataURL('image/webp', 0.86);
    if (photo.length > devicePhotoLimit || !devicePhotoPattern.test(photo)) throw new Error('Unsupported device photo');
    return photo;
  } finally {
    bitmap.close();
  }
}
