import type { ItemView } from './ItemRow';

/** A YouTube watch link: these rows are something to watch, not read. */
export function isVideo(url: string): boolean {
  return /^https?:\/\/(?:www\.|m\.)?(?:youtube\.com\/watch|youtu\.be\/)/i.test(url);
}

export function VideoMark() {
  return <span className="vid" title="A video">Video</span>;
}

/** Source name as a link to that source's own page, marked when the item is a video. */
export function SourceLink({ item, className = 'src' }: { item: ItemView; className?: string }) {
  return (
    <>
      <a className={className} href={`/s/${item.sourceId}`}>
        {item.sourceName}
      </a>
      {isVideo(item.url) ? <> <VideoMark /></> : null}
    </>
  );
}
