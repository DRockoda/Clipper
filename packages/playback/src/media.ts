import { ALL_FORMATS, Input, UrlSource, type InputAudioTrack, type InputVideoTrack } from 'mediabunny';

export interface OpenedMedia {
  input: Input;
  url: string;
  durationSec: number;
  video: InputVideoTrack | null;
  audio: InputAudioTrack | null;
  /** Display size (after rotation). */
  width: number;
  height: number;
  rotation: 0 | 90 | 180 | 270;
  videoCodec: string | null;
  /** False when WebCodecs can't decode the video track here (e.g. HEVC without a hardware decoder). */
  canDecodeVideo: boolean;
  dispose: () => void;
}

/** Opens a media URL (our `clipper-media://` protocol or blob:) for decoding. */
export async function openMedia(url: string): Promise<OpenedMedia> {
  const input = new Input({ formats: ALL_FORMATS, source: new UrlSource(url, { parallelism: 2 }) });
  const [video, audio] = await Promise.all([input.getPrimaryVideoTrack(), input.getPrimaryAudioTrack()]);
  const durationSec = (await input.getDurationFromMetadata()) ?? (await input.computeDuration());
  let width = 0;
  let height = 0;
  let rotation: 0 | 90 | 180 | 270 = 0;
  let videoCodec: string | null = null;
  let canDecodeVideo = false;
  if (video) {
    [width, height, videoCodec, canDecodeVideo] = await Promise.all([
      video.getDisplayWidth(),
      video.getDisplayHeight(),
      video.getCodec(),
      video.canDecode(),
    ]);
    rotation = (await video.getRotation()) as 0 | 90 | 180 | 270;
  }
  return {
    input,
    url,
    durationSec,
    video,
    audio,
    width,
    height,
    rotation,
    videoCodec,
    canDecodeVideo,
    dispose: () => input.dispose(),
  };
}
