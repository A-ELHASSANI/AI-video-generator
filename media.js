const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const ffmpeg = require('@ffmpeg-installer/ffmpeg').path;
const ffprobe = require('@ffprobe-installer/ffprobe').path;
const run = promisify(execFile);

async function exportVideo(files, output) {
  const args = ['-v', 'error'];
  const filters = [];
  let size;
  for (const [i, file] of files.entries()) {
    const { stdout } = await run(ffprobe, ['-v', 'error', '-show_streams', '-of', 'json', file], { timeout: 30000 });
    const { streams } = JSON.parse(stdout);
    const video = streams.find(s => s.codec_type === 'video');
    if (!video || !(Number(video.duration) > 0)) throw new Error('Invalid video stream');
    size ??= `${video.width}:${video.height}`;
    args.push('-i', file);
    filters.push(`[${i}:v:0]scale=${size}:force_original_aspect_ratio=decrease,pad=${size}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=30,format=yuv420p,setpts=PTS-STARTPTS[v${i}]`);
    // Give every segment an audio track exactly as long as its video.
    const audio = streams.some(s => s.codec_type === 'audio')
      ? `[${i}:a:0]aresample=48000,aformat=channel_layouts=stereo,apad`
      : 'anullsrc=r=48000:cl=stereo';
    filters.push(`${audio},atrim=duration=${video.duration},asetpts=PTS-STARTPTS[a${i}]`);
  }
  filters.push(files.map((_, i) => `[v${i}][a${i}]`).join('') + `concat=n=${files.length}:v=1:a=1[v][a]`);
  await run(ffmpeg, [...args, '-filter_complex', filters.join(';'), '-map', '[v]', '-map', '[a]',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-c:a', 'aac', '-movflags', '+faststart', output],
  { timeout: 30 * 60_000 });
}

module.exports = { exportVideo };
