import Anthropic from '@anthropic-ai/sdk';
import { handleScan, scanImage } from './_lib/scan.js';

// Ключ ANTHROPIC_API_KEY хранится только в настройках Vercel.
const client = new Anthropic();

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const { status, json } = await handleScan({
      allowedId: process.env.SYNC_ID, id: req.headers['x-sync-id'], method: req.method, body: req.body,
      scan: (image, mediaType) => scanImage(client, image, mediaType)
    });
    res.status(status).json(json);
  } catch (error) {
    console.error(error);
    res.status(502).json({ error: 'scan failed' });
  }
}
