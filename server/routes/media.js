const express = require('express');
const db = require('../db');

const router = express.Router();

router.get('/:code', async (req, res) => {
  try {
    const { rows } = await db.query(
      `SELECT mime_type, data FROM site_images WHERE code = $1`,
      [req.params.code]
    );
    if (!rows[0]) {
      return res.status(404).type('text/plain').send('Изображение не найдено');
    }
    res.set('Cache-Control', 'public, max-age=86400');
    res.type(rows[0].mime_type);
    res.send(rows[0].data);
  } catch (err) {
    console.error(err);
    res.status(500).type('text/plain').send('Ошибка загрузки изображения');
  }
});

module.exports = router;
