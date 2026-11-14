const fs = require('fs');
const path = require('path');

module.exports = function () {
  const dir = path.join(__dirname, '../assets/uploads/services');
  const videoExts = new Set(['.mp4', '.webm']);

  return fs.readdirSync(dir)
    .filter(f => /^\d{2}[-.]/.test(f))
    .sort()
    .map(file => {
      const ext = path.extname(file).toLowerCase();
      const isVideo = videoExts.has(ext);
      const isTall = file.includes('-tall.');
      const alt = file
        .replace(/^\d+[-.].*$/, '')
        .trim() || file.replace(/\.\w+$/, '');
      return { file, isVideo, isTall, alt };
    });
};
