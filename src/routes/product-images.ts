import { createHash } from 'node:crypto';
import type { RequestHandler } from 'express';

export const uploadProductImage: RequestHandler = async (req, res) => {
  const cloud = process.env.CLOUDINARY_CLOUD_NAME?.trim();
  const key = process.env.CLOUDINARY_API_KEY?.trim();
  const secret = process.env.CLOUDINARY_API_SECRET?.trim();
  if (!cloud || !/^[a-zA-Z0-9_-]+$/.test(cloud) || !key || !secret) {
    res.status(503).json({ error: { message: 'Image hosting is not configured.' } });
    return;
  }
  const { image, mime } = req.body ?? {};
  if (
    typeof image !== 'string' ||
    typeof mime !== 'string' ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(image)
  ) {
    res.status(400).json({ error: { message: 'Select a valid image.' } });
    return;
  }
  const bytes = Buffer.from(image, 'base64');
  const valid =
    bytes.length > 0 &&
    bytes.length <= 3 * 1024 * 1024 &&
    bytes.toString('base64') === image &&
    ((mime === 'image/jpeg' && bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]))) ||
      (mime === 'image/png' &&
        bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) ||
      (mime === 'image/webp' &&
        bytes.subarray(0, 4).toString() === 'RIFF' &&
        bytes.subarray(8, 12).toString() === 'WEBP') ||
      (mime === 'image/gif' && ['GIF87a', 'GIF89a'].includes(bytes.subarray(0, 6).toString())));
  if (!valid) {
    res.status(400).json({ error: { message: 'Use JPEG, PNG, WebP or GIF up to 3 MiB.' } });
    return;
  }
  try {
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = createHash('sha256').update(`timestamp=${timestamp}${secret}`).digest('hex');
    const body = new FormData();
    body.append(
      'file',
      new Blob([new Uint8Array(bytes)], { type: mime }),
      `product.${mime.split('/')[1]}`,
    );
    body.append('api_key', key);
    body.append('timestamp', timestamp);
    body.append('signature', signature);
    const response = await fetch(`https://api.cloudinary.com/v1_1/${cloud}/image/upload`, {
      method: 'POST',
      body,
      signal: AbortSignal.timeout(20000),
    });
    const result = (await response.json()) as { secure_url?: string };
    const url = result.secure_url;
    if (
      !response.ok ||
      !url ||
      new URL(url).protocol !== 'https:' ||
      new URL(url).hostname !== 'res.cloudinary.com' ||
      !new URL(url).pathname.startsWith(`/${cloud}/image/upload/`)
    )
      throw new Error('Upload failed');
    res.json({ data: { url } });
  } catch {
    res.status(502).json({ error: { message: 'Image upload failed. Try again.' } });
  }
};
