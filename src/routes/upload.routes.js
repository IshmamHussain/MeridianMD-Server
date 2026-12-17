import { Router } from 'express';
import multer from 'multer';
import { env } from '../config/env.js';
import { verifyJWT } from '../middleware/auth.js';
import { HttpError } from '../middleware/errorHandler.js';

const router = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
    if (allowed.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new HttpError(400, 'Only JPEG, PNG, WebP, and GIF images are allowed.', 'INVALID_FILE_TYPE'));
    }
  },
});

// POST /api/upload/image — Uploads avatar or medical license scan to ImgBB
router.post('/image', verifyJWT, upload.single('image'), async (req, res, next) => {
  try {
    if (!req.file) {
      throw new HttpError(400, 'Please select an image file to upload.', 'FILE_REQUIRED');
    }
    if (!env.imgbbApiKey) {
      throw new HttpError(500, 'ImgBB API key is not configured on the server.', 'IMGBB_UNCONFIGURED');
    }

    const base64Image = req.file.buffer.toString('base64');
    const formData = new URLSearchParams();
    formData.append('image', base64Image);
    formData.append('name', `caresync-${req.user.id}-${Date.now()}`);

    const response = await fetch(`https://api.imgbb.com/1/upload?key=${encodeURIComponent(env.imgbbApiKey)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: formData.toString(),
    });

    const data = await response.json();
    if (!response.ok || !data?.success || !data?.data?.url) {
      throw new HttpError(502, data?.error?.message || 'ImgBB upload failed.', 'IMGBB_UPLOAD_FAILED');
    }

    return res.json({
      success: true,
      url: data.data.display_url || data.data.url,
      deleteUrl: data.data.delete_url || null,
    });
  } catch (error) {
    return next(error);
  }
});

export default router;
