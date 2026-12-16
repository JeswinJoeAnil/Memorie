// Install only inside an isolated test document, before the app loads.
export function syntheticCamera({ width = 1920, height = 1080, fps = 30 } = {}) {
  if (!navigator.mediaDevices) Object.defineProperty(navigator, 'mediaDevices', { value: {}, configurable: true });
  window.inputs = [];
  window.tracks = [];
  navigator.mediaDevices.getUserMedia = async constraints => {
    inputs.push(constraints);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#f12030';
    ctx.fillRect(0, 0, width / 2, height);
    ctx.fillStyle = '#102aca';
    ctx.fillRect(width / 2, 0, width / 2, height);
    ctx.fillStyle = 'white';
    ctx.fillRect(width / 4, 0, width / 2, height / 8);
    const stream = canvas.captureStream(fps);
    const [track] = stream.getVideoTracks();
    tracks.push(track);
    let frame = 0;
    const timer = setInterval(() => {
      if (track.readyState === 'ended') return clearInterval(timer);
      ctx.fillStyle = ++frame % 2 ? '#111' : '#555';
      ctx.fillRect(0, 0, 60, 60);
    }, 1000 / fps);
    return stream;
  };
}
