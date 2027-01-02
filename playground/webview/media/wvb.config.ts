import { playgroundWvbConfig } from 'wvb-playground-tools';

export default playgroundWvbConfig({
  compression: [
    ['video.mp4', 'no'],
    ['video.lz4.mp4', 'lz4'],
  ],
});
